import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { deleteEntry, getEntry, saveEntry, SYSTEM_ACTOR_ID } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet, type StyleSheet } from '@shadestack/styles'
import { PAGES } from '../../shared/collections.ts'
import { compileStylesPublishCheck, getStyles, saveStyles } from '../../server/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { websiteLocalStyles, websiteStyles } from '../../server/website.sql.ts'

/*
 * The site's styles beside its trees (decisions 0013, 0015): validated on save, local styles keyed by tree id (the
 * page) and node id, those of nodes that are gone removed in the page's save, compiled on publish.
 */
describe.skipIf(!TEST_DATABASE_URL)('the site\'s styles', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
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
    const saved = await saveStyles(admin(), sheet(page.id, ['a']))
    // The theme's tokens are the default variables (decision 0013); a sent `theme` collection is the theme's.
    expect(saved.variables[0]!.id).toBe('theme')
    expect(saved.classes.map(style => style.id)).toEqual(['note'])
    expect(saved.local).toEqual({ [page.id]: { a: red } })

    // A property off the allow-list, a value that isn't typed: refused, nothing stored.
    await expect(saveStyles(admin(), { ...sheet(page.id, []), classes: [{ id: 'bad', name: 'Bad', rules: [{ declarations: { behavior: { kind: 'keyword', value: 'url(x)' } } }] }] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(saveStyles(admin(), { version: 7 })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Local styles of a tree that is no page of the site.
    await expect(saveStyles(admin(), sheet('00000000-0000-4000-8000-000000000000', ['a']))).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await getStyles(admin())).classes.map(style => style.id)).toEqual(['note'])
    // Admins change the styles; editors read them.
    await expect(saveStyles(site.ctx('editor'), sheet(page.id, []))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getStyles(site.ctx('editor'))).local).toEqual({ [page.id]: { a: red } })
  })

  it('switches the starting point only while no style is set at a breakpoint', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    // Nothing at a breakpoint: mobile-first.
    expect((await saveStyles(admin(), { ...sheet(page.id, []), base: 'mobile-first' })).base).toBe('mobile-first')
    const atTablet = { ...sheet(page.id, []), base: 'mobile-first', classes: [{ id: 'note', name: 'Note', rules: [{ breakpoint: 'tablet', declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }] }
    await saveStyles(admin(), atTablet)
    // A rule at the tablet: the switch is refused, nothing stored; the same starting point still saves.
    await expect(saveStyles(admin(), { ...atTablet, base: 'desktop-first' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'base' }] })
    expect((await getStyles(admin())).base).toBe('mobile-first')
    await saveStyles(admin(), atTablet)
  })

  it('removes a node\'s local styles when a saved page no longer has it, so a new node with its id gets none', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a'), spacer('b')] } } })
    await saveStyles(admin(), sheet(page.id, ['a', 'b']))
    expect(await localNodes()).toEqual(['a', 'b'])

    // Saved without b: b's local styles go, in the same save.
    const withoutB = await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: { version: 2, nodes: [spacer('a')] } }, baseVersionId: page.meta.latestVersionId })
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
    await saveStyles(admin(), sheet(a.id, ['x', 'y']))
    await publishEntry(admin(), PAGES, a.id, {})
    const css = async () => (await site.read<Response>('/styles.css')).text()
    expect(await css()).toContain(`[data-shade-style="${a.id}:x"]`)

    // A draft of A without x (what the AI's website_remove_block_from_draft does): the live page still renders x.
    const live = await getEntry(admin(), PAGES, a.id)
    const draft = await saveEntry(admin(), PAGES, a.id, { data: { ...live.data, content: { version: 2, nodes: [spacer('y')] } }, baseVersionId: live.meta.latestVersionId })
    expect(await localNodes()).toEqual(['x', 'y'])
    // Another page's publish compiles the whole sheet: x's styling stays on the live site.
    await publishEntry(admin(), PAGES, b.id, {})
    expect(await css()).toContain(`[data-shade-style="${a.id}:x"]`)
    // Going back to the live content keeps them too.
    const back = await saveEntry(admin(), PAGES, a.id, { data: live.data, baseVersionId: draft.meta.latestVersionId })
    expect(await localNodes()).toEqual(['x', 'y'])

    // Gone from the draft and then published without it: gone from both, so its styles go with that publish.
    await saveEntry(admin(), PAGES, a.id, { data: { ...back.data, content: { version: 2, nodes: [spacer('y')] } }, baseVersionId: back.meta.latestVersionId })
    await publishEntry(admin(), PAGES, a.id, {})
    expect(await localNodes()).toEqual(['y'])
    expect(await css()).not.toContain(`[data-shade-style="${a.id}:x"]`)
  })

  it('keeps the local styles of a node a version waiting to be published has (a review, a release, a schedule), until nothing holds it', async () => {
    const css = async () => (await site.read<Response>('/styles.css')).text()
    const holders = {
      review: async (pageId: string, versionId: string) => {
        const [row] = await site.test.db.insert(tables.reviewRequests).values({ collection: PAGES, entryId: pageId, versionId }).returning()
        return () => site.test.db.update(tables.reviewRequests).set({ status: 'approved' }).where(eq(tables.reviewRequests.id, row!.id))
      },
      release: async (pageId: string, versionId: string) => {
        const [release] = await site.test.db.insert(tables.releases).values({ name: 'Spring' }).returning()
        await site.test.db.insert(tables.releaseItems).values({ releaseId: release!.id, collection: PAGES, entryId: pageId, versionId })
        return () => site.test.db.update(tables.releases).set({ status: 'published' }).where(eq(tables.releases.id, release!.id))
      },
      schedule: async (pageId: string, versionId: string) => {
        const [row] = await site.test.db.insert(tables.scheduledPublications).values({ targetType: 'entry', collection: PAGES, targetId: pageId, action: 'publish', versionId, runAt: new Date(Date.now() + 3_600_000) }).returning()
        return () => site.test.db.update(tables.scheduledPublications).set({ status: 'done' }).where(eq(tables.scheduledPublications.id, row!.id))
      }
    }
    for (const [kind, hold] of Object.entries(holders)) {
      const page = await createEntry(admin(), PAGES, { data: { title: kind, slug: kind, content: { version: 2, nodes: [spacer('x')] } } })
      await publishEntry(admin(), PAGES, page.id, {})
      // V2 adds n, styled, and waits to be published.
      const v2 = await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: { version: 2, nodes: [spacer('x'), spacer('n')] } }, baseVersionId: page.meta.latestVersionId })
      await saveStyles(admin(), sheet(page.id, ['x', 'n']))
      const done = await hold(page.id, v2.meta.latestVersionId!)
      // A later draft V3 drops n: n is in neither the working copy nor the live version, but V2 still has it.
      const v3 = await saveEntry(admin(), PAGES, page.id, { data: { ...v2.data, content: { version: 2, nodes: [spacer('x')] } }, baseVersionId: v2.meta.latestVersionId })
      expect(await localNodes(page.id), kind).toEqual(['n', 'x'])
      // Saving the (whole) sheet keeps them too.
      await saveStyles(admin(), sheet(page.id, ['x', 'n']))
      expect(await localNodes(page.id), kind).toEqual(['n', 'x'])
      // V2 goes live with n styled.
      await publishEntry(admin(), PAGES, page.id, { versionId: v2.meta.latestVersionId! })
      await done()
      expect(await css(), kind).toContain(`[data-shade-style="${page.id}:n"]`)
      // Once V3 is published and nothing waits with n, its styles go.
      await publishEntry(admin(), PAGES, page.id, { versionId: v3.meta.latestVersionId! })
      expect(await localNodes(page.id), kind).toEqual(['x'])
    }
  })

  it('stores no local styles of nodes a page doesn\'t have, so a stale sheet never reattaches them to a new node', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'A', slug: 'a', content: { version: 2, nodes: [spacer('keep'), spacer('live')] } } })
    await publishEntry(admin(), PAGES, page.id, {})
    // The draft drops "live"; the published version still has it.
    const draft = await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: { version: 2, nodes: [spacer('keep')] } }, baseVersionId: page.meta.latestVersionId })
    // An admin's stale sheet still names "gone", which no version the page shows has.
    const saved = await saveStyles(admin(), sheet(page.id, ['keep', 'live', 'gone']))
    expect(Object.keys(saved.local?.[page.id] ?? {}).sort()).toEqual(['keep', 'live'])
    expect(await localNodes()).toEqual(['keep', 'live'])
    // A node added later with the id "gone" gets no styling.
    await saveEntry(admin(), PAGES, page.id, { data: { ...draft.data, content: { version: 2, nodes: [spacer('keep'), spacer('gone')] } }, baseVersionId: draft.meta.latestVersionId })
    expect(await localNodes()).toEqual(['keep', 'live'])
  })

  it('resolves background images as the plugin, whatever the publisher may read of the media library', async () => {
    const [image] = await site.test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10 }).returning()
    await saveStyles(admin(), { ...emptyStyleSheet(), classes: [{ id: 'hero', name: 'Hero', rules: [{ declarations: { 'background-image': { kind: 'image', mediaId: image!.id } } }] }] } as unknown as StyleSheet)
    // A publisher whose custom role may publish pages but not read the media library.
    const publisher = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Publisher', customRole: 'pages-only' } })
    expect(await compileStylesPublishCheck(site.test.db, { id: '00000000-0000-4000-8000-000000000000', data: {} }, publisher)).toEqual([])
    expect(await (await site.read<Response>('/styles.css')).text()).toContain('background-image:url("https://admin.example.org/uploads/voorbeeld.jpg")')
  })

  it('removes a page\'s local styles with the page', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg', content: { version: 2, nodes: [spacer('a')] } } })
    await saveStyles(admin(), sheet(page.id, ['a']))
    await deleteEntry(admin(), PAGES, page.id)
    expect(await localNodes()).toEqual([])
  })

  it('compiles the styles when a page is published, and refuses styles that don\'t compile', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [spacer('a')] } } })
    await saveStyles(admin(), sheet(page.id, ['a']))
    expect(await (await site.read<Response>('/styles.css')).text()).toBe('')
    await publishEntry(admin(), PAGES, page.id, {})
    const css = await (await site.read<Response>('/styles.css')).text()
    expect(css).toContain('.note{color:var(--color-primary)}')
    expect(css).toContain(`[data-shade-style="${page.id}:a"]{color:#b91c1c}`)

    // Styles stored past the gate (written to the table directly) that don't validate: the publish is refused, by the
    // accessibility check, which runs before the styles compile and can't check contrast without them; and the compile
    // refuses them on its own.
    await site.test.db.update(websiteStyles).set({ sheet: { ...emptyStyleSheet(), classes: [{ id: 'x', name: 'X', rules: [{ declarations: { behavior: 'url(evil)' } }] }] } as never })
    await expect(publishEntry(admin(), PAGES, page.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ message: expect.stringContaining('The site\'s styles don\'t validate') })] })
    expect(await compileStylesPublishCheck(site.test.db, { id: page.id, data: page.data }, admin())).toEqual([expect.objectContaining({ message: expect.stringContaining('The site\'s styles don\'t compile') })])
    expect(await (await site.read<Response>('/styles.css')).text()).toBe(css)
  })
})
