import {
  conflict,
  Id,
  ListQuery,
  validation,
  type PluginMcpTool,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { insertNode, moveNode, removeNode, TreeOperationError, updateNode, type NodePatch, type NodeTree, type Position } from '@shadestack/tree'
import * as z from 'zod'
import { CreatePageInput, PageStatus } from '../shared/pages.ts'
import { listComponents } from './components.ts'
import { getTreeInteractions, saveTreeInteractions } from './interactions.ts'
import { getPublishedLayout } from './layout.ts'
import { createPage, getPage, listPages, saveDraft, translatePageTexts, untranslatedTexts } from './pages.ts'
import { getStyles, saveStyles } from './styles.ts'

/*
 * The website's MCP tools (decision 0013), registered through core's `mcp` manifest part: the AI reads pages and the layout,
 * drafts pages and changes their elements one node at a time. AI actors are `ai`-role users: reads plus drafts only.
 * Every write saves a draft (with the draft's version as base), so AI edits are versioned, attributable (`via: 'mcp'`),
 * reviewable and never live until a person publishes; publishing runs the accessibility check like any publish.
 *
 * Page content is a node tree of elements, text and component instances (decision 0014, editor plan C3, C5). The
 * tools change it with the tree's operations, which check each node they are given and the nesting rules; the save
 * runs the gate every save runs (`validateTree` with the site's languages and the component library), and the roles
 * (decision 0022: the AI is a designer by default). Since editor plan C8 (Dimitri, 29 October 2026) the AI also reads
 * the component library and changes an element's own styles and a page's animations, which are the site's design and
 * go live with the next publish; it never publishes.
 */

const NodeId = z.string().regex(/^[A-Za-z][\w-]{0,63}$/).describe('A node id from website_get_page')

const position = z.object({
  parentId: NodeId.nullable().describe('The element (or component instance) to put it in, or null for the top level of the page'),
  list: z.string().regex(/^(children|slot:[A-Za-z][\w-]{0,63})$/).optional().describe('In a component instance, which slot: slot:<name> (default children)'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

const baseVersionId = Id.optional().describe('The draftVersionId from website_get_page: refused when the draft changed since')

/**
 * What `website_update_node` may change: an element's tag, attributes and classes, a text's value, or a component
 * instance's properties and variant.
 */
const NodeChanges = z.object({
  tag: z.string().max(20).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  classes: z.array(z.string()).max(64).optional(),
  value: z.unknown().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  variant: z.string().max(64).nullable().optional()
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
function tool<I extends z.ZodObject>(spec: { name: string, description: string, action: string, readOnly: boolean, destructive?: boolean, input: I, handler: (ctx: ServiceContext, input: z.output<I>) => Promise<unknown> }): PluginMcpTool {
  // Kept: core parses the input with `spec.input` before it calls the handler, which TypeScript can't relate to the
  // SDK's one handler type for every tool.
  return { spec: spec as unknown as PluginMcpTool['spec'], exposure: 'safe-for-ai' }
}

const TREE_FORMAT = 'Content is a node tree { version: 2, nodes }. An element is { id, type: "element", tag, attributes?: { <name>: { kind: "literal", value } }, classes?: [class ids], children?: [nodes] }; a text is { id, type: "text", value: { kind: "literal", value: { <language>: "text" } } }, with the site\'s default language always. Ids are letters, digits, dashes and underscores, starting with a letter, unique in the page. Tags and attributes are HTML\'s, from an allow-list (no script, style, iframe or on* attributes); a link\'s href is a path on the site or an http(s), mailto or tel address. A component instance is { id, type: "component", component: <name from website_list_components>, props?: { <property>: { kind: "literal", value } }, variant?: <variant>, slots?: { <slot>: [nodes] } }; text properties take { <language>: "text" } as their value.'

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
      // insertNode parses the node (TreeOperationError for a wrong one), as for every caller.
      const saved = await editDraft(ctx, input.pageId, 'AI added to the page', tree => insertNode(tree, input.node, input.position as Position), input.baseVersionId)
      return { ...saved, nodeId: input.node.id }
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
      const saved = await editDraft(ctx, input.pageId, 'AI moved part of the page', tree => moveNode(tree, input.nodeId, input.position as Position), input.baseVersionId)
      return { ...saved, nodeId: input.nodeId }
    }
  }),
  tool({
    name: 'website_remove_node_from_draft',
    description: 'Remove a node (and what it holds) from a page draft. The published page is unaffected, and history keeps the old version.',
    action: 'collections.website-pages.update',
    readOnly: false,
    destructive: true,
    input: z.object({ pageId: Id, nodeId: NodeId, baseVersionId }),
    handler: async (ctx, input) => editDraft(ctx, input.pageId, 'AI removed part of the page', tree => removeNode(tree, input.nodeId), input.baseVersionId)
  }),
  tool({
    name: 'website_list_components',
    description: 'List the site\'s component library: each component\'s name (what an instance\'s `component` names), label, properties (type, required, choices), slots and variants. Add an instance with website_add_node; fill its slots with a position whose list is slot:<name>.',
    action: 'website.components.read',
    readOnly: true,
    input: z.object({}),
    handler: async (ctx) => (await listComponents(ctx)).map(component => ({
      name: component.name,
      label: component.label,
      props: Object.fromEntries(Object.entries(component.props).map(([name, property]) => [name, { type: property.type, label: property.label, ...(property.required ? { required: true } : {}), ...(property.choices ? { choices: property.choices } : {}) }])),
      slots: Object.keys(component.slots),
      variants: Object.keys(component.variants)
    }))
  }),
  tool({
    name: 'website_get_styles',
    description: 'Get the site\'s styles for styling a page: its classes (id and name, for an element\'s classes), breakpoints, colour and size variables (by name, for { kind: "var", name }), and the page\'s elements\' own styles by node id. Changing styles changes the site\'s look once a page is published.',
    action: 'website.styles.read',
    readOnly: true,
    input: z.object({ pageId: Id }),
    handler: async (ctx, input) => {
      const sheet = await getStyles(ctx)
      return {
        base: sheet.base,
        breakpoints: sheet.breakpoints,
        classes: sheet.classes.map(item => ({ id: item.id, name: item.name })),
        variables: sheet.variables.flatMap(collection => collection.variables.map(variable => ({ name: variable.name, type: variable.type }))),
        ownStyles: sheet.local?.[input.pageId] ?? {}
      }
    }
  }),
  tool({
    name: 'website_set_element_style',
    description: 'Set (or with null remove) one element\'s own styles on a page: { rules: [{ breakpoint?, state?, declarations: { <css property>: <typed value> } }] }, values typed as { kind: "length", value, unit }, { kind: "color", hex }, { kind: "keyword", value }, { kind: "var", name } and so on. The element must be in the page\'s saved draft. Refused with the reason when a value or property isn\'t allowed. Goes live with the next publish.',
    action: 'website.styles.update',
    readOnly: false,
    input: z.object({ pageId: Id, nodeId: NodeId, style: z.record(z.string(), z.unknown()).nullable() }),
    handler: async (ctx, input) => {
      const sheet = await getStyles(ctx)
      const page = { ...sheet.local?.[input.pageId] }
      if (input.style === null) delete page[input.nodeId]
      else page[input.nodeId] = input.style as never
      // The revision it read goes back, so a save by someone else meanwhile is a CONFLICT, which is the answer.
      const saved = await saveStyles(ctx, { ...sheet, local: { ...sheet.local, [input.pageId]: page } })
      return { pageId: input.pageId, nodeId: input.nodeId, style: saved.local?.[input.pageId]?.[input.nodeId] ?? null }
    }
  }),
  tool({
    name: 'website_get_animations',
    description: 'Get a page\'s animations (decision 0015): each { id, label?, trigger: { on: "load" | "inView" | "hover" | "click" | "scrollProgress" | "action", node? }, targets: [node ids], animation: { kind: "keyframes", keyframes: [{ opacity?, translateX?, translateY?, scale?, rotate?, blur?, color?, backgroundColor? }], timing: { duration, delay?, easing?, iterations? (1–10 or "infinite"), direction? } } or { kind: "timeline", steps }, scope?, reducedMotion? }.',
    action: 'website.styles.read',
    readOnly: true,
    input: z.object({ pageId: Id }),
    handler: async (ctx, input) => getTreeInteractions(ctx, input.pageId)
  }),
  tool({
    name: 'website_set_animations',
    description: 'Replace a page\'s animations with `animations` (as website_get_animations gives them), checked against the page\'s saved draft and the site\'s styles: what starts by itself runs at most 5 seconds unless it repeats forever ("infinite": on hover, or on load, inView or action only when the page has a shade:pause-motion widget), nothing flashes more than 3 times a second, clicks only on buttons and links. Refused with the reasons. Goes live with the next publish.',
    action: 'website.styles.update',
    readOnly: false,
    input: z.object({ pageId: Id, animations: z.array(z.unknown()).max(512) }),
    handler: async (ctx, input) => ({ pageId: input.pageId, animations: await saveTreeInteractions(ctx, input.pageId, { interactions: input.animations }) })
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
