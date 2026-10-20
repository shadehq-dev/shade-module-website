import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { publishEntry, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { blockView, type NodeTree, type ServiceContext } from '@shadestack/plugin-sdk/server'
import website from '../plugin'
import { PAGES } from '../shared/collections'
import { websiteTools } from './mcp'
import { createPage, getPage, saveDraft } from './pages'
import { websiteTest, type WebsiteTest } from './test-support'

/*
 * The website's MCP tools (decision 0059): the AI reads pages and the layout, drafts pages and changes their blocks one
 * at a time, never publishing. Moved from core's ai/server/mcp/tools.test.ts (the page tools, then core's).
 */

const hero = (id: string, headline: string) => ({
  id,
  type: 'hero',
  variant: 'centered',
  props: { eyebrow: '', headline, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null }
})

describe('the website\'s MCP tools (static)', () => {
  it('registers its tools through the mcp slot, safe for the AI, each with an action on its own collections', () => {
    expect(website.mcp?.tools).toBe(websiteTools)
    expect(websiteTools.map(tool => tool.spec.name)).toEqual([
      'website_list_pages',
      'website_get_page',
      'website_get_layout',
      'website_create_draft_page',
      'website_add_block',
      'website_update_block_props',
      'website_move_block',
      'website_remove_block_from_draft',
      'website_translate_block'
    ])
    for (const tool of websiteTools) {
      expect(tool.exposure).toBe('safe-for-ai')
      expect(tool.spec.action).toMatch(/^collections\.website-(pages|navigation)\.(read|create|update)$/)
      // Only reading tools are read-only.
      expect(tool.spec.readOnly).toBe(String(tool.spec.action).endsWith('.read'))
    }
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

  async function pageWithBlocks() {
    const page = await createPage(admin(), { title: 'About', slug: 'about', content: [hero('h1', 'One'), hero('h2', 'Two')] as never })
    await publishEntry(admin(), PAGES, page.id, {})
    return getPage(admin(), page.id)
  }

  it('lists and gets pages with the draft version id and content', async () => {
    const page = await pageWithBlocks()
    const list = await call('website_list_pages', { search: 'abo' }) as { items: unknown[], total: number }
    expect(list.total).toBe(1)
    expect(list.items).toEqual([{ id: page.id, title: 'About', slug: 'about', status: 'published', hasUnpublishedChanges: false }])

    // The content is the stored node tree (decision 0058): blocks as component nodes.
    const got = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string, content: { version: number, nodes: { id: string, type: string, component: string }[] } }
    expect(got.draftVersionId).toBe(page.draft!.id)
    expect(got.content.version).toBe(2)
    expect(got.content.nodes.map(node => [node.id, node.type, node.component])).toEqual([['h1', 'component', 'hero'], ['h2', 'component', 'hero']])

    const layout = await call('website_get_layout', {}) as { navigation: unknown, footer: unknown }
    expect(layout).toHaveProperty('navigation.items')
    expect(layout).toHaveProperty('footer.columns')
  })

  it('adds, updates, moves and removes blocks as new draft versions, never publishing', async () => {
    const page = await pageWithBlocks()
    const added = await call('website_add_block', { pageId: page.id, type: 'hero', props: { headline: 'New' }, position: { parentId: null, index: 1 } }) as { blockId: string, draftVersionId: string }
    let draft = await getPage(admin(), page.id)
    expect(draft.draft!.id).toBe(added.draftVersionId)
    expect(draft.draft!.content.nodes.map(node => node.id)).toEqual(['h1', added.blockId, 'h2'])

    await call('website_update_block_props', { pageId: page.id, blockId: 'h2', props: { headline: 'Changed' } })
    await call('website_move_block', { pageId: page.id, blockId: 'h2', position: { parentId: null, index: 0 } })
    await call('website_remove_block_from_draft', { pageId: page.id, blockId: 'h1' })

    draft = await getPage(admin(), page.id)
    expect(blockView(draft.draft!.content).map(block => [block.id, block.props.headline])).toEqual([['h2', 'Changed'], [added.blockId, 'New']])
    // The live page is untouched.
    expect(draft.status).toBe('published')
    expect(draft.hasUnpublishedChanges).toBe(true)
    const audit = await site.test.db.select().from(tables.auditLog).where(eq(tables.auditLog.via, 'mcp'))
    expect(audit).toHaveLength(4)
  })

  it('reads and translates a page in another language, block by block (decision 0015)', async () => {
    const page = await pageWithBlocks()
    const before = await call('website_get_page', { pageId: page.id, locale: 'en' }) as { content: NodeTree, untranslated: string[] }
    expect(blockView(before.content).map(block => block.props.headline)).toEqual(['One', 'Two'])
    expect(before.untranslated).toEqual(expect.arrayContaining(['content.0.props.headline', 'content.1.props.headline']))

    await call('website_translate_block', { pageId: page.id, locale: 'en', blockId: 'h1', props: { headline: 'First' } })
    await call('website_translate_block', { pageId: page.id, locale: 'en', blockId: 'h2', props: { headline: 'Second' } })
    const after = await call('website_get_page', { pageId: page.id, locale: 'en' }) as typeof before
    expect(blockView(after.content).map(block => block.props.headline)).toEqual(['First', 'Second'])
    expect(after.untranslated).not.toContain('content.0.props.headline')
    expect(blockView((await getPage(admin(), page.id)).draft!.content).map(block => block.props.headline)).toEqual(['One', 'Two'])

    await expect(call('website_translate_block', { pageId: page.id, locale: 'nl', blockId: 'h1', props: { headline: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_translate_block', { pageId: page.id, locale: 'en', blockId: 'nope', props: { headline: 'x' } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('refuses a block edit on a draft that changed since website_get_page, when given its version', async () => {
    const page = await pageWithBlocks()
    const read = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string }
    // A person saves in between.
    await saveDraft(admin(), page.id, { content: [], baseVersionId: read.draftVersionId })
    await expect(call('website_update_block_props', { pageId: page.id, blockId: 'h2', props: { headline: 'Late' }, baseVersionId: read.draftVersionId })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/call website_get_page again/) })
    const fresh = await call('website_get_page', { pageId: page.id }) as { draftVersionId: string }
    await call('website_add_block', { pageId: page.id, type: 'hero', props: { headline: 'Now' }, position: { parentId: null, index: 0 }, baseVersionId: fresh.draftVersionId })
  })

  it('creates an unpublished page, from blocks only', async () => {
    const created = await call('website_create_draft_page', { title: 'Contact', slug: 'contact' }) as { pageId: string, status: string, draftVersionId: string }
    expect(created.status).toBe('draft')
    expect((await getPage(admin(), created.pageId)).draft!.id).toBe(created.draftVersionId)

    // A node tree holding an embed, a script or a binding: refused, nothing created.
    const embed = { version: 2, nodes: [{ id: 'x', type: 'embed', html: '<iframe src="https://evil.example"></iframe>' }] }
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil', content: embed })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil-script', content: { version: 2, nodes: [{ id: 'x', type: 'element', tag: 'script' }] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const bound = { version: 2, nodes: [{ id: 'x', type: 'component', component: 'hero', props: { headline: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['email'] } } } }] }
    await expect(call('website_create_draft_page', { title: 'Evil', slug: 'evil-bound', content: bound })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('returns readable errors for impossible tree operations and invalid props, saving nothing', async () => {
    const page = await createPage(admin(), { title: 'Cols', slug: 'cols', content: [] })
    const added = await call('website_add_block', { pageId: page.id, type: 'columns', position: { parentId: null, index: 0 } }) as { blockId: string }
    const { draft } = await getPage(admin(), page.id)
    const firstColumn = blockView(draft!.content)[0]!.children![0]!.id

    await expect(call('website_remove_block_from_draft', { pageId: page.id, blockId: firstColumn })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/needs at least 2 blocks/) })
    await expect(call('website_move_block', { pageId: page.id, blockId: added.blockId, position: { parentId: firstColumn, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/cannot be moved into itself/) })
    await expect(call('website_update_block_props', { pageId: page.id, blockId: 'missing', props: {} })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/does not exist/) })
    await expect(call('website_add_block', { pageId: page.id, type: 'no-such-block', position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/Unknown block type/) })
    await expect(call('website_add_block', { pageId: page.id, type: 'hero', props: { headline: 42 }, position: { parentId: null, index: 0 } })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await getPage(admin(), page.id)).draft!.id).toBe(draft!.id)
  })

  it('never publishes, and reaches neither the layout\'s writes nor another role\'s actions', async () => {
    const page = await pageWithBlocks()
    // The ai role may read and draft pages; publishing stays a person's.
    await expect(publishEntry(mcp(), PAGES, page.id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // A role without the action (none) is refused by the service the tool calls.
    await expect(call('website_list_pages', {}, site.ctx(null, { via: 'mcp' }))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
