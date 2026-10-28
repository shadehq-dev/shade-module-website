import {
  conflict,
  Id,
  ListQuery,
  validation,
  type NodeTree,
  type PluginMcpTool,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { insertNode, moveNode, removeNode, TreeOperationError, updateNode, type NodePatch, type TreeNode } from '@shadestack/tree'
import * as z from 'zod'
import { CreatePageInput, PageStatus } from '../shared/pages'
import { getPublishedLayout } from './layout'
import { createPage, getPage, listPages, saveDraft, translatePageTexts, untranslatedTexts } from './pages'

/*
 * The website's MCP tools (decision 0013), registered through core's `mcp` manifest part: the AI reads pages and the layout,
 * drafts pages and changes their elements one node at a time. AI actors are `ai`-role users: reads plus drafts only.
 * Every write saves a draft (with the draft's version as base), so AI edits are versioned, attributable (`via: 'mcp'`),
 * reviewable and never live until a person publishes; publishing runs the accessibility check like any publish.
 *
 * Page content is a node tree of elements and text (decision 0014, editor plan C3). The tools change it with the
 * tree's operations, which check each node they are given and the nesting rules; the save runs the gate every save runs
 * (`validateTree` with the site's languages): no component, embed or binding, only the tags and attributes allowed.
 */

const NodeId = z.string().regex(/^[A-Za-z][\w-]{0,63}$/).describe('A node id from website_get_page')

const position = z.object({
  parentId: NodeId.nullable().describe('The element to put it in, or null for the top level of the page'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

const baseVersionId = Id.optional().describe('The draftVersionId from website_get_page: refused when the draft changed since')

/** What `website_update_node` may change: an element's tag, attributes and classes, or a text's value. */
const NodeChanges = z.object({
  tag: z.string().max(20).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  classes: z.array(z.string()).max(64).optional(),
  value: z.unknown().optional()
})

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

const TREE_FORMAT = 'Content is a node tree { version: 2, nodes }. An element is { id, type: "element", tag, attributes?: { <name>: { kind: "literal", value } }, classes?: [class ids], children?: [nodes] }; a text is { id, type: "text", value: { kind: "literal", value: { <language>: "text" } } }, with the site\'s default language always. Ids are letters, digits, dashes and underscores, starting with a letter, unique in the page. Tags and attributes are HTML\'s, from an allow-list (no script, style, iframe or on* attributes); a link\'s href is a path on the site or an http(s), mailto or tel address.'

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
    description: `Get a page with its current draft content. ${TREE_FORMAT} Call this before editing a page. With \`locale\` (one of the site's other languages), \`untranslated\` lists the texts that have nothing in that language yet ({ nodeId, attribute? }).`,
    action: 'collections.website-pages.read',
    readOnly: true,
    input: z.object({ pageId: Id, locale: z.string().max(10).optional() }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      const content = page.draft?.content ?? { version: 2, nodes: [] }
      return {
        id: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        seo: page.seo,
        hasUnpublishedChanges: page.hasUnpublishedChanges,
        // Pass this back as `baseVersionId` to the write tools: they refuse when the draft changed since.
        draftVersionId: page.draft?.id ?? null,
        content,
        ...(input.locale ? { locale: input.locale, untranslated: untranslatedTexts(content, input.locale) } : {})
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
    description: `Create a new unpublished page. A human must review and publish it. Slugs are lowercase words separated by dashes. ${TREE_FORMAT}`,
    action: 'collections.website-pages.create',
    readOnly: false,
    input: CreatePageInput.pick({ title: true, slug: true, content: true }),
    handler: async (ctx, input) => {
      const page = await createPage(ctx, input)
      return { pageId: page.id, slug: page.slug, status: page.status, draftVersionId: page.draft?.id ?? null }
    }
  }),
  tool({
    name: 'website_add_node',
    description: `Add an element or a text, with what it holds, to a page draft. ${TREE_FORMAT}`,
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, node: z.record(z.string(), z.unknown()), position, baseVersionId }),
    handler: async (ctx, input) => {
      const node = input.node as unknown as TreeNode
      const saved = await editDraft(ctx, input.pageId, 'AI added to the page', tree => insertNode(tree, node, input.position), input.baseVersionId)
      return { ...saved, nodeId: node.id }
    }
  }),
  tool({
    name: 'website_update_node',
    description: 'Change one node of a page draft: an element\'s tag, attributes or classes (each given replaces the old one), or a text\'s value. What it holds stays.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, nodeId: NodeId, changes: NodeChanges, baseVersionId }),
    handler: async (ctx, input) => {
      const patch = Object.fromEntries(Object.entries(input.changes).filter(([, value]) => value !== undefined)) as NodePatch
      const saved = await editDraft(ctx, input.pageId, 'AI changed the page', tree => updateNode(tree, input.nodeId, patch), input.baseVersionId)
      return { ...saved, nodeId: input.nodeId }
    }
  }),
  tool({
    name: 'website_move_node',
    description: 'Move a node (with what it holds) to another position in the same page draft.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, nodeId: NodeId, position, baseVersionId }),
    handler: async (ctx, input) => {
      const saved = await editDraft(ctx, input.pageId, 'AI moved part of the page', tree => moveNode(tree, input.nodeId, input.position), input.baseVersionId)
      return { ...saved, nodeId: input.nodeId }
    }
  }),
  tool({
    name: 'website_remove_node_from_draft',
    description: 'Remove a node (and what it holds) from a page draft. The published page is unaffected, and history keeps the old version.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({ pageId: Id, nodeId: NodeId, baseVersionId }),
    handler: async (ctx, input) => editDraft(ctx, input.pageId, 'AI removed part of the page', tree => removeNode(tree, input.nodeId), input.baseVersionId)
  }),
  tool({
    name: 'website_translate_texts',
    description: 'Translate texts of a page draft into another of the site\'s languages: each { nodeId, attribute?, text } gives a text node (no attribute) or a text attribute such as an image\'s alt its text in that language; other texts and languages keep theirs. Read the page with website_get_page and `locale` first.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.object({
      pageId: Id,
      locale: z.string().max(10),
      texts: z.array(z.object({ nodeId: NodeId, attribute: z.string().max(40).optional(), text: z.string().max(10_000) })).min(1).max(500),
      baseVersionId
    }),
    handler: async (ctx, input) => {
      const texts = input.texts.map(({ nodeId, attribute, text }) => ({ nodeId, text, ...(attribute !== undefined ? { attribute } : {}) }))
      const version = await translatePageTexts(ctx, input.pageId, { locale: input.locale, texts, note: `AI translated the page into ${input.locale}`, ...(input.baseVersionId ? { baseVersionId: input.baseVersionId } : {}) })
      return { pageId: input.pageId, locale: input.locale, draftVersionId: version.id }
    }
  })
]
