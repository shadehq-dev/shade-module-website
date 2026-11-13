import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { indexSearch, publishEntry, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import type { NodeTree } from '@shadestack/tree'
import { findNode, type TreeNode } from '@shadestack/tree'
import website from '../../plugin.ts'
import { PAGES } from '../../shared/collections.ts'
import { createComponent } from '../../server/components.ts'
import { websiteTools } from '../../server/mcp.ts'
import { createPage, getPage, saveDraft } from '../../server/pages.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * The website's MCP tools (decision 0013): the AI reads pages and the layout, drafts pages and changes their elements
 * one node at a time (editor plan C3), never publishing. Moved from core's ai/server/mcp/tools.test.ts (the page tools,
 * then core's).
 */

const text = (id: string, value: Record<string, string>) => ({ id, type: 'text', value: { kind: 'literal', value } })
const heading = (id: string, words: string) => ({ id, type: 'element', tag: 'h2', children: [text(`${id}-text`, { nl: words })] })
/** The words of a page's headings, in `locale`, in page order. */
const headings = (tree: NodeTree, locale = 'nl') => tree.nodes.map(node => ((node as { children: { value: { value: Record<string, string> } }[] }).children[0]!.value.value[locale]))

describe('the website\'s MCP tools (static)', () => {
  it('registers its tools through the mcp slot, safe for the AI, each with an action on its own collections', () => {
    expect(website.mcp?.tools).toBe(websiteTools)
    expect(websiteTools.map(tool => tool.spec.name)).toEqual([
      'website_list_pages',
      'website_get_page',
      'website_get_layout',
      'website_create_draft_page',
      'website_add_node',
      'website_update_node',
      'website_move_node',
      'website_remove_node_from_draft',
      'website_list_components',
      'website_get_styles',
      'website_set_element_style',
      'website_get_animations',
      'website_set_animations',
      'website_translate_texts'
    ])
    for (const tool of websiteTools) {
      expect(tool.exposure).toBe('safe-for-ai')
      // The pages' and navigation's collection actions, and since C8 the library's and the styles' (which hold the animations).
      expect(tool.spec.action).toMatch(/^(collections\.website-(pages|navigation)\.(read|create|update)|website\.components\.read|website\.styles\.(read|update))$/)
      // Only reading tools are read-only.
      expect(tool.spec.readOnly).toBe(String(tool.spec.action).endsWith('.read'))
    }
    // Only removing a node is destructive, so the AI client asks first.
    expect(websiteTools.filter(tool => tool.spec.destructive).map(tool => tool.spec.name)).toEqual(['website_remove_node_from_draft'])
  })
})

describe.skipIf(!TEST_DATABASE_URL)('the website\'s MCP tools', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const mcp = (): ServiceContext => site.ctx('ai', { via: 'mcp' })
  /** Calls a tool the way core's MCP server does: input parsed with the tool's schema first. */
  const call = (name: string, input: Record<string, unknown>, ctx = mcp()) => {
    const tool = websiteTools.find(candidate => candidate.spec.name === name)!.spec
    return tool.handler(ctx, tool.input.parse(input) as never) as Promise<never>
  }

  async function pageWithHeadings() {
    const page = await createPage(admin(), { title: 'About', slug: 'about', content: { version: 2, nodes: [heading('one', 'Een'), heading('two', 'Twee')] } as never })
    await publishEntry(admin(), PAGES, page.id, {})
    // The search index is filled by a queued job in an instance; the test fills it now.
    await indexSearch(admin(), PAGES)
    return getPage(admin(), page.id)
  }

  it('lists and gets pages with the draft version id and content', async () => {
    const page = await pageWithHeadings()
    const list = await call('website_list_pages', { search: 'abo' }) as { items: unknown[], total: number }
    expect(list.total).toBe(1)
    expect(list.items).toEqual([{ id: page.id, title: 'About', slug: 'about', status: 'published', hasUnpublishedChanges: false }])

    // The content is the stored node tree (decision 0014): elements and text.
    const got = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string, content: NodeTree }
    expect(got.draftVersionId).toBe(page.draft!.id)
    expect(got.content.version).toBe(2)
    expect(headings(got.content)).toEqual(['Een', 'Twee'])

    const layout = await call('website_get_layout', {}) as { navigation: unknown, footer: unknown }
    expect(layout).toHaveProperty('navigation.items')
    expect(layout).toHaveProperty('footer.columns')
  })

  it('adds, updates, moves and removes nodes as new draft versions, never publishing', async () => {
    const page = await pageWithHeadings()
    const added = await call('website_add_node', { pageId: page.id, node: heading('three', 'Drie'), position: { parentId: null, index: 1 } }) as { nodeId: string, draftVersionId: string }
    let draft = await getPage(admin(), page.id)
    expect(draft.draft!.id).toBe(added.draftVersionId)
    expect(draft.draft!.content.nodes.map(node => node.id)).toEqual(['one', 'three', 'two'])

    await call('website_update_node', { pageId: page.id, nodeId: 'two', changes: { tag: 'h3' } })
    await call('website_update_node', { pageId: page.id, nodeId: 'two-text', changes: { value: { kind: 'literal', value: { nl: 'Anders' } } } })
    await call('website_move_node', { pageId: page.id, nodeId: 'two', position: { parentId: null, index: 0 } })
    await call('website_remove_node_from_draft', { pageId: page.id, nodeId: 'one' })

    draft = await getPage(admin(), page.id)
    expect(headings(draft.draft!.content)).toEqual(['Anders', 'Drie'])
    expect((findNode(draft.draft!.content, 'two')!.node as TreeNode & { tag: string }).tag).toBe('h3')
    // The live page is untouched.
    expect(draft.status).toBe('published')
    expect(draft.hasUnpublishedChanges).toBe(true)
    const audit = await site.test.db.select().from(tables.auditLog).where(eq(tables.auditLog.via, 'mcp'))
    expect(audit).toHaveLength(5)
  })

  it('lists a page\'s untranslated texts and translates them, keeping the other languages (decision 0005)', async () => {
    const page = await createPage(admin(), { title: 'Photo', slug: 'photo', content: { version: 2, nodes: [
      heading('one', 'Een'),
      { id: 'pic', type: 'element', tag: 'img', attributes: { alt: { kind: 'literal', value: { nl: 'Een voorbeeld' } } } }
    ] } as never })
    const before = await call('website_get_page', { pageId: page.id, locale: 'en' }) as { untranslated: unknown[] }
    expect(before.untranslated).toEqual([{ nodeId: 'one-text' }, { nodeId: 'pic', attribute: 'alt' }])

    await call('website_translate_texts', { pageId: page.id, locale: 'en', texts: [{ nodeId: 'one-text', text: 'One' }, { nodeId: 'pic', attribute: 'alt', text: 'A sky' }] })
    const after = await call('website_get_page', { pageId: page.id, locale: 'en' }) as { content: NodeTree, untranslated: unknown[] }
    expect(after.untranslated).toEqual([])
    expect(headings({ ...after.content, nodes: after.content.nodes.slice(0, 1) }, 'en')).toEqual(['One'])
    expect(headings({ ...after.content, nodes: after.content.nodes.slice(0, 1) }, 'nl')).toEqual(['Een'])

    await expect(call('website_translate_texts', { pageId: page.id, locale: 'nl', texts: [{ nodeId: 'one-text', text: 'x' }] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_translate_texts', { pageId: page.id, locale: 'en', texts: [{ nodeId: 'nope', text: 'x' }] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_translate_texts', { pageId: page.id, locale: 'en', texts: [{ nodeId: 'one', text: 'x' }] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses an edit on a draft that changed since website_get_page, when given its version', async () => {
    const page = await pageWithHeadings()
    const read = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string }
    // A person saves in between.
    await saveDraft(admin(), page.id, { content: { version: 2, nodes: [heading('two', 'Twee')] }, baseVersionId: read.draftVersionId })
    await expect(call('website_update_node', { pageId: page.id, nodeId: 'two', changes: { tag: 'h3' }, baseVersionId: read.draftVersionId })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/call website_get_page again/) })
    const fresh = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string }
    await call('website_add_node', { pageId: page.id, node: heading('now', 'Nu'), position: { parentId: null, index: 0 }, baseVersionId: fresh.draftVersionId })
  })

  it('creates an unpublished page, from elements and text only', async () => {
    const created = await call('website_create_draft_page', { title: 'Contact', slug: 'contact' }) as { pageId: string, status: string, draftVersionId: string }
    expect(created.status).toBe('draft')
    expect((await getPage(admin(), created.pageId)).draft!.id).toBe(created.draftVersionId)

    // A node tree holding an embed, a script, a component or a binding: refused, nothing created.
    const embed = { version: 2, nodes: [{ id: 'x', type: 'embed', html: '<iframe src="https://evil.example"></iframe>' }] }
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil', content: embed })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil-script', content: { version: 2, nodes: [{ id: 'x', type: 'element', tag: 'script' }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil-block', content: { version: 2, nodes: [{ id: 'x', type: 'component', component: 'hero', props: {} }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const bound = { version: 2, nodes: [{ id: 'x', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['email'] } } }] }
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil-bound', content: bound })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('returns readable errors for impossible tree operations, saving nothing', async () => {
    const page = await createPage(admin(), { title: 'List', slug: 'list', content: { version: 2, nodes: [
      { id: 'list', type: 'element', tag: 'ul', children: [{ id: 'item', type: 'element', tag: 'li', children: [text('item-text', { nl: 'Een' })] }] }
    ] } as never })
    const { draft } = await getPage(admin(), page.id)

    await expect(call('website_move_node', { pageId: page.id, nodeId: 'list', position: { parentId: 'item', index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_move_node', { pageId: page.id, nodeId: 'item', position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_update_node', { pageId: page.id, nodeId: 'missing', changes: { tag: 'p' } })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/no node/) })
    await expect(call('website_add_node', { pageId: page.id, node: heading('item', 'Dubbel'), position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/already used/) })
    await expect(call('website_add_node', { pageId: page.id, node: { id: 'bad', type: 'element', tag: 'iframe' }, position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await getPage(admin(), page.id)).draft!.id).toBe(draft!.id)
  })

  it('never publishes, and reaches neither the layout\'s writes nor another role\'s actions', async () => {
    const page = await pageWithHeadings()
    // The ai role may read and draft pages; publishing stays a person's.
    await expect(publishEntry(mcp(), PAGES, page.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A role without the action (none) is refused by the service the tool calls.
    await expect(call('website_list_pages', {}, site.ctx(null, { via: 'mcp' }))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('builds with the component library: lists it, adds an instance, fills its slot and sets its properties (C8)', async () => {
    const card = { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [{ id: 'body', type: 'slot', name: 'body' }] }] }
    await createComponent(admin(), 'card', { label: 'Card', props: { title: { type: 'text', label: 'Title' } }, slots: { body: { label: 'Body' } }, variants: { dark: { label: 'Dark' } }, tree: card })
    expect(await call('website_list_components', {})).toEqual([{ name: 'card', label: 'Card', props: { title: { type: 'text', label: 'Title' } }, slots: ['body'], variants: ['dark'] }])
    const page = await pageWithHeadings()
    await call('website_add_node', { pageId: page.id, node: { id: 'c1', type: 'component', component: 'card', props: { title: { kind: 'literal', value: { nl: 'Kaart' } } } }, position: { parentId: null, index: 2 } })
    await call('website_add_node', { pageId: page.id, node: heading('inside', 'Binnen'), position: { parentId: 'c1', list: 'slot:body', index: 0 } })
    await call('website_update_node', { pageId: page.id, nodeId: 'c1', changes: { variant: 'dark' } })
    const instance = findNode((await getPage(admin(), page.id)).draft!.content, 'c1')!.node as TreeNode & { variant?: string, slots?: Record<string, TreeNode[]> }
    expect(instance.variant).toBe('dark')
    expect(instance.slots?.body?.map(node => node.id)).toEqual(['inside'])
  })

  it('styles an element and animates a page, which go live with the next publish (C8)', async () => {
    const page = await pageWithHeadings()
    const style = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style })).toMatchObject({ nodeId: 'one', style })
    expect(await call('website_get_styles', { pageId: page.id })).toMatchObject({ ownStyles: { one: style }, breakpoints: [{ id: 'tablet' }, { id: 'desktop' }] })
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: null })).toMatchObject({ style: null })

    const fade = { id: 'in', trigger: { on: 'load' }, targets: ['one'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } } }
    expect(await call('website_set_animations', { pageId: page.id, animations: [fade] })).toMatchObject({ animations: [{ id: 'in' }] })
    expect(await call('website_get_animations', { pageId: page.id })).toEqual([expect.objectContaining({ id: 'in' })])
    // One that starts by itself and runs too long is refused with the reason.
    const long = { ...fade, animation: { ...fade.animation, timing: { duration: { kind: 'time', value: 9000, unit: 'ms' } } } }
    await expect(call('website_set_animations', { pageId: page.id, animations: [long] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
