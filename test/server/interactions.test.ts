import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, setCustomRoles } from '@shadestack/plugin-sdk/testing'
import { getEntry, saveEntry, SYSTEM_ACTOR_ID, type ShadeError } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { createComponent, getComponent, updateComponent } from '../../server/components.ts'
import { getTreeInteractions, publishedPartInteractions, saveTreeInteractions } from '../../server/interactions.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { updateLatestComponent } from '../testing/components.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * The site's interactions (decision 0015, editor plan C7): kept per tree beside the styles, checked against the tree
 * and the styles when saved, tidied when a page or component no longer has their nodes, kept for the site when a page
 * is published, played by a page's islands, and holding on to the breakpoints they use.
 */
describe('the site\'s interactions', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
  const heading = (id = 'h') => ({ id, type: 'element', tag: 'h1', children: [text(`${id}-t`, 'Welkom')] })
  const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
  const ms = (value: number) => ({ kind: 'time', value, unit: 'ms' })
  const fade = (id: string, target = 'h', extra: Record<string, unknown> = {}) => ({
    id,
    trigger: { on: 'inView', node: target, threshold: 0.25 },
    targets: [target],
    animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: ms(400) } },
    ...extra
  })

  const issuesOf = async (run: Promise<unknown>) => {
    try {
      await run
    } catch (error) {
      return ((error as ShadeError).issues ?? []).map(issue => issue.message)
    }
    return []
  }

  it('are checked against the draft tree and the styles, and are a designer\'s with the styles\' permission', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    // Against the editor's draft, which holds a node the stored page doesn't have yet.
    const saved = await saveTreeInteractions(admin(), page.id, { interactions: [fade('in', 'new')], tree: tree(heading(), heading('new')) })
    expect(saved).toEqual([expect.objectContaining({ id: 'in', targets: ['new'] })])
    expect(await getTreeInteractions(admin(), page.id)).toEqual(saved)
    // Without a draft, the stored tree: a node it doesn't have is refused.
    expect(await issuesOf(saveTreeInteractions(admin(), page.id, { interactions: [fade('in', 'gone')] }))).not.toEqual([])
    // A breakpoint the styles don't have.
    expect(await issuesOf(saveTreeInteractions(admin(), page.id, { interactions: [fade('in', 'h', { scope: { base: true, breakpoints: ['wide'] } })] }))).not.toEqual([])
    // Editors read them; changing them takes the styles' permission, which stays the admins'.
    expect(await getTreeInteractions(site.ctx('editor'), page.id)).toEqual(saved)
    await expect(saveTreeInteractions(site.ctx('editor'), page.id, { interactions: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getTreeInteractions(admin(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('need the update action of the collection of the page or header they belong to', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    const part = await createEntry(admin(), PARTS, { data: { title: 'Kop', kind: 'header', content: tree(heading()) } })
    setCustomRoles([{ key: 'designer', actions: ['website.styles.update', 'website.pages.design'] }])
    const designer = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Designer', customRole: 'designer' } })
    await expect(saveTreeInteractions(designer, page.id, { interactions: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(saveTreeInteractions(designer, `part-${part.id}`, { interactions: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    setCustomRoles([])
  })

  it('go when a saved page no longer shows their nodes, and are kept for the site when it is published', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading(), heading('b')) } })
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('a'), fade('b', 'b')] })
    const published = await publishEntry(admin(), PAGES, page.id, {})
    const live = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(live.interactions).toMatchObject({ version: 1, interactions: [{ tree: page.id, id: 'a' }, { tree: page.id, id: 'b' }] })

    // A draft without b keeps b's animation while the live page shows b.
    const entry = await getEntry(admin(), PAGES, page.id)
    const draft = await saveEntry(admin(), PAGES, page.id, { data: { ...entry.data, content: tree(heading()) }, baseVersionId: published.meta.latestVersionId })
    expect((await getTreeInteractions(admin(), page.id)).map(item => item.id)).toEqual(['a', 'b'])
    // Published without b, the next save lets it go.
    await publishEntry(admin(), PAGES, page.id, {})
    await saveEntry(admin(), PAGES, page.id, { data: { ...draft.data, title: 'Hallo' }, baseVersionId: draft.meta.latestVersionId })
    expect((await getTreeInteractions(admin(), page.id)).map(item => item.id)).toEqual(['a'])
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).interactions).toMatchObject({ interactions: [{ id: 'a' }] })
  })

  it('go when a saved header no longer shows their nodes, and are kept for its pages when it is published', async () => {
    const part = await createEntry(admin(), PARTS, { data: { title: 'Kop', kind: 'header', content: tree(heading(), heading('b')) } })
    const treeId = `part-${part.id}`
    await saveTreeInteractions(admin(), treeId, { interactions: [fade('a'), fade('b', 'b')] })
    const published = await publishEntry(admin(), PARTS, part.id, {})
    expect(await publishedPartInteractions(site.ctx().db, part.id)).toMatchObject({ interactions: [{ tree: treeId, id: 'a' }, { tree: treeId, id: 'b' }] })

    // A draft without b keeps b's animation while the live header shows b.
    const entry = await getEntry(admin(), PARTS, part.id)
    const draft = await saveEntry(admin(), PARTS, part.id, { data: { ...entry.data, content: tree(heading()) }, baseVersionId: published.meta.latestVersionId })
    expect((await getTreeInteractions(admin(), treeId)).map(item => item.id)).toEqual(['a', 'b'])
    // Published without b, the next save lets it go.
    await publishEntry(admin(), PARTS, part.id, {})
    await saveEntry(admin(), PARTS, part.id, { data: { ...draft.data, title: 'Hoofd' }, baseVersionId: draft.meta.latestVersionId })
    expect((await getTreeInteractions(admin(), treeId)).map(item => item.id)).toEqual(['a'])
    expect(await publishedPartInteractions(site.ctx().db, part.id)).toMatchObject({ interactions: [{ id: 'a' }] })
  })

  it('are played by the page\'s islands only once saved, and only those an action plays', async () => {
    const button = { id: 'go', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events: [{ on: 'click', actions: [{ action: 'playInteraction', interaction: 'wave' }] }], children: [text('go-t', 'Zwaai')] }
    const island = tree(heading(), { id: 'i', type: 'island', render: 'client', state: {}, children: [button] })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    const save = () => getEntry(admin(), PAGES, page.id).then(entry => saveEntry(admin(), PAGES, page.id, { data: { ...entry.data, content: island }, baseVersionId: entry.meta.latestVersionId }))
    expect(await issuesOf(save())).toEqual(['The page has no interaction wave'])
    // Saved with the editor's draft, the animations make a version of the page with it (WS-AI U1): one the island can't
    // play refuses the whole save, and nothing is stored.
    expect(await issuesOf(saveTreeInteractions(admin(), page.id, { interactions: [fade('wave', 'h')], tree: island }))).toEqual(['The page has no interaction wave'])
    expect(await getTreeInteractions(admin(), page.id)).toEqual([])
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('wave', 'h', { trigger: { on: 'action' } })], tree: island })
    expect(await issuesOf(save())).toEqual([])
  })

  it('are refused with CONFLICT when the page was saved by someone else since the editor read it, and then store nothing', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    const read = page.meta.latestVersionId
    // Someone else saves the page meanwhile.
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Hallo' }, baseVersionId: read })
    await expect(saveTreeInteractions(admin(), page.id, { interactions: [fade('in')], baseVersionId: read })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await getTreeInteractions(admin(), page.id)).toEqual([])
    // Based on the page as it is now, they are stored.
    const now = (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId
    expect(await saveTreeInteractions(admin(), page.id, { interactions: [fade('in')], baseVersionId: now })).toHaveLength(1)
    await expect(saveTreeInteractions(admin(), page.id, { interactions: [], baseVersionId: 7 })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuse a publish where a light follows the pointer but the pointer is not followed over it', async () => {
    const lit = { kind: 'radial-gradient', position: 'pointer', rest: { x: 72, y: 34 }, stops: [{ color: { kind: 'color', hex: '#ffffff' } }, { color: { kind: 'color', hex: '#00000000' } }] }
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), classes: [{ id: 'lit', name: 'Lit', rules: [{ declarations: { 'background-image': lit } }] }] })
    const hero = { id: 'hero', type: 'element', tag: 'section', classes: ['lit'], children: [heading()] }
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(hero) } })
    expect(await issuesOf(publishEntry(admin(), PAGES, page.id, {}))).toEqual([expect.stringContaining('The element hero has a light that follows the pointer')])
    // Followed over the hero, it publishes, and the site follows the pointer there.
    await saveTreeInteractions(admin(), page.id, { interactions: [{ id: 'light', trigger: { on: 'pointer', node: 'hero' } }] })
    await publishEntry(admin(), PAGES, page.id, {})
    const live = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(live.interactions).toEqual({ version: 1, interactions: [{ tree: page.id, id: 'light', trigger: { on: 'pointer', node: 'hero', leave: 'stay' } }] })
  })

  it('keep the breakpoints and colours they use in the styles, and go with a component\'s nodes', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('in', 'h', { scope: { base: true, breakpoints: ['tablet'] } })] })
    const withoutTablet = { ...emptyStyleSheet(), breakpoints: emptyStyleSheet().breakpoints.filter(breakpoint => breakpoint.id !== 'tablet') }
    expect(await issuesOf(saveLatestStyles(admin(), withoutTablet))).toEqual(['The breakpoint tablet is used by the animation in'])

    await createComponent(admin(), 'card', { label: 'Card', props: {}, slots: {}, variants: {}, tree: tree(heading('root'), heading('extra')) })
    await saveTreeInteractions(admin(), 'component-card', { interactions: [fade('pop', 'root'), fade('more', 'extra')] })
    await updateLatestComponent(admin(), 'card', { label: 'Card', props: {}, slots: {}, variants: {}, tree: tree(heading('root')) })
    expect((await getTreeInteractions(admin(), 'component-card')).map(item => item.id)).toEqual(['pop'])
  })

  it('of a component are saved against its revision, and never lost to a change of it at the same moment (W2)', async () => {
    const read = await createComponent(admin(), 'card', { label: 'Card', props: {}, slots: {}, variants: {}, tree: tree(heading('root'), heading('extra')) })
    await saveTreeInteractions(admin(), 'component-card', { interactions: [fade('pop', 'root'), fade('more', 'extra')], revision: read.updatedAt })
    // Its animations, based on the component as it was before someone changed it, are refused.
    const changed = await updateComponent(admin(), 'card', { label: 'Kaart', props: {}, slots: {}, variants: {}, tree: tree(heading('root'), heading('extra')), revision: read.updatedAt })
    await expect(saveTreeInteractions(admin(), 'component-card', { interactions: [], revision: read.updatedAt })).rejects.toMatchObject({ code: 'CONFLICT', key: 'website.errors.componentChanged' })
    expect(await getTreeInteractions(admin(), 'component-card')).toHaveLength(2)

    // An animation saved while the component drops a node: the change waits for it, and tidies only what names that node.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const saving = saveTreeInteractions(admin(), 'component-card', { interactions: [fade('pop', 'root'), fade('more', 'extra'), fade('new', 'root')], revision: changed.updatedAt })
    await untilWaiting(site.test.owner, 1, saving)
    const dropping = updateComponent(admin(), 'card', { label: 'Kaart', props: {}, slots: {}, variants: {}, tree: tree(heading('root')), revision: changed.updatedAt })
    await untilWaiting(site.test.owner, 2, dropping)
    await release()
    expect(await Promise.all([outcomeOf(saving), outcomeOf(dropping)])).toEqual(['ok', 'ok'])
    expect((await getTreeInteractions(admin(), 'component-card')).map(item => item.id)).toEqual(['pop', 'new'])
    expect((await getComponent(admin(), 'card')).tree.nodes).toHaveLength(1)
  })

  it('of a page wait for a save of the page running at that moment, and are then refused (W3)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    const read = (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId
    // A save of the page has written and stops before it commits (at its audit entry) while its animations are saved.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const saving = saveEntry(admin(), PAGES, page.id, { data: { title: 'Welkom', slug: '', content: tree(heading(), heading('h2')) }, baseVersionId: read })
    await untilWaiting(site.test.owner, 1, saving)
    const animating = saveTreeInteractions(admin(), page.id, { interactions: [fade('in')], baseVersionId: read })
    await untilWaiting(site.test.owner, 2, animating)
    await release()
    expect(await Promise.all([outcomeOf(saving), outcomeOf(animating)])).toEqual(['ok', 'CONFLICT'])
    expect(await getTreeInteractions(admin(), page.id)).toEqual([])
  })

  it('saved while a page save drops nodes make a version of the page, so that save is refused and drops nothing (W3, U1)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading(), heading('gone')) } })
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('old', 'gone')] })
    const read = (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId
    // The animations are saved first and stop before they commit; the page's save, dropping a node, runs meanwhile.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const animating = saveTreeInteractions(admin(), page.id, { interactions: [fade('old', 'gone'), fade('in')], baseVersionId: read })
    await untilWaiting(site.test.owner, 1, animating)
    const saving = saveEntry(admin(), PAGES, page.id, { data: { title: 'Welkom', slug: '', content: tree(heading()) }, baseVersionId: read })
    await untilWaiting(site.test.owner, 2, saving)
    await release()
    // The changed animations are a new version of the page (WS-AI U1): the save from the version read before is a CONFLICT.
    expect(await Promise.all([outcomeOf(animating), outcomeOf(saving)])).toEqual(['ok', 'CONFLICT'])
    expect((await getTreeInteractions(admin(), page.id)).map(item => item.id)).toEqual(['old', 'in'])
  })
})
