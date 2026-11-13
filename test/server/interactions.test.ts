import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, setCustomRoles, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { getEntry, saveEntry, SYSTEM_ACTOR_ID, type ShadeError } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { createComponent, updateComponent } from '../../server/components.ts'
import { getTreeInteractions, saveTreeInteractions } from '../../server/interactions.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * The site's interactions (decision 0015, editor plan C7): kept per tree beside the styles, checked against the tree
 * and the styles when saved, tidied when a page or component no longer has their nodes, kept for the site when a page
 * is published, played by a page's islands, and holding on to the breakpoints they use.
 */
describe.skipIf(!TEST_DATABASE_URL)('the site\'s interactions', () => {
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

  it('are played by the page\'s islands only once saved, and only those an action plays', async () => {
    const button = { id: 'go', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events: [{ on: 'click', actions: [{ action: 'playInteraction', interaction: 'wave' }] }], children: [text('go-t', 'Zwaai')] }
    const island = tree(heading(), { id: 'i', type: 'island', render: 'client', state: {}, children: [button] })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    const save = () => getEntry(admin(), PAGES, page.id).then(entry => saveEntry(admin(), PAGES, page.id, { data: { ...entry.data, content: island }, baseVersionId: entry.meta.latestVersionId }))
    expect(await issuesOf(save())).toEqual(['The page has no interaction wave'])
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('wave', 'h')], tree: island })
    expect(await issuesOf(save())).toEqual(['The page has no interaction wave'])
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

  it('keep the breakpoints and colours they use in the styles, and go with a component\'s nodes', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading()) } })
    await saveTreeInteractions(admin(), page.id, { interactions: [fade('in', 'h', { scope: { base: true, breakpoints: ['tablet'] } })] })
    const withoutTablet = { ...emptyStyleSheet(), breakpoints: emptyStyleSheet().breakpoints.filter(breakpoint => breakpoint.id !== 'tablet') }
    expect(await issuesOf(saveLatestStyles(admin(), withoutTablet))).toEqual(['The breakpoint tablet is used by the animation in'])

    await createComponent(admin(), 'card', { label: 'Card', props: {}, slots: {}, variants: {}, tree: tree(heading('root'), heading('extra')) })
    await saveTreeInteractions(admin(), 'component-card', { interactions: [fade('pop', 'root'), fade('more', 'extra')] })
    await updateComponent(admin(), 'card', { label: 'Card', props: {}, slots: {}, variants: {}, tree: tree(heading('root')) })
    expect((await getTreeInteractions(admin(), 'component-card')).map(item => item.id)).toEqual(['pop'])
  })
})
