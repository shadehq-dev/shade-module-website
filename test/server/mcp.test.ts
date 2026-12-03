import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, indexSearch, publishEntry, tables } from '@shadestack/plugin-sdk/testing'
import { deleteEntry, getEntry, publishMany, saveEntry, SYSTEM_ACTOR_ID, trashedEntryIds, type ServiceContext } from '@shadestack/plugin-sdk/server'
import type { NodeTree } from '@shadestack/tree'
import { findNode, type TreeNode } from '@shadestack/tree'
import website from '../../plugin.ts'
import { FOOTER, NAVIGATION, PAGES, PARTS, THEME } from '../../shared/collections.ts'
import { DEFAULT_THEME, type ThemeTokens } from '../../shared/theme.ts'
import { readPublishedTheme } from '../../server/theme.ts'
import { createComponent } from '../../server/components.ts'
import { nodePath, websiteTools } from '../../server/mcp.ts'
import { createPage, getPage, saveDraft } from '../../server/pages.ts'
import { getStyles } from '../../server/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * The website's MCP tools (decision website:0001): the AI reads pages and the layout, drafts pages and changes their elements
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
      'website_set_structured_data',
      'website_get_layout',
      'website_list_parts',
      'website_get_part',
      'website_create_part',
      'website_create_draft_page',
      'website_add_node',
      'website_update_node',
      'website_move_node',
      'website_duplicate_node',
      'website_make_component',
      'website_duplicate_page',
      'website_remove_node_from_draft',
      'website_replace_nodes',
      'website_check_publish',
      'website_set_seo',
      'website_list_components',
      'website_list_starters',
      'website_get_site',
      'website_set_class',
      'website_set_variable',
      'website_set_breakpoint',
      'website_get_styles',
      'website_set_element_style',
      'website_get_animations',
      'website_set_animations',
      'website_delete_part',
      'website_translate_texts',
      'website_get_theme',
      'website_save_theme_draft'
    ])
    for (const tool of websiteTools) {
      expect(tool.exposure).toBe('safe-for-ai')
      // The pages', navigation's and theme's collection actions, and since C8 the library's and the styles' (which hold the animations).
      // A fixed action (core's rule for a tool safe for the AI); a header's or footer's read and save ask for the parts'
      // actions in the entry service ("lists, reads and edits a header as a page…"). Deleting one too (its collection
      // says aiDeletes, Dimitri, 27 November 2026); never publishing.
      expect(tool.spec.action).toMatch(/^(collections\.website-(pages|parts|navigation|theme)\.(read|create|update)|collections\.website-parts\.delete|website\.components\.(read|manage)|website\.styles\.(read|update))$/)
      // Only reading tools are read-only.
      expect(tool.spec.readOnly).toBe(String(tool.spec.action).endsWith('.read'))
    }
    // Only removing and replacing nodes are destructive, so the AI client asks first.
    expect(websiteTools.filter(tool => tool.spec.destructive).map(tool => tool.spec.name)).toEqual(['website_remove_node_from_draft', 'website_replace_nodes', 'website_delete_part'])
  })

  it('refuses a key a tool doesn\'t know instead of dropping it', () => {
    const create = websiteTools.find(tool => tool.spec.name === 'website_create_draft_page')!.spec
    expect(() => create.input.parse({ title: 'Over', slug: 'over', seo: { description: 'x' } })).toThrow(/seo/)
    const update = websiteTools.find(tool => tool.spec.name === 'website_update_node')!.spec
    expect(() => update.input.parse({ pageId: '00000000-0000-4000-8000-000000000000', nodeId: 'a', changes: { text: 'x' } })).toThrow(/text/)
  })

  it('names the node an issue is about, from its path into the page\'s data', () => {
    const tree = { version: 2, nodes: [{ id: 'hero', type: 'element', tag: 'section', children: [heading('title', 'Titel')] }, { id: 'c1', type: 'component', component: 'card', slots: { body: [heading('inside', 'Binnen')] } }] } as unknown as NodeTree
    expect(nodePath(tree, 'data.content.nodes.0.children.0.children.0.value.value.en')).toBe('node title-text: value.value.en')
    expect(nodePath(tree, 'data.content.nodes.0.tag')).toBe('node hero: tag')
    expect(nodePath(tree, 'data.content.nodes.1.slots.body.0')).toBe('node inside')
    // A path that isn't into the content, or past the tree, stays as it was.
    expect(nodePath(tree, 'data.title')).toBe('data.title')
    expect(nodePath(tree, 'data.content.nodes.7.tag')).toBe('data.content.nodes.7.tag')
  })
})

describe('the website\'s MCP tools', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  /** As core's MCP server makes it: the AI member with its MCP token, `via: 'mcp'`. */
  const mcp = (): ServiceContext => site.ctx('ai', { via: 'mcp', actor: { id: SYSTEM_ACTOR_ID, role: 'ai', name: 'ai', token: { kind: 'mcp', actions: [] } } })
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

    // The content is the stored node tree (decision 0015): elements and text.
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
    const audit = await site.test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.via, 'mcp'))
    expect(audit).toHaveLength(5)
  })

  it('lists a page\'s untranslated texts and translates them, keeping the other languages (decision 0008)', async () => {
    const target = await createPage(admin(), { title: 'Target', slug: 'target', content: { version: 2, nodes: [] } as never })
    const page = await createPage(admin(), { title: 'Photo', slug: 'photo', content: { version: 2, nodes: [
      heading('one', 'Een'),
      { id: 'pic', type: 'element', tag: 'img', attributes: { alt: { kind: 'literal', value: { nl: 'Een voorbeeld' } } } },
      // A link to a page follows the page in each language: no text to translate.
      { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: { id: target.id, kind: 'entry', collection: 'website-pages' } } } }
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

  it('replaces a node, or the whole content, with a subtree in one change', async () => {
    const page = await pageWithHeadings()
    const section = { id: 'two', type: 'element', tag: 'section', children: [heading('inner', 'Binnen'), heading('two-more', 'Meer')] }
    const replaced = await call('website_replace_nodes', { pageId: page.id, nodeId: 'two', nodes: [section, heading('after', 'Na')], baseVersionId: page.draft!.id }) as { draftVersionId: string, nodeIds: string[] }
    expect(replaced.nodeIds).toEqual(['two', 'after'])
    let draft = (await getPage(admin(), page.id)).draft!
    expect(draft.id).toBe(replaced.draftVersionId)
    expect(draft.content.nodes.map(node => node.id)).toEqual(['one', 'two', 'after'])
    expect(findNode(draft.content, 'inner')).toBeTruthy()

    // All of it or nothing: a second node with a taken id refuses the whole change.
    await expect(call('website_replace_nodes', { pageId: page.id, nodeId: 'after', nodes: [heading('fresh', 'Vers'), heading('one', 'Dubbel')] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_replace_nodes', { pageId: page.id, nodeId: 'missing', nodes: [] })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/no node/) })
    expect((await getPage(admin(), page.id)).draft!.id).toBe(replaced.draftVersionId)

    await call('website_replace_nodes', { pageId: page.id, nodes: [heading('only', 'Alleen')] })
    draft = (await getPage(admin(), page.id)).draft!
    expect(headings(draft.content)).toEqual(['Alleen'])
  })

  it('checks a change in a dry run as saving would, and saves nothing', async () => {
    const page = await pageWithHeadings()
    const dry = await call('website_add_node', { pageId: page.id, node: heading('three', 'Drie'), position: { parentId: null, index: 0 }, dryRun: true })
    expect(dry).toEqual({ pageId: page.id, draftVersionId: page.draft!.id, dryRun: true, nodeId: 'three' })
    // What only the save's own check finds (a component the library lacks) is refused the same way.
    await expect(call('website_replace_nodes', { pageId: page.id, nodeId: 'one', nodes: [{ id: 'card', type: 'component', component: 'nope' }], dryRun: true })).rejects.toMatchObject({ code: 'VALIDATION' })
    await call('website_remove_node_from_draft', { pageId: page.id, nodeId: 'one', dryRun: true })
    const after = await getPage(admin(), page.id)
    expect(after.draft!.id).toBe(page.draft!.id)
    expect(after.draft!.content.nodes.map(node => node.id)).toEqual(['one', 'two'])
    expect(await site.test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.via, 'mcp'))).toHaveLength(0)
  })

  it('says what publishing the draft would say, publishing nothing', async () => {
    const page = await pageWithHeadings()
    await call('website_add_node', { pageId: page.id, node: { id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/media/a.jpg' } } }, position: { parentId: null, index: 0 } })
    const check = await call('website_check_publish', { pageId: page.id }) as { draftVersionId: string, accessibility: { status: string, errors: { nodeId?: string }[], warnings: unknown[] } }
    expect(check.accessibility.status).toBe('done')
    expect(check.accessibility.errors).toEqual([expect.objectContaining({ nodeId: 'pic' })])
    // The search engine warnings come along, never refusing: this page has no description.
    expect((check as unknown as { seo: { rule: string }[] }).seo).toEqual([expect.objectContaining({ rule: 'seo-description' })])
    expect(check.draftVersionId).toBe((await getPage(admin(), page.id)).draft!.id)
    expect((await getPage(admin(), page.id)).hasUnpublishedChanges).toBe(true)
  })

  it('sets a page\'s SEO fields in its draft, per language for the texts', async () => {
    const page = await pageWithHeadings()
    const set = await call('website_set_seo', { pageId: page.id, seo: { title: 'Over ons', description: 'Wie we zijn.', noindex: true, canonical: 'https://example.org/about' }, baseVersionId: page.draft!.id }) as { draftVersionId: string, seo: Record<string, unknown> }
    expect(set.seo).toMatchObject({ title: 'Over ons', description: 'Wie we zijn.', noindex: true, canonical: 'https://example.org/about' })
    // Left out keeps, null clears.
    const cleared = await call('website_set_seo', { pageId: page.id, seo: { canonical: null } }) as { seo: Record<string, unknown> }
    expect(cleared.seo).toMatchObject({ title: 'Over ons', noindex: true, canonical: null })
    const english = await call('website_set_seo', { pageId: page.id, locale: 'en', seo: { title: 'About us' } }) as { seo: Record<string, unknown> }
    expect(english.seo).toMatchObject({ title: 'About us' })
    expect((await getPage(admin(), page.id)).seo).toMatchObject({ title: 'Over ons' })
    await expect(call('website_set_seo', { pageId: page.id, locale: 'en', seo: { noindex: false } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_set_seo', { pageId: page.id, locale: 'zz', seo: { title: 'Zzz' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_set_seo', { pageId: page.id, seo: { title: 'Oud' }, baseVersionId: page.draft!.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await getPage(admin(), page.id)).status).toBe('published')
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

  it('never publishes a page, and reaches no other role\'s actions', async () => {
    const page = await pageWithHeadings()
    // The ai role may read and draft pages; publishing stays a person's.
    await expect(publishEntry(mcp(), PAGES, page.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A role without the action (none) is refused by the service the tool calls.
    await expect(call('website_list_pages', {}, site.ctx(null, { via: 'mcp' }))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('builds with the component library: lists it, adds an instance, fills its slot and sets its properties (C8)', async () => {
    const card = { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [{ id: 'body', type: 'slot', name: 'body' }] }] }
    await createComponent(admin(), 'card', { label: 'Card', props: { title: { type: 'text', label: 'Title' } }, slots: { body: { label: 'Body' } }, variants: { dark: { label: 'Dark' } }, tree: card })
    const listed = await call('website_list_components', {}) as { name: string }[]
    // The library first, then SHADE's widgets (decision 0016), which the AI builds with in the same way.
    expect(listed[0]).toEqual({ name: 'card', label: 'Card', props: { title: { type: 'text', label: 'Title' } }, slots: ['body'], variants: ['dark'] })
    expect(listed.find(item => item.name === 'shade:tabs')).toEqual({
      name: 'shade:tabs',
      widget: true,
      about: expect.stringContaining('tablist'),
      props: { label: { type: 'text' } },
      slots: ['tabs'],
      parts: ['list', 'tab', 'panel']
    })
    expect(listed.filter(item => item.name.startsWith('shade:')).map(item => item.name)).toEqual(expect.arrayContaining(['shade:navigation', 'shade:menu', 'shade:menu-item', 'shade:tab', 'shade:mode-switch', 'shade:icon']))
    const page = await pageWithHeadings()
    await call('website_add_node', { pageId: page.id, node: { id: 'c1', type: 'component', component: 'card', props: { title: { kind: 'literal', value: { nl: 'Kaart' } } } }, position: { parentId: null, index: 2 } })
    await call('website_add_node', { pageId: page.id, node: heading('inside', 'Binnen'), position: { parentId: 'c1', list: 'slot:body', index: 0 } })
    await call('website_update_node', { pageId: page.id, nodeId: 'c1', changes: { variant: 'dark' } })
    const instance = findNode((await getPage(admin(), page.id)).draft!.content, 'c1')!.node as TreeNode & { variant?: string, slots?: Record<string, TreeNode[]> }
    expect(instance.variant).toBe('dark')
    // A widget's parts take the site's classes, as its instance's classes do.
    await call('website_add_node', { pageId: page.id, node: { id: 'tabs', type: 'component', component: 'shade:tabs', slots: { tabs: [] } }, position: { parentId: null, index: 0 } })
    await call('website_update_node', { pageId: page.id, nodeId: 'tabs', changes: { parts: { tab: ['note'] } } })
    expect(findNode((await getPage(admin(), page.id)).draft!.content, 'tabs')!.node).toMatchObject({ parts: { tab: ['note'] } })
    await expect(call('website_update_node', { pageId: page.id, nodeId: 'tabs', changes: { parts: { knob: ['note'] } } })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(instance.slots?.body?.map(node => node.id)).toEqual(['inside'])
  })

  it('gives the site\'s languages and what styles may set, so a first write needs no guessing', async () => {
    const site = await call('website_get_site', {}) as { languages: { default: string, others: string[] }, breakpoints: unknown[], properties: Record<string, string> }
    expect(site.languages).toEqual({ default: 'nl', others: ['en', 'de'] })
    expect(site.breakpoints).toMatchObject([{ id: 'tablet' }, { id: 'desktop' }])
    expect(site.properties['row-gap']).toMatch(/length .*%.*var of size/)
    expect(site.properties['grid-template-columns']).toMatch(/tracks/)
    expect(site.properties).not.toHaveProperty('gap')
    // The text outline, beside the text colour: pixels from 0 to 8 or a size variable, and a colour; both experimental.
    expect(site.properties['text-stroke-width']).toBe('length px min 0 max 8; var of size; experimental: may change')
    expect(site.properties['text-stroke-color']).toBe('keyword transparent|currentcolor; color; var of color; experimental: may change')
    expect(Object.keys(site.properties).slice(Object.keys(site.properties).indexOf('color'), Object.keys(site.properties).indexOf('color') + 3)).toEqual(['color', 'text-stroke-width', 'text-stroke-color'])
    // The mask: a gradient, never an image, and its size, place and repeat as a background's; all experimental.
    expect(site.properties['mask-image']).toBe('keyword none; gradient; experimental: may change')
    expect(site.properties['mask-size']).toBe(site.properties['background-size'] + '; experimental: may change')
    expect(site.properties['transition-property']).toBe('keyword none|all|opacity|color|background-color|border-color|box-shadow|translate|scale|rotate|outline-color; var of color, written as its name: transitions the variable itself; or a list of up to 16')
    expect(site.properties['mask-repeat']).toBe(site.properties['background-repeat'] + '; experimental: may change')
    // 3D: a turn about an axis, a depth as a move's third value, and the perspective with its parts; all experimental.
    expect(site.properties['rotate']).toBe('keyword none; angle; or a list of an axis keyword x|y|z then an angle (experimental: may change)')
    expect(site.properties['translate']).toMatch(/or a list of up to 3; its third item a depth: length px\|rem.* min -10000 max 10000 \(experimental: may change\)$/)
    expect(site.properties['perspective']).toMatch(/^keyword none; length px.* min 0 max 10000; var of size; experimental: may change$/)
    for (const name of ['perspective-origin', 'transform-style', 'backface-visibility']) expect(site.properties[name], name).toMatch(/experimental: may change$/)
    expect(site.properties['transform-style']).toBe('keyword flat|preserve-3d; experimental: may change')
  })

  it('refuses a style for a node the draft lacks, and names the node of a refused text', async () => {
    const page = await pageWithHeadings()
    const style = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    await expect(call('website_set_element_style', { pageId: page.id, nodeId: 'ghost', style })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'nodeId', message: expect.stringMatching(/no node "ghost"/) }] })
    // A refused declaration names the node and the property, not the sheet's path.
    // A text outline past 8px is refused, with the property named.
    const thick = { rules: [{ declarations: { 'color': { kind: 'keyword', value: 'transparent' }, 'text-stroke-width': { kind: 'length', value: 9, unit: 'px' } } }] }
    await expect(call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: thick })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'one.rules.0.declarations.text-stroke-width.value', message: 'A number from 0 to 8' })] })
    // A mask of an image is refused: a mask takes gradients only.
    const image = { rules: [{ declarations: { 'mask-image': { kind: 'image', path: '/images/mask.svg' } } }] }
    await expect(call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: image })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: expect.stringContaining('one.rules.0.declarations.mask-image') })] })
    const gap = { rules: [{ declarations: { gap: { kind: 'length', value: 1, unit: 'rem' } } }] }
    await expect(call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: gap })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'one.rules.0.declarations.gap' })] })
    // Text in a language the site lacks: the issue names the text node it is in.
    const french = { id: 'fr', type: 'element', tag: 'p', children: [text('fr-text', { nl: 'Hallo', fr: 'Bonjour' })] }
    await expect(call('website_add_node', { pageId: page.id, node: french, position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: expect.stringMatching(/^node fr-text: /) })] })
  })

  it('refuses a form that would send nothing, and names the starters an admin can add', async () => {
    const page = await pageWithHeadings()
    const form = { id: 'contact', type: 'element', tag: 'form', children: [{ id: 'send', type: 'element', tag: 'button', children: [text('send-text', { nl: 'Verstuur' })] }] }
    await expect(call('website_add_node', { pageId: page.id, node: form, position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'node contact', message: expect.stringMatching(/website_list_starters/) }] })
    await expect(call('website_create_draft_page', { title: 'Contact', slug: 'contact', content: { version: 2, nodes: [form] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const starters = await call('website_list_starters', {}) as { name: string, added?: boolean }[]
    expect(starters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'hero', added: false })]))
  })

  it('styles an element and animates a page, which go live when the page is published (C8)', async () => {
    const page = await pageWithHeadings()
    const style = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style })).toMatchObject({ nodeId: 'one', style })
    expect(await call('website_get_styles', { pageId: page.id })).toMatchObject({ pageId: page.id, ownStyles: { one: style } })
    // An outline as an assistant sets it: a transparent fill with a 2px outline in a hex colour.
    const outlined = { rules: [{ declarations: { 'color': { kind: 'keyword', value: 'transparent' }, 'text-stroke-width': { kind: 'length', value: 2, unit: 'px' }, 'text-stroke-color': { kind: 'color', hex: '#111111' } } }] }
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: outlined })).toMatchObject({ nodeId: 'one', style: outlined })
    // A mask that fades the element out downwards, set the same way.
    const masked = { rules: [{ declarations: { 'mask-image': { kind: 'gradient', angle: 180, stops: [{ color: { kind: 'color', hex: '#000000' } }, { color: { kind: 'color', hex: '#00000000' }, at: 100 }] }, 'mask-repeat': { kind: 'keyword', value: 'no-repeat' } } }] }
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: masked })).toMatchObject({ nodeId: 'one', style: masked })
    expect(await call('website_set_element_style', { pageId: page.id, nodeId: 'one', style: null })).toMatchObject({ style: null })

    const fade = { id: 'in', trigger: { on: 'load' }, targets: ['one'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } } }
    expect(await call('website_set_animations', { pageId: page.id, animations: [fade] })).toMatchObject({ animations: [{ id: 'in' }] })
    expect(await call('website_get_animations', { pageId: page.id })).toEqual([expect.objectContaining({ id: 'in' })])
    // One that starts by itself and runs too long is refused with the reason.
    const long = { ...fade, animation: { ...fade.animation, timing: { duration: { kind: 'time', value: 9000, unit: 'ms' } } } }
    await expect(call('website_set_animations', { pageId: page.id, animations: [long] })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  describe('the header, footer, menu and shared styles', () => {
    const header = async () => {
      const created = await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: { version: 2, nodes: [heading('one', 'Een')] } } })
      await publishEntry(admin(), PARTS, created.id, {})
      return created
    }

    it('lists, reads and edits a header as a page: nodes, own styles, animations, the publish check and translation, as drafts', async () => {
      const part = await header()
      expect(await call('website_list_parts', {})).toEqual([{ id: part.id, title: 'Top', kind: 'header', default: false, status: 'published', hasUnpublishedChanges: false }])
      const got = await call('website_get_part', { partId: part.id }) as { draftVersionId: string, content: NodeTree, kind: string }
      expect(got).toMatchObject({ id: part.id, kind: 'header' })
      expect(headings(got.content)).toEqual(['Een'])

      const added = await call('website_add_node', { partId: part.id, node: heading('two', 'Twee'), position: { parentId: null, index: 1 }, baseVersionId: got.draftVersionId }) as { partId: string, draftVersionId: string }
      expect(added).toMatchObject({ partId: part.id })
      await call('website_update_node', { partId: part.id, nodeId: 'two', changes: { tag: 'h3' } })
      await call('website_move_node', { partId: part.id, nodeId: 'two', position: { parentId: null, index: 0 } })
      const style = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
      expect(await call('website_set_element_style', { partId: part.id, nodeId: 'two', style })).toMatchObject({ partId: part.id, nodeId: 'two', style })
      expect(await call('website_get_styles', { partId: part.id })).toMatchObject({ partId: part.id, ownStyles: { two: style } })
      const fade = { id: 'in', trigger: { on: 'load' }, targets: ['two'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } } }
      expect(await call('website_set_animations', { partId: part.id, animations: [fade] })).toMatchObject({ partId: part.id, animations: [{ id: 'in' }] })
      expect(await call('website_get_animations', { partId: part.id })).toEqual([expect.objectContaining({ id: 'in' })])
      await call('website_translate_texts', { partId: part.id, locale: 'en', texts: [{ nodeId: 'two-text', text: 'Two' }] })
      expect(await call('website_check_publish', { partId: part.id })).toMatchObject({ partId: part.id, accessibility: { status: 'done', errors: [] } })
      await call('website_remove_node_from_draft', { partId: part.id, nodeId: 'one' })

      // All of it a draft: the live header is as it was, and only a person publishes it.
      const draft = await getEntry(admin(), PARTS, part.id)
      expect(draft.meta.hasUnpublishedChanges).toBe(true)
      expect((draft.data.content as NodeTree).nodes.map(node => node.id)).toEqual(['two'])
      await expect(publishEntry(mcp(), PARTS, part.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // It removes one only through website_delete_part, which refuses one in use ("deleting a header or footer").
    })

    it('makes a header or footer, unpublished and not the default, which a person publishes', async () => {
      const made = await call('website_create_part', { title: 'Slim', kind: 'footer', content: { version: 2, nodes: [heading('end', 'Einde')] } }) as { partId: string, draftVersionId: string, status: string, default: boolean }
      expect(made).toMatchObject({ status: 'draft', default: false })
      const got = await call('website_get_part', { partId: made.partId }) as { content: NodeTree, kind: string }
      expect(got.kind).toBe('footer')
      expect(headings(got.content)).toEqual(['Einde'])
      await call('website_add_node', { partId: made.partId, node: heading('more', 'Meer'), position: { parentId: null, index: 1 }, baseVersionId: made.draftVersionId })
      await expect(publishEntry(mcp(), PARTS, made.partId, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // Its content is checked as any save's: a form that would send nothing is refused, and nothing is made.
      await expect(call('website_create_part', { title: 'Odd', kind: 'header', content: { version: 2, nodes: [{ id: 'f', type: 'element', tag: 'form' }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
      // Refused by the collection's own save check too: a tag the tree doesn't allow, or a tree that isn't one.
      await expect(call('website_create_part', { title: 'Script', kind: 'header', content: { version: 2, nodes: [{ id: 's', type: 'element', tag: 'script', children: [] }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: expect.stringContaining('node s') })] })
      await expect(call('website_create_part', { title: 'Broken', kind: 'header', content: { version: 2, nodes: [{ id: 'x', type: 'nothing' }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
      // A tree of an older version is migrated first, so a stray form in it is refused as in a current one.
      const oldForm = { version: 1, nodes: [{ id: 'f', type: 'element', tag: 'form', children: [] }] }
      await expect(call('website_create_part', { title: 'Old', kind: 'header', content: oldForm })).rejects.toMatchObject({ code: 'VALIDATION', message: 'A form here would send nothing' })
      await expect(call('website_create_draft_page', { title: 'Old', slug: 'old', content: oldForm })).rejects.toMatchObject({ code: 'VALIDATION', message: 'A form here would send nothing' })
      await expect(call('website_create_draft_page', { title: 'Broken', slug: 'broken', content: { version: 2, nodes: [{ id: 'x', type: 'nothing' }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
      expect((await call('website_list_parts', {}) as { title: string }[]).map(part => part.title)).toEqual(['Slim'])
    })

    it('refuses an edit or a translation of a header whose draft changed since it was read', async () => {
      const part = await header()
      const { draftVersionId } = await call('website_get_part', { partId: part.id }) as { draftVersionId: string }
      await call('website_add_node', { partId: part.id, node: heading('two', 'Twee'), position: { parentId: null, index: 1 } })
      await expect(call('website_update_node', { partId: part.id, nodeId: 'two', changes: { tag: 'h3' }, baseVersionId: draftVersionId })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('website_get_part') })
      await expect(call('website_translate_texts', { partId: part.id, locale: 'en', texts: [{ nodeId: 'one-text', text: 'One' }], baseVersionId: draftVersionId })).rejects.toMatchObject({ code: 'CONFLICT' })
    })

    it('takes a page or a header, never both and never neither', async () => {
      const part = await header()
      const page = await pageWithHeadings()
      const node = { node: heading('x', 'X'), position: { parentId: null, index: 0 } }
      await expect(call('website_add_node', { pageId: page.id, partId: part.id, ...node })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_add_node', node)).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_element_style', { pageId: page.id, partId: part.id, nodeId: 'one', style: null })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_get_styles', {})).rejects.toMatchObject({ code: 'VALIDATION' })
    })

    it('lets the AI draft the navigation and the footer, which a person publishes', async () => {
      const menu = await saveEntry(mcp(), NAVIGATION, '1', { data: { items: [{ label: 'Docs', link: { kind: 'url', url: 'https://docs.example.com', newTab: false }, children: [] }] }, baseVersionId: null })
      expect(menu.meta.hasUnpublishedChanges).toBe(true)
      await expect(publishEntry(mcp(), NAVIGATION, menu.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const footer = await saveEntry(mcp(), FOOTER, '1', { data: { copyright: '© {year} Example' }, baseVersionId: null })
      await expect(publishEntry(mcp(), FOOTER, footer.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await publishEntry(admin(), NAVIGATION, menu.id, {})
      expect(await call('website_get_layout', {})).toMatchObject({ navigation: { items: [{ label: 'Docs' }] } })
    })

    it('adds, changes and removes the site\'s classes, variables and breakpoints, against the revision it read', async () => {
      const { revision } = await call('website_get_site', {}) as { revision: string | null }
      const note = { id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'ink' } } }] }
      // A variable first, in a collection of its own (made with the modes the value gives).
      // The revision is required: a change is always based on what was read.
      const setClass = websiteTools.find(tool => tool.spec.name === 'website_set_class')!.spec
      expect(() => setClass.input.parse({ class: note })).toThrow(/revision/)
      let read = (await call('website_set_variable', { collection: 'brand', variable: { name: 'ink', type: 'color', label: 'Ink', values: { light: { kind: 'color', hex: '#111111' }, dark: { kind: 'color', hex: '#eeeeee' } } }, revision }) as { revision: string }).revision
      read = (await call('website_set_class', { class: note, revision: read }) as { revision: string }).revision
      let site = await call('website_get_site', {}) as { classes: { id: string }[], variables: { name: string }[], revision: string }
      expect(site.classes.map(item => item.id)).toContain('note')
      expect(site.variables.map(item => item.name)).toContain('ink')
      // A change replaces the class's rules; a stale revision is a CONFLICT.
      await expect(call('website_set_class', { class: { ...note, rules: [] }, revision })).rejects.toMatchObject({ code: 'CONFLICT' })
      read = (await call('website_set_class', { class: { ...note, name: 'Small note' }, revision: site.revision }) as { revision: string }).revision
      expect((await getStyles(admin())).classes.find(item => item.id === 'note')).toMatchObject({ name: 'Small note' })
      // A variable's label is kept: sent, and when a change leaves it out.
      expect((await getStyles(admin())).variables.find(item => item.id === 'brand')!.variables[0]).toMatchObject({ name: 'ink', label: 'Ink' })
      read = (await call('website_set_variable', { collection: 'brand', variable: { name: 'ink', type: 'color', values: { light: { kind: 'color', hex: '#222222' } } }, revision: read }) as { revision: string }).revision
      expect((await getStyles(admin())).variables.find(item => item.id === 'brand')!.variables[0]).toMatchObject({ label: 'Ink', values: { light: { hex: '#222222' } } })
      // Refused as a save refuses: a variable a class uses can't go, a theme variable isn't the styles', a name that
      // isn't one, and a class whose id and the id given differ.
      await expect(call('website_set_variable', { collection: 'brand', name: 'ink', remove: true, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_variable', { collection: 'theme', variable: { name: 'x', type: 'color', values: { light: { kind: 'color', hex: '#000000' } } }, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_variable', { collection: 'brand', variable: { name: 'Not A Name', type: 'color', values: { light: { kind: 'color', hex: '#000000' } } }, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_class', { class: { id: 'not a class', name: 'X', rules: [] }, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_class', { id: 'other', class: note, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_variable', { collection: 'brand', name: 'other', variable: { name: 'ink', type: 'color', values: { light: { kind: 'color', hex: '#000000' } } }, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      read = (await call('website_set_class', { id: 'note', remove: true, revision: read }) as { revision: string }).revision
      read = (await call('website_set_variable', { collection: 'brand', name: 'ink', remove: true, revision: read }) as { revision: string }).revision

      // Breakpoints too (Dimitri, 27 November 2026: "full freedom on design"), validated as the Site styles screen's.
      read = (await call('website_set_breakpoint', { breakpoint: { id: 'wide', label: 'Wide', width: 1100 }, revision: read }) as { revision: string }).revision
      read = (await call('website_set_breakpoint', { breakpoint: { id: 'wide', width: 1200 }, revision: read }) as { revision: string }).revision
      expect((await getStyles(admin())).breakpoints.find(item => item.id === 'wide')).toEqual({ id: 'wide', label: 'Wide', width: 1200 })
      await expect(call('website_set_breakpoint', { breakpoint: { id: 'none', width: 1300 }, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(call('website_set_breakpoint', { id: 'wide', remove: true, revision })).rejects.toMatchObject({ code: 'CONFLICT' })
      await call('website_set_class', { class: { id: 'wide-only', name: 'Wide only', rules: [{ breakpoint: 'wide', declarations: { color: { kind: 'color', hex: '#000000' } } }] }, revision: read })
      read = (await call('website_get_site', {}) as { revision: string }).revision
      // One a style uses stays, as the screen refuses it.
      await expect(call('website_set_breakpoint', { id: 'wide', remove: true, revision: read })).rejects.toMatchObject({ code: 'VALIDATION' })
      read = (await call('website_set_class', { id: 'wide-only', remove: true, revision: read }) as { revision: string }).revision
      // Nor one a navigation folds at, in a page's draft.
      const nav = { id: 'menu', type: 'component', component: 'shade:navigation', props: { foldAt: { kind: 'literal', value: 'wide' } }, slots: { items: [] } }
      const folding = await createPage(admin(), { title: 'Folds', slug: 'folds', content: { version: 2, nodes: [nav] } as never })
      await expect(call('website_set_breakpoint', { id: 'wide', remove: true, revision: read })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ message: expect.stringContaining('where the navigation folds on Folds') })] })
      await saveDraft(admin(), folding.id, { content: { version: 2, nodes: [] }, baseVersionId: folding.draft!.id })
      await call('website_set_breakpoint', { id: 'wide', remove: true, revision: read })
      expect((await getStyles(admin())).breakpoints.map(item => item.id)).not.toContain('wide')
      site = await call('website_get_site', {}) as typeof site
      expect(site.classes.map(item => item.id)).not.toContain('note')
      expect(site.variables.map(item => item.name)).not.toContain('ink')
    })
  })

  describe('deleting a header or footer (Dimitri, 27 November 2026: "Let it delete")', () => {
    const part = async (title: string, kind: 'header' | 'footer', extra: Record<string, unknown> = {}) => {
      const made = await createEntry(admin(), PARTS, { data: { title, kind, content: { version: 2, nodes: [] }, ...extra } })
      await publishEntry(admin(), PARTS, made.id, {})
      return made
    }

    it('moves one nothing uses to the trash, where a person can restore it', async () => {
      const spare = await part('Spare', 'footer')
      expect(await call('website_delete_part', { partId: spare.id })).toEqual({ partId: spare.id, title: 'Spare', trashed: true })
      expect(await trashedEntryIds(site.ctx().db, PARTS, [spare.id])).toEqual(new Set([spare.id]))
      // Audited as the AI member's, over MCP.
      // (The test's AI member has no team row, so its name stands for it.)
      const audited = await site.test.owner.select({ action: tables.auditLog.action, actorName: tables.auditLog.actorName, via: tables.auditLog.via }).from(tables.auditLog).where(eq(tables.auditLog.targetId, spare.id))
      expect(audited).toContainEqual({ action: 'collections.website-parts.trash', actorName: mcp().actor!.name, via: 'mcp' })
    })

    it('refuses the default one, and one a page picks, saying why', async () => {
      const top = await part('Top', 'header', { default: true })
      await expect(call('website_delete_part', { partId: top.id })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('default header') })
      const picked = await part('Picked', 'footer')
      await createEntry(admin(), PAGES, { data: { title: 'Contact', slug: 'contact', content: { version: 2, nodes: [] }, layout: { footer: picked.id } } })
      await expect(call('website_delete_part', { partId: picked.id })).rejects.toMatchObject({ code: 'CONFLICT' })
      // Both are still there.
      expect((await getEntry(admin(), PARTS, top.id)).id).toBe(top.id)
      expect((await getEntry(admin(), PARTS, picked.id)).id).toBe(picked.id)
    })

    it('deletes through the AI\'s own tool, and still never publishes', async () => {
      const spare = await part('Spare', 'header')
      await expect(publishEntry(mcp(), PARTS, spare.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // Only over its MCP token, through this tool: an AI member's data token (the data API's delete) is refused, so the
      // default and in-use checks can't be gone around (decision 0010 point 4).
      const dataToken = site.ctx('ai', { via: 'api', actor: { id: SYSTEM_ACTOR_ID, role: 'ai', name: 'ai', token: { kind: 'data', actions: ['collections.website-parts.read', 'collections.website-parts.delete'] } } })
      await expect(deleteEntry(dataToken, PARTS, spare.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(await call('website_delete_part', { partId: spare.id })).toMatchObject({ trashed: true })
      // A page is still not the AI's to delete.
      const page = await pageWithHeadings()
      await expect(deleteEntry(mcp(), PAGES, page.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
  })

  describe('the theme', () => {
    type ThemeRead = { draftVersionId: string | null, draft: ThemeTokens, published: ThemeTokens, publishedVersionId: string | null, hasUnpublishedChanges: boolean, rules: string }
    const read = () => call('website_get_theme', {}) as Promise<ThemeRead>

    it('reads the draft and the published tokens with the version to base a change on', async () => {
      const before = await read()
      expect(before).toMatchObject({ draftVersionId: null, publishedVersionId: null, hasUnpublishedChanges: false, draft: DEFAULT_THEME, published: DEFAULT_THEME })
      expect(before.rules).toMatch(/hex/)

      await call('website_save_theme_draft', { changes: { radius: 12 } })
      const saved = await read()
      expect(saved).toMatchObject({ publishedVersionId: null, hasUnpublishedChanges: true, draft: { radius: 12 }, published: DEFAULT_THEME })
      expect(saved.draftVersionId).toEqual(expect.any(String))

      await publishEntry(admin(), THEME, '1', {})
      expect(await read()).toMatchObject({ hasUnpublishedChanges: false, draft: { radius: 12 }, published: { radius: 12 } })
    })

    it('merges a partial change onto the draft, a section or single tokens, and saves a draft only', async () => {
      await call('website_save_theme_draft', { changes: { colors: { primary: '#112233' }, radius: 6 }, note: 'Warmer' })
      const first = await read()
      expect(first.draft).toEqual({ ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#112233' }, radius: 6 })
      // Another change keeps what the first set; the published theme is untouched.
      const second = await call('website_save_theme_draft', { changes: { fonts: { body: '"Inter", sans-serif' } }, baseVersionId: first.draftVersionId }) as { draftVersionId: string }
      expect(second.draftVersionId).not.toBe(first.draftVersionId)
      expect((await read()).draft).toMatchObject({ colors: { primary: '#112233' }, radius: 6, fonts: { body: '"Inter", sans-serif', heading: DEFAULT_THEME.fonts.heading } })
      expect((await read()).published).toEqual(DEFAULT_THEME)
      // Dark colours start from the light ones, and none switches them off again.
      await call('website_save_theme_draft', { changes: { darkColors: { background: '#000000' } } })
      expect((await read()).draft.darkColors).toEqual({ ...(await read()).draft.colors, background: '#000000' })
      await call('website_save_theme_draft', { changes: { darkColors: null } })
      expect((await read()).draft.darkColors).toBeNull()
    })

    it('refuses a change to a draft that moved since it was read', async () => {
      await call('website_save_theme_draft', { changes: { radius: 6 } })
      const stale = (await read()).draftVersionId
      await call('website_save_theme_draft', { changes: { radius: 8 } })
      await expect(call('website_save_theme_draft', { changes: { radius: 10 }, baseVersionId: stale })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/call website_get_theme again/) })
      expect((await read()).draft.radius).toBe(8)
    })

    it('refuses a key it doesn\'t know and a merged theme that fails the schema, naming the tokens', async () => {
      // The tool's input is parsed first, as core's MCP server does, so these are refused before the handler runs.
      expect(() => call('website_save_theme_draft', { changes: { colours: { primary: '#112233' } } })).toThrow(/colours/)
      expect(() => call('website_save_theme_draft', { changes: { colors: { primary: 'red' } } })).toThrow(/primary/)
      // A web font names a file of the media library: an id that isn't one is refused by the save's own check.
      await expect(call('website_save_theme_draft', { changes: { webFonts: [{ family: 'Inter', mediaId: '00000000-0000-4000-8000-000000000000' }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: expect.stringMatching(/webFonts\.0\.mediaId/) })] })
      expect((await read()).draftVersionId).toBeNull()
    })

    it('checks a change as saving it would with dryRun, and saves nothing', async () => {
      expect(await call('website_save_theme_draft', { changes: { radius: 12 }, dryRun: true })).toMatchObject({ dryRun: true, draftVersionId: null })
      expect((await read()).draftVersionId).toBeNull()
      expect(() => call('website_save_theme_draft', { changes: { fonts: { body: 'x; } body { color: red' } }, dryRun: true })).toThrow(/body/)
      // What the schema alone can't see (the media library, the banner's contrast) the dry run's checks refuse, as a save does.
      await expect(call('website_save_theme_draft', { changes: { webFonts: [{ family: 'Inter', mediaId: '00000000-0000-4000-8000-000000000000' }] }, dryRun: true })).rejects.toMatchObject({ code: 'VALIDATION' })
    })

    it('is for those who may read and update it, and for no one else', async () => {
      const editor = site.ctx('editor', { via: 'mcp' })
      await expect(call('website_save_theme_draft', { changes: { radius: 6 } }, editor)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(await call('website_get_theme', {}, editor)).toMatchObject({ draft: DEFAULT_THEME })
      await expect(call('website_get_theme', {}, site.ctx(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it('never publishes for the AI, directly or in a batch, and a person publishes what the AI drafted', async () => {
      await call('website_save_theme_draft', { changes: { radius: 12 } })
      const ai = mcp()
      await expect(publishEntry(ai, THEME, '1', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(publishMany(ai, [{ key: 'theme', collection: THEME, id: '1', action: 'publish' }])).rejects.toMatchObject({ code: 'VALIDATION', key: 'entries.errors.nothingPublished' })
      expect(await readPublishedTheme(site.ctx().db)).toEqual(DEFAULT_THEME)

      // A person's publish, from the AI's draft: both ways.
      await publishMany(admin(), [{ key: 'theme', collection: THEME, id: '1', action: 'publish' }])
      expect((await readPublishedTheme(site.ctx().db)).radius).toBe(12)
      await call('website_save_theme_draft', { changes: { radius: 20 } })
      await publishEntry(admin(), THEME, '1', {})
      expect((await readPublishedTheme(site.ctx().db)).radius).toBe(20)
    })
  })
})
