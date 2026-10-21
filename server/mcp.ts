import {
  blockToNode,
  conflict,
  createBlockNode,
  getBlock,
  Id,
  insertBlockNode,
  isAvailable,
  ListQuery,
  moveBlockNode,
  removeBlockNode,
  TreeOperationError,
  updateBlockNode,
  validation,
  type NodeTree,
  type PluginMcpTool,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { BlockId, BlockType } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'
import { CreatePageInput, PageStatus } from '../shared/pages'
import { getPublishedLayout } from './layout'
import { createPage, getPage, getPageDraftIn, listPages, saveDraft, translatePageBlock } from './pages'

/*
 * The website's MCP tools (decision 0013), registered through core's `mcp` manifest part: the AI reads pages and the layout,
 * drafts pages and changes their blocks one at a time. AI actors are `ai`-role users: reads plus drafts only. Every
 * write saves a draft (with the draft's version as base), so AI edits are versioned, attributable (`via: 'mcp'`),
 * reviewable and never live until a person publishes; publishing runs the accessibility check like any publish.
 *
 * Page content is a node tree (decision 0014): `{ version, nodes }`, each block a component node naming its block
 * type, its props as `{ kind: 'literal', value }` and its child blocks in `slots.children`. The block tools take a
 * block's plain props and change the tree with the blocks field's operations; the save runs the gate every save runs
 * (`validateBlocksValue`): no embed, no binding, no node that isn't a block.
 */

const position = z.object({
  parentId: BlockId.nullable().describe('Container block id, or null for the top level of the page'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

const baseVersionId = Id.optional().describe('The draftVersionId from website_get_page: refused when the draft changed since')

/**
 * Loads the page's draft, applies `edit` and saves the result as a new draft version based on the draft it started
 * from (so a concurrent human edit gives CONFLICT instead of being overwritten). With `base` (the `draftVersionId` the
 * model read), a draft that changed since is refused too: the model would otherwise edit a tree it has not seen. An
 * impossible tree operation becomes a VALIDATION error with the operation's message, which the model can act on.
 */
async function editDraft(ctx: ServiceContext, pageId: string, note: string, edit: (tree: NodeTree) => NodeTree, base?: string): Promise<{ pageId: string, draftVersionId: string }> {
  const page = await getPage(ctx, pageId)
  if (base && base.toLowerCase() !== (page.draft?.id ?? null)) {
    throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
  }
  let content: NodeTree
  try {
    content = edit(page.draft?.content ?? { version: 2, nodes: [] })
  } catch (error) {
    if (error instanceof TreeOperationError) throw validation(error.message)
    throw error
  }
  const version = await saveDraft(ctx, page.id, { content, baseVersionId: page.draft?.id ?? null, note })
  return { pageId: page.id, draftVersionId: version.id }
}

/** A tool, safe for the AI: its action is granted to `ai` by the collection's `access.ai` (core checks it at load). */
function tool<I extends z.ZodObject>(spec: { name: string, description: string, action: string, readOnly: boolean, input: I, handler: (ctx: ServiceContext, input: z.output<I>) => Promise<unknown> }): PluginMcpTool {
  return { spec: spec as unknown as PluginMcpTool['spec'], exposure: 'safe-for-ai' }
}

export const websiteTools: PluginMcpTool[] = [
  tool({
    name: 'website_list_pages',
    description: 'List the website\'s pages with title, slug, status and whether they have unpublished changes. Use search to filter by title.',
    action: 'collections.website-pages.read',
    readOnly: true,
    input: ListQuery.pick({ search: true, page: true, perPage: true }).extend({ status: PageStatus.optional() }),
    handler: async (ctx, input) => {
      const result = await listPages(ctx, input)
      return { ...result, items: result.items.map(page => ({ id: page.id, title: page.title, slug: page.slug, status: page.status, hasUnpublishedChanges: page.hasUnpublishedChanges })) }
    }
  }),
  tool({
    name: 'website_get_page',
    description: 'Get a page with its current draft content: a node tree ({ version, nodes }) whose nodes are blocks, each { id, type: "component", component: <block type>, variant, props: { <name>: { kind: "literal", value } }, slots: { children: [child blocks] } }. Call this before editing a page. With `locale` (one of the site\'s other languages), the text is in that language and `untranslated` lists the paths that still show the default language\'s text.',
    action: 'collections.website-pages.read',
    readOnly: true,
    input: z.object({ pageId: Id, locale: z.string().max(10).optional() }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      if (input.locale) {
        const { content, missing } = await getPageDraftIn(ctx, page.id, input.locale)
        return { id: page.id, title: page.title, locale: input.locale, draftVersionId: page.draft?.id ?? null, content, untranslated: missing }
      }
      return {
        id: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        seo: page.seo,
        hasUnpublishedChanges: page.hasUnpublishedChanges,
        // Pass this back as `baseVersionId` to the write tools: they refuse when the draft changed since.
        draftVersionId: page.draft?.id ?? null,
        content: page.draft?.content ?? { version: 2, nodes: [] }
      }
    }
  }),
  tool({
    name: 'website_get_layout',
    description: 'Get the website\'s published navigation and footer, for context (read-only; the AI cannot edit the layout).',
    action: 'collections.website-navigation.read',
    readOnly: true,
    input: z.object({}),
    handler: async (ctx) => {
      const [navigation, footer] = await Promise.all([getPublishedLayout(ctx, 'navigation'), getPublishedLayout(ctx, 'footer')])
      return { navigation, footer }
    }
  }),
  tool({
    name: 'website_create_draft_page',
    description: 'Create a new unpublished page. A human must review and publish it. Slugs are lowercase words separated by dashes.',
    action: 'collections.website-pages.create',
    readOnly: false,
    input: CreatePageInput.pick({ title: true, slug: true, content: true }),
    handler: async (ctx, input) => {
      const page = await createPage(ctx, input)
      return { pageId: page.id, slug: page.slug, status: page.status, draftVersionId: page.draft?.id ?? null }
    }
  }),
  tool({
    name: 'website_add_block',
    description: 'Add a block to a page draft. Props not given use the block defaults; they are validated against the block type (see list_block_types).',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, type: BlockType, variant: z.string().max(60).optional(), props: z.record(z.string(), z.unknown()).default({}), position, baseVersionId }),
    handler: async (ctx, input) => {
      // Unknown types and blocks of plugins that are off: a readable error instead of createBlockNode's crash.
      const definition = getBlock(input.type)
      if (!definition || !isAvailable(input.type)) throw validation(`Unknown block type "${input.type}". Call list_block_types for the available types.`)
      const node = blockToNode(createBlockNode(input.type, { ...(input.variant !== undefined ? { variant: input.variant } : {}), props: input.props }))
      const saved = await editDraft(ctx, input.pageId, `AI added a ${definition.label} block`, tree => insertBlockNode(tree, node, input.position), input.baseVersionId)
      return { ...saved, blockId: node.id }
    }
  }),
  tool({
    name: 'website_update_block_props',
    description: 'Change props of a block in a page draft. Only the given props change (shallow merge).',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, blockId: BlockId, props: z.record(z.string(), z.unknown()), baseVersionId }),
    handler: async (ctx, input) => {
      const saved = await editDraft(ctx, input.pageId, 'AI changed a block', tree => updateBlockNode(tree, input.blockId, { props: input.props }), input.baseVersionId)
      return { ...saved, blockId: input.blockId }
    }
  }),
  tool({
    name: 'website_move_block',
    description: 'Move a block (with its children) to another position in the same page draft.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, blockId: BlockId, position, baseVersionId }),
    handler: async (ctx, input) => {
      const saved = await editDraft(ctx, input.pageId, 'AI moved a block', tree => moveBlockNode(tree, input.blockId, input.position), input.baseVersionId)
      return { ...saved, blockId: input.blockId }
    }
  }),
  tool({
    name: 'website_remove_block_from_draft',
    description: 'Remove a block (and its children) from a page draft. The published page is unaffected, and history keeps the old version.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, blockId: BlockId, baseVersionId }),
    handler: async (ctx, input) => editDraft(ctx, input.pageId, 'AI removed a block', tree => removeBlockNode(tree, input.blockId), input.baseVersionId)
  }),
  tool({
    name: 'website_translate_block',
    description: 'Translate the text of one block of a page draft into another of the site\'s languages. `props` holds the translated text props only (strings, and repeater items with their ids); other blocks and languages keep their translations. Read the page with website_get_page and `locale` first.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, locale: z.string().max(10), blockId: BlockId, props: z.record(z.string(), z.unknown()) }),
    handler: async (ctx, input) => {
      const version = await translatePageBlock(ctx, input.pageId, { locale: input.locale, blockId: input.blockId, props: input.props, note: `AI translated a block into ${input.locale}` })
      return { pageId: input.pageId, locale: input.locale, blockId: input.blockId, draftVersionId: version.id }
    }
  })
]
