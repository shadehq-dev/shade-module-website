import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/plugin-sdk/testing'
import { getEntry, saveEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { findNode, type NodeTree, type TreeNode } from '@shadestack/tree'
import { PAGES } from '../../shared/collections.ts'
import { getComponent, makeComponent } from '../../server/components.ts'
import { copySlug, duplicatePage } from '../../server/duplicate.ts'
import { getTreeInteractions, saveTreeInteractions } from '../../server/interactions.ts'
import { websiteTools } from '../../server/mcp.ts'
import { getPage } from '../../server/pages.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

const text = (id: string, nl: string, en?: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl, ...(en ? { en } : {}) } } })
const section = (id: string, nl: string, en?: string) => ({ id, type: 'element', tag: 'section', children: [{ id: `${id}-title`, type: 'element', tag: 'h2', children: [text(`${id}-text`, nl, en)] }] })
const tree = (...nodes: unknown[]) => ({ version: 2, nodes }) as unknown as NodeTree
const ink = { rules: [{ declarations: { color: { kind: 'color', hex: '#0b6e4f' } } }] }

describe('the slug of a copy', () => {
  it('puts -copy on the last part, then counts', () => {
    expect(copySlug('over-ons', new Set())).toBe('over-ons-copy')
    expect(copySlug('vergelijk/a', new Set())).toBe('vergelijk/a-copy')
    expect(copySlug('over-ons', new Set(['over-ons-copy']))).toBe('over-ons-copy-2')
    expect(copySlug('over-ons', new Set(['over-ons-copy', 'over-ons-copy-2']))).toBe('over-ons-copy-3')
    expect(copySlug('', new Set())).toBe('copy')
    expect(copySlug('a/b', new Set(['a/b-copy']))).toBe('a/b-copy-2')
  })
})

describe('copying pages and nodes', () => {
  let site: WebsiteTest
  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })
  const admin = (): ServiceContext => site.ctx('admin')
  /** Calls a tool as the AI client does (the `ai` role, over MCP): input parsed with the tool's schema first. */
  const call = (name: string, input: Record<string, unknown>) => {
    const tool = websiteTools.find(candidate => candidate.spec.name === name)!.spec
    return tool.handler(site.ctx('ai', { via: 'mcp' }), tool.input.parse(input) as never) as Promise<Record<string, unknown>>
  }

  /** A page in Dutch and English, with a FAQ, an own style on its section and an animation. */
  async function comparison(slug = 'vergelijk/a') {
    const page = await createEntry(admin(), PAGES, {
      data: {
        title: 'Vergelijk A',
        slug,
        seo: { title: 'A tegen B', description: 'Een vergelijking.' },
        structuredData: { breadcrumb: true, faq: [{ question: 'Welke is sneller?', answer: 'A.' }] },
        content: tree(section('hero', 'Welkom', 'Welcome'), section('other', 'Anders'))
      }
    })
    const faqId = ((await getEntry(admin(), PAGES, page.id)).data.structuredData as { faq: { id: string }[] }).faq[0]!.id
    await saveEntry(admin(), PAGES, page.id, {
      data: { title: 'Compare A', slug: slug.replace('vergelijk', 'compare'), seo: { title: 'A versus B' }, structuredData: { faq: [{ id: faqId, question: 'Which is faster?', answer: 'A.' }] } },
      baseVersionId: (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId,
      locale: 'en'
    })
    const sheet = await getStyles(admin())
    await saveStyles(admin(), { ...sheet, local: { ...sheet.local, [page.id]: { hero: ink } } })
    await saveTreeInteractions(admin(), page.id, { interactions: [{ id: 'fade', trigger: { on: 'load' }, targets: ['hero'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 300, unit: 'ms' } } } }] })
    return page
  }

  it('copies a page as a draft with every language, its styles and its animations, the language pair kept', async () => {
    const source = await comparison()
    await publishEntry(admin(), PAGES, source.id, {})
    const copy = await duplicatePage(admin(), source.id, {})
    expect(copy).toMatchObject({ title: 'Vergelijk A (copy)', slug: 'vergelijk/a-copy', status: 'draft', seo: { title: 'A tegen B', description: 'Een vergelijking.' }, structuredData: { breadcrumb: true, faq: [{ question: 'Welke is sneller?', answer: 'A.' }] } })
    expect(copy.draft!.content.nodes.map(node => node.id)).toEqual(['hero', 'other'])
    const english = await getEntry(admin(), PAGES, copy.id, { locale: 'en' })
    expect(english.data).toMatchObject({ title: 'Compare A (copy)', slug: 'compare/a-copy', seo: { title: 'A versus B' }, structuredData: { faq: [{ question: 'Which is faster?' }] } })
    expect((await getStyles(admin())).local?.[copy.id]).toEqual({ hero: ink })
    // The original is as it was, and a second copy counts.
    expect(await getPage(admin(), source.id)).toMatchObject({ slug: 'vergelijk/a', status: 'published' })
    expect((await duplicatePage(admin(), source.id, {})).slug).toBe('vergelijk/a-copy-2')
    expect((await getEntry(admin(), PAGES, (await duplicatePage(admin(), source.id, {})).id, { locale: 'en' })).data.slug).toBe('compare/a-copy-3')
  })

  it('leaves the own styles and animations behind when the caller may not change them', async () => {
    const source = await comparison()
    // An editor may copy a page (and design it) but not change styles.
    const copy = await duplicatePage(site.ctx('editor'), source.id, {})
    expect(copy.title).toBe('Vergelijk A (copy)')
    expect((await getStyles(admin())).local?.[copy.id]).toBeUndefined()
    expect(await getTreeInteractions(admin(), copy.id)).toEqual([])
  })

  it('takes the title and slugs it is given, per language, and refuses a language the site lacks', async () => {
    const source = await comparison()
    const copy = await duplicatePage(admin(), source.id, { title: 'Vergelijk C', slug: 'vergelijk/c', translations: { en: { title: 'Compare C', slug: 'compare/c' } } })
    expect(copy).toMatchObject({ title: 'Vergelijk C', slug: 'vergelijk/c' })
    expect((await getEntry(admin(), PAGES, copy.id, { locale: 'en' })).data).toMatchObject({ title: 'Compare C', slug: 'compare/c' })
    await expect(duplicatePage(admin(), source.id, { translations: { zz: { title: 'Zzz' } } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  describe('what a copy keeps of the other languages', () => {
    const faqIds = async (id: string) => ((await getEntry(admin(), PAGES, id)).data.structuredData as { faq: { id: string }[] }).faq.map(item => item.id)

    const article = () => createEntry(admin(), PAGES, {
      data: {
        title: 'Artikel',
        slug: 'artikel',
        seo: { title: 'Een artikel', description: 'Over iets.' },
        structuredData: { article: true, articleAuthor: 'Sanne', faq: [{ question: 'Eerste?', answer: 'Een.' }, { question: 'Tweede?', answer: 'Twee.' }] },
        content: tree()
      }
    })

    it('keeps the description, the author and the parts of the FAQ that have a translation', async () => {
      const page = await article()
      const ids = await faqIds(page.id)
      await saveEntry(admin(), PAGES, page.id, {
        data: {
          title: 'Article',
          seo: { description: 'About something.' },
          structuredData: { articleAuthor: 'Sanne (en)', faq: [{ id: ids[0]!, question: 'First?' }, { id: ids[1]!, answer: 'Two.' }] }
        },
        baseVersionId: (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId,
        locale: 'en'
      })
      const copy = await duplicatePage(admin(), page.id, {})
      const english = (await getEntry(admin(), PAGES, copy.id, { locale: 'en' })).data
      expect(english).toMatchObject({ title: 'Article (copy)', seo: { description: 'About something.' }, structuredData: { articleAuthor: 'Sanne (en)' } })
      const copiedIds = await faqIds(copy.id)
      expect(copiedIds).not.toEqual(ids)
      expect((english.structuredData as { faq: Record<string, unknown>[] }).faq).toMatchObject([
        { id: copiedIds[0], question: 'First?' },
        { id: copiedIds[1], answer: 'Two.' }
      ])
    })

    it('keeps a translated author on its own, when no FAQ entry has a translation', async () => {
      const page = await article()
      await saveEntry(admin(), PAGES, page.id, { data: { structuredData: { articleAuthor: 'Sanne (en)' } }, baseVersionId: (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId, locale: 'en' })
      const copy = await duplicatePage(admin(), page.id, {})
      const english = (await getEntry(admin(), PAGES, copy.id, { locale: 'en' })).data.structuredData as { articleAuthor: string }
      expect(english.articleAuthor).toBe('Sanne (en)')
    })

    it('saves no translation when the source has none', async () => {
      const page = await article()
      const copy = await duplicatePage(admin(), page.id, {})
      const english = await getEntry(admin(), PAGES, copy.id, { locale: 'en' })
      expect(english.meta.missing).toEqual(expect.arrayContaining(['title']))
      expect(copy).toMatchObject({ title: 'Artikel (copy)', slug: 'artikel-copy', structuredData: { article: { author: 'Sanne' } } })
    })
  })

  it('makes a home page copy a page called copy, and refuses an item template', async () => {
    const home = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: tree() } })
    expect((await duplicatePage(admin(), home.id, {})).slug).toBe('copy')
    const template = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', templateFor: 'website-posts', itemPath: 'berichten', content: tree() } })
    await expect(duplicatePage(admin(), template.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('copies a node with its own styles and animations, in the page or into another, over MCP', async () => {
    const source = await comparison()
    const target = await createEntry(admin(), PAGES, { data: { title: 'Doel', slug: 'doel', content: tree(section('first', 'Eerst')) } })
    const draftId = (await getPage(admin(), source.id)).draft!.id
    const inPage = await call('website_duplicate_node', { pageId: source.id, nodeId: 'hero', baseVersionId: draftId }) as { nodeId: string }
    const nodes = (await getPage(admin(), source.id)).draft!.content.nodes
    expect(nodes.map(node => node.id)).toEqual(['hero', inPage.nodeId, 'other'])
    expect(inPage.nodeId).not.toBe('hero')
    expect((await getStyles(admin())).local?.[source.id]).toMatchObject({ hero: ink, [inPage.nodeId]: ink })
    // The copy fades in as the original does, under an animation of its own.
    expect((await getTreeInteractions(admin(), source.id)).map(item => [item.id, 'targets' in item ? item.targets : []])).toEqual([['fade', ['hero']], ['fade-copy', [inPage.nodeId]]])
    // The copy's children have new ids too.
    const copied = findNode((await getPage(admin(), source.id)).draft!.content, inPage.nodeId)!.node as TreeNode & { children: { id: string }[] }
    expect(copied.children[0]!.id).not.toBe('hero-title')

    const across = await call('website_duplicate_node', { pageId: source.id, nodeId: 'hero', toPageId: target.id, position: { parentId: null, index: 0 } }) as { nodeId: string }
    expect((await getPage(admin(), target.id)).draft!.content.nodes.map(node => node.id)).toEqual([across.nodeId, 'first'])
    expect((await getStyles(admin())).local?.[target.id]).toEqual({ [across.nodeId]: ink })
    expect(await getTreeInteractions(admin(), target.id)).toMatchObject([{ id: 'fade-copy', targets: [across.nodeId] }])
    // A node no animation names is copied alone.
    await call('website_duplicate_node', { pageId: source.id, nodeId: 'other' })
    expect(await getTreeInteractions(admin(), source.id)).toHaveLength(2)
    // The old draft id is refused after a change, and another page needs a position.
    await expect(call('website_duplicate_node', { pageId: source.id, nodeId: 'hero', baseVersionId: draftId })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call('website_duplicate_node', { pageId: source.id, nodeId: 'hero', toPageId: target.id })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('makes a component of nodes next to each other, with an instance in their place and the ids that moved', async () => {
    const source = await comparison()
    const content = (await getPage(admin(), source.id)).draft!.content
    const made = await makeComponent(admin(), 'kop', { label: 'Kop', tree: content, nodeIds: ['hero'] })
    expect(made.tree.nodes).toMatchObject([{ id: made.instanceId, type: 'component', component: 'kop' }, { id: 'other' }])
    expect(new Set(made.moved)).toEqual(new Set(['hero', 'hero-title', 'hero-text']))
    expect((await getComponent(admin(), 'kop')).tree.nodes.map(node => node.id)).toEqual(['hero'])
    // Nodes that aren't next to each other, and a name that is taken, are refused.
    await expect(makeComponent(admin(), 'twee', { label: 'Twee', tree: content, nodeIds: ['other', 'nope'] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(makeComponent(admin(), 'kop', { label: 'Kop', tree: content, nodeIds: ['other'] })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  describe('animations when nodes become a component', () => {
    const keyframes = { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 300, unit: 'ms' } } }
    const fade = (id: string, trigger: Record<string, unknown>, targets: string[]) => ({ id, trigger, targets, animation: keyframes })
    /** The page's animations: on hero, on hero's title, one clicked on `other` that fades hero, one on `other`. */
    const animations = [
      fade('fade', { on: 'load' }, ['hero']),
      fade('title-fade', { on: 'load' }, ['hero-title']),
      fade('reveal', { on: 'inView', node: 'other', threshold: 0.25 }, ['hero']),
      fade('other-fade', { on: 'load' }, ['other'])
    ]
    const ids = (list: readonly { id: string }[]) => list.map(item => item.id)

    it.each([
      { name: 'takes what the moved nodes hold, drops one that spans moved and unmoved nodes', nodeIds: ['hero'], moved: ['fade', 'title-fade'], dropped: ['reveal'], left: ['other-fade'] },
      { name: 'takes the animations of nodes that have none for the rest', nodeIds: ['other'], moved: ['other-fade'], dropped: ['reveal'], left: ['fade', 'title-fade'] }
    ])('$name', async ({ nodeIds, moved, dropped, left }) => {
      const source = await comparison()
      const content = (await getPage(admin(), source.id)).draft!.content
      const made = await makeComponent(admin(), 'kop', { label: 'Kop', tree: content, nodeIds, interactions: animations })
      expect(ids(made.animations)).toEqual(moved)
      expect(made.dropped).toEqual(dropped)
      expect(ids(made.remaining)).toEqual(left)
      // The component holds them under the ids the nodes kept.
      expect(ids(await getTreeInteractions(admin(), 'component-kop'))).toEqual(moved)
    })

    it('moves an island animation nothing plays, and drops one that a node that stays plays', async () => {
      const island = fade('island', { on: 'action' }, ['hero'])
      const player = { id: 'play', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events: [{ on: 'click', actions: [{ action: 'playInteraction', interaction: 'island' }] }] }
      const played = tree(section('hero', 'Welkom'), { id: 'isl', type: 'island', render: 'client', state: {}, children: [player] })
      const apart = await makeComponent(admin(), 'a', { label: 'A', tree: played, nodeIds: ['hero'], interactions: [island] })
      expect([ids(apart.animations), apart.dropped, ids(apart.remaining)]).toEqual([[], ['island'], []])
      const alone = await makeComponent(admin(), 'b', { label: 'B', tree: tree(section('hero', 'Welkom')), nodeIds: ['hero'], interactions: [island] })
      expect(ids(alone.animations)).toEqual(['island'])
      expect(ids(await getTreeInteractions(admin(), 'component-b'))).toEqual(['island'])
    })

    it('moves them over MCP: the component has them, the page no longer does', async () => {
      const source = await comparison()
      await saveTreeInteractions(admin(), source.id, { interactions: animations })
      const done = await call('website_make_component', { pageId: source.id, nodeIds: ['hero'], name: 'kop', label: 'Kop' })
      expect(done.droppedAnimations).toEqual(['reveal'])
      expect(ids(await getTreeInteractions(admin(), 'component-kop'))).toEqual(['fade', 'title-fade'])
      expect(ids(await getTreeInteractions(admin(), source.id))).toEqual(['other-fade'])
    })
  })

  it('makes a component of nodes over MCP, their own styles going with them', async () => {
    const source = await comparison()
    const draftId = (await getPage(admin(), source.id)).draft!.id
    const made = await call('website_make_component', { pageId: source.id, nodeIds: ['hero'], name: 'kop', label: 'Kop', baseVersionId: draftId }) as { instanceId: string }
    expect((await getPage(admin(), source.id)).draft!.content.nodes).toMatchObject([{ id: made.instanceId, type: 'component', component: 'kop' }, { id: 'other' }])
    expect((await getComponent(admin(), 'kop')).tree.nodes.map(node => node.id)).toEqual(['hero'])
    const local = (await getStyles(admin())).local
    expect(local?.['component-kop']).toEqual({ hero: ink })
    expect(local?.[source.id] ?? {}).toEqual({})
    // Nodes that aren't next to each other, a taken name and a stale draft are refused, and nothing is made.
    await expect(call('website_make_component', { pageId: source.id, nodeIds: ['other', 'nope'], name: 'twee', label: 'Twee' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_make_component', { pageId: source.id, nodeIds: ['other'], name: 'kop', label: 'Kop' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call('website_make_component', { pageId: source.id, nodeIds: ['other'], name: 'ander', label: 'Ander', baseVersionId: draftId })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(getComponent(admin(), 'ander')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('copies a page over MCP, unpublished', async () => {
    const source = await comparison()
    const done = await call('website_duplicate_page', { pageId: source.id, title: 'Vergelijk D', slug: 'vergelijk/d' })
    expect(done).toMatchObject({ slug: 'vergelijk/d', title: 'Vergelijk D', status: 'draft' })
  })
})
