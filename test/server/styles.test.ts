import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, setCustomRoles, tables } from '@shadestack/plugin-sdk/testing'
import { definePlugin, deleteEntry, getEntry, saveEntry, SYSTEM_ACTOR_ID } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet, treeHook, type StyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { saveTreeInteractions } from '../../server/interactions.ts'
import { compileStylesPublishCheck, getStyles, saveStyles } from '../../server/styles.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { websiteLocalStyles, websitePartStyles, websiteStyles } from '../../server/website.sql.ts'
import { websitePages } from '../../server/collections.generated.sql.ts'

/*
 * The site's styles beside its trees (decisions website:0001, 0015): validated on save, local styles keyed by tree id (the
 * page) and node id, those of nodes that are gone removed in the page's save, compiled on publish.
 */
describe('the site\'s styles', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    setCustomRoles([])
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const spacer = (id: string) => ({ id, type: 'element', tag: 'hr' })
  const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }

  /** A class and the local styles of nodes on a page. */
  function sheet(pageId: string, nodes: readonly string[]): StyleSheet {
    return {
      ...emptyStyleSheet(),
      classes: [{ id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'color-primary' } } }] }],
      local: { [pageId]: Object.fromEntries(nodes.map(node => [node, red])) }
    } as unknown as StyleSheet
  }

  const localNodes = async (pageId?: string) => (await site.test.db.select().from(websiteLocalStyles).where(pageId ? eq(websiteLocalStyles.treeId, pageId) : undefined)).map(row => row.nodeId).sort()

  it('stores what validation gives back, with the theme\'s variables first, and refuses invalid styles', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    const saved = await saveLatestStyles(admin(), sheet(page.id, ['a']))
    // The theme's tokens are the default variables (decision website:0001); a sent `theme` collection is the theme's.
    expect(saved.variables[0]!.id).toBe('theme')
    expect(saved.classes.map(style => style.id)).toEqual(['note'])
    expect(saved.local).toEqual({ [page.id]: { a: red } })

    // A property off the allow-list, a value that isn't typed: refused, nothing stored.
    await expect(saveLatestStyles(admin(), { ...sheet(page.id, []), classes: [{ id: 'bad', name: 'Bad', rules: [{ declarations: { behavior: { kind: 'keyword', value: 'url(x)' } } }] }] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(saveLatestStyles(admin(), { version: 7 })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Local styles of a tree that is no page of the site.
    await expect(saveLatestStyles(admin(), sheet('00000000-0000-4000-8000-000000000000', ['a']))).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await getStyles(admin())).classes.map(style => style.id)).toEqual(['note'])
    // Admins change the styles; editors read them.
    await expect(saveLatestStyles(site.ctx('editor'), sheet(page.id, []))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getStyles(site.ctx('editor'))).local).toEqual({ [page.id]: { a: red } })
  })

  it('switches the starting point only while no style is set at a breakpoint', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    // Nothing at a breakpoint: mobile-first.
    expect((await saveLatestStyles(admin(), { ...sheet(page.id, []), base: 'mobile-first' })).base).toBe('mobile-first')
    const atTablet = { ...sheet(page.id, []), base: 'mobile-first', classes: [{ id: 'note', name: 'Note', rules: [{ breakpoint: 'tablet', declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }] }
    await saveLatestStyles(admin(), atTablet)
    // A rule at the tablet: the switch is refused, nothing stored; the same starting point still saves.
    await expect(saveLatestStyles(admin(), { ...atTablet, base: 'desktop-first' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'base' }] })
    expect((await getStyles(admin())).base).toBe('mobile-first')
    await saveLatestStyles(admin(), atTablet)
  })

  it('removes a node\'s local styles when a saved page no longer has it, so a new node with its id gets none', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a'), spacer('b')] } } })
    await saveLatestStyles(admin(), sheet(page.id, ['a', 'b']))
    expect(await localNodes()).toEqual(['a', 'b'])
    // Its own styles changed: a new version of the page carries them (WS-AI U1).
    const styled = await getEntry(admin(), PAGES, page.id)
    expect(styled.meta.latestVersionId).not.toBe(page.meta.latestVersionId)

    // Saved without b: b's local styles go, in the same save.
    const withoutB = await saveEntry(admin(), PAGES, page.id, { data: { ...styled.data, content: { version: 2, nodes: [spacer('a')] } }, baseVersionId: styled.meta.latestVersionId })
    expect(await localNodes()).toEqual(['a'])
    // A new node given b's id doesn't get them back.
    await saveEntry(admin(), PAGES, page.id, { data: { ...withoutB.data, content: { version: 2, nodes: [spacer('a'), spacer('b')] } }, baseVersionId: withoutB.meta.latestVersionId })
    expect(await localNodes()).toEqual(['a'])

    // A save that fails keeps them: the removal is the save's own transaction.
    const current = await getEntry(admin(), PAGES, page.id)
    await expect(saveEntry(admin(), PAGES, page.id, { data: { ...current.data, slug: 'preview', content: { version: 2, nodes: [] } }, baseVersionId: current.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await localNodes()).toEqual(['a'])
  })

  it('keeps the local styles of a node the live page still has when a draft removes it, until it is gone from both', async () => {
    const a = await createEntry(admin(), PAGES, { data: { title: 'A', slug: 'a', content: { version: 2, nodes: [spacer('x'), spacer('y')] } } })
    const b = await createEntry(admin(), PAGES, { data: { title: 'B', slug: 'b', content: { version: 2, nodes: [spacer('z')] } } })
    await saveLatestStyles(admin(), sheet(a.id, ['x', 'y']))
    await publishEntry(admin(), PAGES, a.id, {})
    const css = async () => (await site.read<Response>('/styles.css')).text()
    expect(await css()).toContain(`[data-s="${treeHook(a.id)}:x"]`)

    // A draft of A without x (what the AI's website_remove_block_from_draft does): the live page still renders x.
    const live = await getEntry(admin(), PAGES, a.id)
    const draft = await saveEntry(admin(), PAGES, a.id, { data: { ...live.data, content: { version: 2, nodes: [spacer('y')] } }, baseVersionId: live.meta.latestVersionId })
    expect(await localNodes()).toEqual(['x', 'y'])
    // Another page's publish compiles the whole sheet: x's styling stays on the live site.
    await publishEntry(admin(), PAGES, b.id, {})
    expect(await css()).toContain(`[data-s="${treeHook(a.id)}:x"]`)
    // Going back to the live content keeps them too.
    const back = await saveEntry(admin(), PAGES, a.id, { data: live.data, baseVersionId: draft.meta.latestVersionId })
    expect(await localNodes()).toEqual(['x', 'y'])

    // Gone from the draft and then published without it: gone from both, so its styles go with that publish.
    await saveEntry(admin(), PAGES, a.id, { data: { ...back.data, content: { version: 2, nodes: [spacer('y')] } }, baseVersionId: back.meta.latestVersionId })
    await publishEntry(admin(), PAGES, a.id, {})
    expect(await localNodes()).toEqual(['y'])
    expect(await css()).not.toContain(`[data-s="${treeHook(a.id)}:x"]`)
  })

  it('keeps the local styles of a node a version waiting to be published has (another plugin keeps it: a review, a release, a schedule), until nothing holds it', async () => {
    // What waits is another plugin's (the editorial plugin's reviews, releases and schedules); a fixture holds it here.
    const held = new Set<string>()
    const holder = definePlugin({
      name: 'holder',
      version: '0.1.0',
      shade: '^0.1.0',
      description: 'Holds versions for the test.',
      keptVersions: () => sql`select unnest(string_to_array(${[...held].join(',')}, ',')) as v`
    })
    await site.drop()
    site = await websiteTest({ plugins: [holder] })
    const css = async () => (await site.read<Response>('/styles.css')).text()
    const page = await createEntry(admin(), PAGES, { data: { title: 'Held', slug: 'held', content: { version: 2, nodes: [spacer('x')] } } })
    await publishEntry(admin(), PAGES, page.id, {})
    // V2 adds n, styled (the styles' save makes the version that carries them), and waits to be published.
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: { version: 2, nodes: [spacer('x'), spacer('n')] } }, baseVersionId: page.meta.latestVersionId })
    await saveLatestStyles(admin(), sheet(page.id, ['x', 'n']))
    const v2 = await getEntry(admin(), PAGES, page.id)
    held.add(v2.meta.latestVersionId!.toLowerCase())
    // A later draft V3 drops n: n is in neither the working copy nor the live version, but V2 still has it.
    const v3 = await saveEntry(admin(), PAGES, page.id, { data: { ...v2.data, content: { version: 2, nodes: [spacer('x')] } }, baseVersionId: v2.meta.latestVersionId })
    expect(await localNodes(page.id)).toEqual(['n', 'x'])
    // Saving the (whole) sheet keeps them too.
    await saveLatestStyles(admin(), sheet(page.id, ['x', 'n']))
    expect(await localNodes(page.id)).toEqual(['n', 'x'])
    // V2 goes live with n styled.
    await publishEntry(admin(), PAGES, page.id, { versionId: v2.meta.latestVersionId! })
    held.clear()
    expect(await css()).toContain(`[data-s="${treeHook(page.id)}:n"]`)
    // Once V3 is published and nothing waits with n, its styles go.
    await publishEntry(admin(), PAGES, page.id, { versionId: v3.meta.latestVersionId! })
    expect(await localNodes(page.id)).toEqual(['x'])
  })

  it('stores no local styles of nodes a page doesn\'t have, so a stale sheet never reattaches them to a new node', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'A', slug: 'a', content: { version: 2, nodes: [spacer('keep'), spacer('live')] } } })
    await publishEntry(admin(), PAGES, page.id, {})
    // The draft drops "live"; the published version still has it.
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: { version: 2, nodes: [spacer('keep')] } }, baseVersionId: page.meta.latestVersionId })
    // An admin's stale sheet still names "gone", which no version the page shows has.
    const saved = await saveLatestStyles(admin(), sheet(page.id, ['keep', 'live', 'gone']))
    expect(Object.keys(saved.local?.[page.id] ?? {}).sort()).toEqual(['keep', 'live'])
    expect(await localNodes()).toEqual(['keep', 'live'])
    const draft = await getEntry(admin(), PAGES, page.id)
    // A node added later with the id "gone" gets no styling.
    await saveEntry(admin(), PAGES, page.id, { data: { ...draft.data, content: { version: 2, nodes: [spacer('keep'), spacer('gone')] } }, baseVersionId: draft.meta.latestVersionId })
    expect(await localNodes()).toEqual(['keep', 'live'])
  })

  it('resolves background images as the plugin, whatever the publisher may read of the media library', async () => {
    const [image] = await site.test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10 }).returning()
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), classes: [{ id: 'hero', name: 'Hero', rules: [{ declarations: { 'background-image': { kind: 'image', mediaId: image!.id } } }] }] } as unknown as StyleSheet)
    // A publisher whose custom role may publish pages but not read the media library.
    const publisher = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Publisher', customRole: 'pages-only' } })
    expect(await compileStylesPublishCheck(site.test.db, { id: '00000000-0000-4000-8000-000000000000', data: {} }, publisher)).toEqual([])
    expect(await (await site.read<Response>('/styles.css')).text()).toContain('background-image:url("https://admin.example.org/uploads/voorbeeld.jpg")')
  })

  it('keeps a page\'s local styles while it is in the trash, and removes them with the page', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg', content: { version: 2, nodes: [spacer('a')] } } })
    await saveLatestStyles(admin(), sheet(page.id, ['a']))
    // In the trash it can be restored as it was (decision 0008 point 14); deleted forever, its row goes, and they with it.
    await deleteEntry(admin(), PAGES, page.id)
    expect(await localNodes()).toHaveLength(1)
    await site.test.db.delete(websitePages).where(eq(websitePages.id, page.id))
    expect(await localNodes()).toEqual([])
  })

  it('compiles the styles when a page is published, and refuses styles that don\'t compile', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    await saveLatestStyles(admin(), sheet(page.id, ['a']))
    expect(await (await site.read<Response>('/styles.css')).text()).toBe('')
    await publishEntry(admin(), PAGES, page.id, {})
    const css = await (await site.read<Response>('/styles.css')).text()
    expect(css).toContain('.note{color:var(--color-primary)}')
    expect(css).toContain(`[data-s="${treeHook(page.id)}:a"]{color:#b91c1c}`)
    // Without the theme's variables: a frontend writes them from the current theme (HT1).
    expect(css).not.toContain('--color-primary:')
    // After them, where a navigation folds at each of the sheet's breakpoints (its `foldAt`).
    expect(css).toContain('@media (min-width:768px){.shade-navigation[data-shade-fold="tablet"]>.shade-navigation__nav')
    expect(css).toContain('[data-shade-fold="desktop"]')

    // Styles stored past the gate (written to the table directly) that don't validate: the publish is refused, by the
    // accessibility check, which runs before the styles compile and can't check contrast without them; and the compile
    // refuses them on its own.
    await site.test.db.update(websiteStyles).set({ sheet: { ...emptyStyleSheet(), classes: [{ id: 'x', name: 'X', rules: [{ declarations: { behavior: 'url(evil)' } }] }] } as never })
    await expect(publishEntry(admin(), PAGES, page.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ message: expect.stringContaining('The site\'s styles don\'t validate') })] })
    expect(await compileStylesPublishCheck(site.test.db, { id: page.id, data: page.data }, admin())).toEqual([expect.objectContaining({ message: expect.stringContaining('The site\'s styles don\'t compile') })])
    expect(await (await site.read<Response>('/styles.css')).text()).toBe(css)
  })

  it('saves against the revision it was read at: a second save from the same read is a CONFLICT and the first save survives', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a'), spacer('b')] } } })
    // Nothing saved yet: no revision.
    const first = await getStyles(admin())
    expect(first.revision).toBeNull()
    // Two editors read the same sheet; the first restyles a, the second b.
    const read = await saveStyles(admin(), { ...sheet(page.id, ['a']), revision: first.revision })
    expect(read.revision).toEqual(expect.any(String))
    await expect(saveStyles(admin(), { ...sheet(page.id, ['b']), revision: first.revision })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await localNodes()).toEqual(['a'])
    expect((await getStyles(admin())).revision).toBe(read.revision)
    // Based on what it gave back, the next save passes and moves the revision on.
    const next = await saveStyles(admin(), { ...sheet(page.id, ['a', 'b']), revision: read.revision })
    expect(next.revision).not.toBe(read.revision)
    expect(await localNodes()).toEqual(['a', 'b'])
  })

  it('needs the revision in the body: a string, or null while nothing was saved', async () => {
    await expect(saveStyles(admin(), emptyStyleSheet())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'revision' }] })
    await expect(saveStyles(admin(), { ...emptyStyleSheet(), revision: 7 })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'revision' }] })
    await expect(saveStyles(admin(), { ...emptyStyleSheet(), revision: null })).resolves.toMatchObject({ revision: expect.any(String) })
    // A revision of a sheet that never existed: stale too.
    await expect(saveStyles(admin(), { ...emptyStyleSheet(), revision: null })).rejects.toMatchObject({ code: 'CONFLICT' })
    // A body that is no object has no revision either.
    for (const body of [null, 'styles', [emptyStyleSheet()]]) {
      await expect(saveStyles(admin(), body)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'revision' }] })
    }
  })

  it('keeps a colour variable an animation uses, and lets someone who is no designer save a sheet without local styles', async () => {
    const top = await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: { version: 2, nodes: [spacer('free')] } } })
    const brand = { id: 'brand', modes: ['light'], variables: [{ name: 'brand', type: 'color', values: { light: { kind: 'color', hex: '#0b6e4f' } } }] }
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), variables: [brand] })
    const glow = {
      id: 'glow',
      trigger: { on: 'inView', node: 'free', threshold: 0.25 },
      targets: ['free'],
      animation: { kind: 'keyframes', keyframes: [{ color: { kind: 'var', name: 'brand' } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } }
    }
    await saveTreeInteractions(admin(), `part-${top.id}`, { interactions: [glow] })
    await expect(saveLatestStyles(admin(), emptyStyleSheet())).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'variables', message: 'The colour brand is used by the animation glow' }] })

    setCustomRoles([{ key: 'stylist', actions: ['website.styles.read', 'website.styles.update'] }])
    const stylist = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Stylist', customRole: 'stylist' } })
    const saved = await saveLatestStyles(stylist, { ...emptyStyleSheet(), variables: [brand], classes: [{ id: 'note', name: 'Note', rules: [] }] })
    expect(saved.classes.map(style => style.id)).toEqual(['note'])
    expect(saved.local).toBeUndefined()
  })

  it('keeps a breakpoint a header animation uses, and the styles of a header locked element', async () => {
    const top = await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: { version: 2, nodes: [{ ...spacer('locked'), locks: { styles: true } }, spacer('free')] } } })
    const treeId = `part-${top.id}`
    const fade = {
      id: 'in',
      trigger: { on: 'inView', node: 'free', threshold: 0.25 },
      targets: ['free'],
      scope: { base: true, breakpoints: ['tablet'] },
      animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } }
    }
    await saveTreeInteractions(admin(), treeId, { interactions: [fade] })
    const withoutTablet = { ...emptyStyleSheet(), breakpoints: emptyStyleSheet().breakpoints.filter(breakpoint => breakpoint.id !== 'tablet') }
    await expect(saveLatestStyles(admin(), withoutTablet)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ message: 'The breakpoint tablet is used by the animation in' }] })

    // A custom role that may save styles but isn't a designer: the lock on the header's element holds. A header's own
    // styles are a version of it (WS-AI U1), so they take its collection's update action too.
    const local = (node: string) => ({ ...emptyStyleSheet(), local: { [treeId]: { [node]: red } } })
    setCustomRoles([{ key: 'stylist', actions: ['website.styles.read', 'website.styles.update'] }])
    await expect(saveLatestStyles(site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Stylist', customRole: 'stylist' } }), local('free'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    setCustomRoles([{ key: 'stylist', actions: ['website.styles.read', 'website.styles.update', `collections.${PARTS}.read`, `collections.${PARTS}.update`] }])
    const stylist = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Stylist', customRole: 'stylist' } })
    await expect(saveLatestStyles(stylist, local('locked'))).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: `local.${treeId}.locked` }] })
    await saveLatestStyles(stylist, local('free'))
    expect(await site.test.db.select().from(websitePartStyles).where(eq(websitePartStyles.part, top.id))).toEqual([expect.objectContaining({ nodeId: 'free' })])
    // The designer may.
    await saveLatestStyles(admin(), local('locked'))
  })

  it('compiles at publish the sheet as it is, never one a save replaced meanwhile (W8)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    await saveLatestStyles(admin(), emptyStyleSheet())
    // A save of the styles has written its sheet and stops before it commits (at its audit entry) while the page is published.
    const release = await holdLock(site.test.db, sql`lock table audit_log in exclusive mode`)
    const saving = saveLatestStyles(admin(), sheet(page.id, []))
    await untilWaiting(site.test.db, 1, saving)
    const publishing = publishEntry(admin(), PAGES, page.id, {})
    await untilWaiting(site.test.db, 2, publishing)
    await release()
    expect(await Promise.all([outcomeOf(saving), outcomeOf(publishing)])).toEqual(['ok', 'ok'])
    // The live CSS is the saved sheet's, with the class the save added.
    expect(await (await site.read<Response>('/styles.css')).text()).toContain('.note{color:var(--color-primary)}')
  })
})
