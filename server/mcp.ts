import {
  assertCan,
  can,
  conflict,
  Id,
  isShadeError,
  ListQuery,
  readSiteSettings,
  validation,
  defineMcpTool,
  inTransaction,
  type ModuleMcpTool,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import { PROPERTIES, type PropertySpec } from '@shadestack/styles'
import { findNode, idsIn, insertNode, migrateTree, moveNode, removeNode, TreeOperationError, updateNode, walkNodes, NodeTree as NodeTreeSchema, WIDGETS, type NodePatch, type NodeTree, type Position, type TreeNode, type WidgetName } from '@shadestack/tree'
import * as z from 'zod'
import { PARTS } from '../shared/collections.ts'
import { ComponentKey } from '../shared/components.ts'
import { componentSelection, withNewIds } from '../shared/copying.ts'
import { CreatePageInput, DuplicatePageInput, PageContentInput, PageSeoInput, PageStatus } from '../shared/pages.ts'
import { PageStructuredData } from '../shared/structured-data.ts'
import { listComponents, makeComponent } from './components.ts'
import { animationsForCopy, copyOwnStyles, duplicatePage, moveOwnStyles, ownStyledAmong } from './duplicate.ts'
import { listStarters } from './starters/index.ts'
import { getTreeInteractions, saveTreeInteractions } from './interactions.ts'
import { getPublishedLayout } from './layout.ts'
import { checkDraftAccessibility } from './accessibility.ts'
import { seoWarnings } from './seo.ts'
import { createPage, getPage, listPages, saveDraft, setSeo, setStructuredData, translatedTree, translatePageTexts, untranslatedTexts } from './pages.ts'
import { createPartDraft, deletePart, getPartDraft, listPartSummaries, savePartDraft } from './parts.ts'
import { getStyles, PART_TREE, saveStyles, THEME_COLLECTION } from './styles.ts'
import { getThemeState, saveThemeChanges, ThemeChanges } from './theme.ts'

/*
 * The website's MCP tools (decision website:0001), registered through core's `mcp` manifest part: the AI reads pages and the layout,
 * drafts pages and changes their elements one node at a time. AI actors are `ai`-role accounts: reads plus drafts only.
 * Every write saves a draft (with the draft's version as base), so AI edits are versioned, attributable (`via: 'mcp'`),
 * reviewable and never live until a person publishes; publishing runs the accessibility check like any publish.
 *
 * Page content is a node tree of elements, text and component instances (decision 0015, editor plan C3, C5). The
 * tools change it with the tree's operations, which check each node they are given and the nesting rules; the save
 * runs the gate every save runs (`validateTree` with the site's languages and the component library), and the roles
 * (decision website:0003: the AI is a designer by default). Since editor plan C8 (Dimitri, 29 October 2026) the AI also reads
 * the component library and changes an element's own styles and a page's animations, which are the site's design and
 * go live with the next publish; it never publishes.
 */

const NodeId = z.string().regex(/^[A-Za-z][\w-]{0,63}$/).describe('A node id from website_get_page')

const position = z.strictObject({
  parentId: NodeId.nullable().describe('The element (or component instance) to put it in, or null for the top level of the page'),
  list: z.string().regex(/^(children|slot:[A-Za-z][\w-]{0,63})$/).optional().describe('In a component instance, which slot: slot:<name> (default children)'),
  index: z.number().int().min(0).describe('Position among the siblings, 0 = first')
})

const baseVersionId = Id.optional().describe('The draftVersionId from website_get_page or website_get_part: refused when the draft changed since')

/**
 * What the tree tools change: a page, or a header or footer (website:0001's amendment of 27 November 2026), one of the
 * two. Their drafts are read and saved alike, through their collections' checks, and a person publishes either. A tool
 * declares the pages' action (core wants a fixed one for a tool safe for the AI); a header's or footer's read and save
 * ask for the parts' (`collections.website-parts.read`, `.update`) in the entry service, as every read and save does.
 */
const TreeTarget = {
  pageId: Id.optional().describe('The page, from website_list_pages'),
  partId: Id.optional().describe('A header or footer, from website_list_parts, in place of pageId')
}

interface Target {
  kind: 'page' | 'part'
  id: string
  /** Its tree id, which its own styles and animations are kept by: the page's id, or `part-<id>`. */
  treeId: string
}

/** The page or the header or footer a tool's input names (VALIDATION unless it names exactly one). */
function targetOf(input: { pageId?: string | undefined, partId?: string | undefined }): Target {
  if ((input.pageId === undefined) === (input.partId === undefined)) {
    throw validation('Invalid input', [{ path: 'pageId', message: 'Give one of pageId (a page) and partId (a header or footer)' }])
  }
  return input.pageId !== undefined
    ? { kind: 'page', id: input.pageId, treeId: input.pageId }
    : { kind: 'part', id: input.partId!, treeId: `${PART_TREE}${input.partId!}` }
}

/** A page as a target, for the tools that take pages only. */
const pageTarget = (pageId: string): Target => ({ kind: 'page', id: pageId, treeId: pageId })

/** How a result names its target: `{ pageId }` or `{ partId }`. */
const named = (target: Target): { pageId: string } | { partId: string } => (target.kind === 'page' ? { pageId: target.id } : { partId: target.id })
/** The tool that reads it, for a refusal that says what to do. */
const readTool = (target: Target) => (target.kind === 'page' ? 'website_get_page' : 'website_get_part')
/** What it is, in a note on its versions and in a refusal. */
const whatOf = (target: Target) => (target.kind === 'page' ? 'page' : 'header or footer')

/** The target's latest version (its draft) and its id as stored; NOT_FOUND when there is none. */
async function readDraft(ctx: ServiceContext, target: Target): Promise<{ target: Target, draftId: string | null, content: NodeTree }> {
  if (target.kind === 'page') {
    const page = await getPage(ctx, target.id)
    return { target: { ...target, id: page.id, treeId: page.id }, draftId: page.draft?.id ?? null, content: page.draft?.content ?? { version: 2, nodes: [] } }
  }
  const part = await getPartDraft(ctx, target.id)
  return { target: { ...target, id: part.id, treeId: `${PART_TREE}${part.id}` }, draftId: part.draft?.id ?? null, content: part.draft?.content ?? { version: 2, nodes: [] } }
}

/** Saves the target's new content as a new version of its draft, from `baseVersionId`. */
function saveTargetDraft(ctx: ServiceContext, target: Target, input: { content: unknown, baseVersionId: string | null, note: string }): Promise<{ id: string }> {
  return target.kind === 'page' ? saveDraft(ctx, target.id, input) : savePartDraft(ctx, target.id, input)
}

const dryRun = z.boolean().optional().describe('true: check the change as saving it would (every check, the same errors) and save nothing')

/**
 * What `website_update_node` may change: an element's tag, attributes and classes, a text's value, or a component
 * instance's properties and variant. Strict, as every tool's input: a key it doesn't know is refused, never dropped.
 */
const NodeChanges = z.strictObject({
  tag: z.string().max(20).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  classes: z.array(z.string()).max(64).optional(),
  parts: z.record(z.string(), z.array(z.string()).max(64)).optional(),
  value: z.unknown().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  variant: z.string().max(64).nullable().optional()
})

/**
 * What each of SHADE's widgets renders (decision 0016), for `website_list_components`: the AI builds with them as with
 * the library, and never writes their ARIA itself.
 */
const WIDGET_ABOUT: Readonly<Record<WidgetName, string>> = {
  'shade:disclosure': 'A details and summary that opens and closes, with the keyboard and without script. Slot content.',
  'shade:accordion': 'Disclosures in its items slot; exclusive: true keeps one open at a time.',
  'shade:dialog': 'A button (label) that opens a modal dialog with a title and a close button; focus stays inside and goes back to the button.',
  'shade:tabs': 'ARIA tabs: a tablist of tab buttons, each controlling its tabpanel (aria-selected, aria-controls, roving tabindex, arrow keys, Home, End); every panel shows without script. Its tabs slot takes shade:tab instances.',
  'shade:tab': 'One tab of shade:tabs: its label, and its panel in the content slot.',
  'shade:menu': 'A menu button (label, and icon: a Lucide name before it, such as globe) opening a menu of links (arrow keys, Escape); without script a plain list. Its items slot takes shade:menu-item instances, or an Each over a list of them (a language menu: an Each over page.languages, label language.name, link language.url, language language.code, current language.current).',
  'shade:menu-item': 'A link (label, link) in shade:menu; language (a language code) writes its hreflang and lang, current (on or off) marks the page shown with aria-current="page", which the styles\' current state matches.',
  'shade:skip-link': 'A link to the main content, shown when it has focus; first in the header.',
  'shade:icon': 'A Lucide icon by name; label names it for screen readers, else it is hidden from them.',
  'shade:navigation': 'The site\'s menu: a labelled nav (items slot), folded behind a Menu button below 48rem or below foldAt (a breakpoint id, or none).',
  'shade:year': 'This year, kept current by the visitor\'s browser: for a copyright.',
  'shade:mode-switch': 'A button switching the page between light and dark, showing the mode it is in.',
  'shade:pause-motion': 'A button pausing the page\'s animations, remembered; needed when an animation repeats forever.',
  'shade:code': 'A code sample (code, language), highlighted, scrolling sideways.',
  'shade:embed': 'An outside player or map (category, url, title, ratio) behind the visitor\'s consent.'
}

/** What `edit` makes of a tree, a tree operation's refusal given as VALIDATION. */
function withTreeErrors(edit: () => NodeTree): NodeTree {
  try {
    return edit()
  } catch (error) {
    if (error instanceof TreeOperationError) throw validation(error.message)
    throw error
  }
}

/**
 * `tree` with node `nodeId` (and what it holds) replaced by `nodes` in its place, or, without `nodeId`, `nodes` as its
 * whole content. The node goes first, so its ids and those inside it are free for the new nodes; each new node is
 * parsed as an insert parses it.
 */
export function replaceNodes(tree: NodeTree, nodeId: string | undefined, nodes: readonly unknown[]): NodeTree {
  const found = nodeId === undefined ? null : findNode(tree, nodeId)
  if (nodeId !== undefined && !found) throw new TreeOperationError('not-found', `The page's draft has no node "${nodeId}": call website_get_page for its nodes`)
  const at = found ? { parentId: found.parentId, list: found.list, index: found.index } : { parentId: null, index: 0 }
  const emptied = found ? removeNode(tree, nodeId!) : { ...tree, nodes: [] }
  return nodes.reduce<NodeTree>((next, node, offset) => insertNode(next, node, { ...at, index: at.index + offset } as Position), emptied)
}

/**
 * Loads the target's draft, applies `edit` and saves the result as a new draft version based on the draft it started
 * from (so a concurrent human edit gives CONFLICT instead of being overwritten). With `base` (the `draftVersionId` the
 * model read), a draft that changed since is refused too: the model would otherwise edit a tree it has not seen. An
 * impossible tree operation becomes a VALIDATION error with the operation's message, which the model can act on. A dry
 * run (`rehearse`) checks it all the same and saves nothing: the draft it names is the one it started from.
 */
async function editDraft(ctx: ServiceContext, given: Target, note: string, edit: (tree: NodeTree) => NodeTree, base?: string, dry = false): Promise<({ pageId: string } | { partId: string }) & { draftVersionId: string | null, dryRun?: true }> {
  const { target, draftId, content: current } = await readDraft(ctx, given)
  if (base && base.toLowerCase() !== draftId) {
    throw conflict(`The ${whatOf(target)} changed since you read it: call ${readTool(target)} again and redo the edit on the current draft`)
  }
  const content = withTreeErrors(() => edit(current))
  assertFormsCanSend(content)
  const save = (on: ServiceContext) => saveTargetDraft(on, target, { content, baseVersionId: draftId, note })
  if (dry) {
    await byNode(content, () => rehearse(ctx, save))
    return { ...named(target), draftVersionId: draftId, dryRun: true }
  }
  const version = await byNode(content, () => save(ctx))
  return { ...named(target), draftVersionId: version.id }
}

/** Thrown to roll a rehearsal back once its work has passed every check. */
class Rehearsal extends Error {}

/** Runs `work` in a transaction that is then rolled back: its checks and errors are a save's, and nothing of it stays. */
async function rehearse(ctx: ServiceContext, work: (ctx: ServiceContext) => Promise<unknown>): Promise<void> {
  try {
    await inTransaction(ctx, async (tx) => {
      await work(tx)
      throw new Rehearsal('Rolled back: a dry run')
    })
  } catch (error) {
    if (!(error instanceof Rehearsal)) throw error
  }
}

/**
 * Refuses (VALIDATION) a form outside a client island: the allow-list gives a form no `action`, so only an island's
 * `submitForm` or `callRoute` sends one, and a form anywhere else does nothing on the site. A form the AI places comes
 * from the library (an instance of a form component, whose tree is the component's own), so this names that way.
 */
export function assertFormsCanSend(tree: NodeTree): void {
  // Brought to the current version first, as the save reads it, so an older tree is checked as a current one; a tree that
  // doesn't migrate or parse is the save check's to refuse, with its issues: only a parsed tree is walked here.
  const migrated = migrateTree(tree)
  if (!migrated.ok) return
  const parsed = NodeTreeSchema.safeParse(migrated.tree)
  if (!parsed.success) return
  const stray: string[] = []
  walkNodes(parsed.data, (node) => {
    if (node.type === 'island') return false
    if (node.type === 'element' && node.tag === 'form') stray.push(node.id)
  })
  if (stray.length) {
    throw validation('A form here would send nothing', stray.map(id => ({ path: `node ${id}`, message: 'A form outside a client island sends nothing. Use a form component from website_list_components; when there is none, website_list_starters names the Form starter an admin adds to the library' })))
  }
}

/**
 * Runs `save` and names, in a VALIDATION error about `tree` (paths such as `data.content.nodes.0.children.2.value`), the
 * node each issue is about (`node hero-title: value`), which is what the AI sent and can act on.
 */
async function byNode<T>(tree: NodeTree, save: () => Promise<T>): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (!isShadeError(error) || error.code !== 'VALIDATION' || !error.issues) throw error
    throw validation(error.message, error.issues.map(issue => ({ ...issue, path: nodePath(tree, issue.path) })))
  }
}

/** `path` into a page's data (`data.content.nodes.0.children.2.value.value.en`) as the node it ends in and the rest. */
export function nodePath(tree: NodeTree, path: string): string {
  const parts = path.split('.')
  if (parts[0] !== 'data' || parts[1] !== 'content' || parts[2] !== 'nodes') return path
  let list: unknown = tree.nodes
  let node: { id?: unknown } | undefined
  let at = 3
  while (Array.isArray(list) && /^\d+$/.test(parts[at] ?? '')) {
    node = list[Number(parts[at])] as { id?: unknown } | undefined
    at++
    if (!node) break
    const name = parts[at]
    // A child list (`children`, `empty`, `fallback`) or a slot (`slots.<name>`) of this node.
    if (name === 'slots') {
      list = (node as { slots?: Record<string, unknown> }).slots?.[parts[at + 1] ?? '']
      at += 2
    } else if (name !== undefined && Array.isArray((node as Record<string, unknown>)[name])) {
      list = (node as Record<string, unknown>)[name]
      at++
    } else break
  }
  if (typeof node?.id !== 'string') return path
  const rest = parts.slice(at).join('.')
  return rest ? `node ${node.id}: ${rest}` : `node ${node.id}`
}

/** The target's latest draft version, after a change of its own styles or animations made one. */
async function draftVersionOf(ctx: ServiceContext, target: Target): Promise<string | null> {
  return (await readDraft(ctx, target)).draftId
}

/** Runs `save`, with the paths of its VALIDATION issues that start with `prefix` starting with `replacement` instead. */
async function withPaths<T>(prefix: string, replacement: string, save: () => Promise<T>): Promise<T> {
  try {
    return await save()
  } catch (error) {
    if (!isShadeError(error) || error.code !== 'VALIDATION' || !error.issues) throw error
    throw validation(error.message, error.issues.map(issue => ({ ...issue, path: issue.path.startsWith(prefix) ? `${replacement}${issue.path.slice(prefix.length)}` : issue.path })))
  }
}

/** What a style property takes, in a line (`website_get_site`): its keywords, units, ranges and value kinds, and whether it is experimental. */
export function takes(spec: PropertySpec): string {
  const parts: string[] = []
  if (spec.keywords?.length) parts.push(`keyword ${spec.keywords.join('|')}`)
  if (spec.length) parts.push(`length ${spec.length.units.join('|')}${spec.length.min !== undefined ? ` min ${spec.length.min}` : ''}${spec.length.max !== undefined ? ` max ${spec.length.max}` : ''}`)
  if (spec.number) parts.push(`number${spec.number.integer ? ' (whole)' : ''}${spec.number.min !== undefined ? ` min ${spec.number.min}` : ''}${spec.number.max !== undefined ? ` max ${spec.number.max}` : ''}`)
  const kinds = ['fluid', 'calc', 'color', 'angle', 'time', 'font', 'shadow', 'textShadow', 'image', 'gradient', 'tracks', 'placement', 'areas', 'area', 'filter', 'clip', 'ratio', 'string'] as const
  for (const kind of kinds) if (spec[kind]) parts.push(kind)
  if (spec.vars?.length) parts.push(spec.names ? `var of ${spec.vars.join('|')}, written as its name: transitions the variable itself` : `var of ${spec.vars.join('|')}`)
  if (spec.axis) parts.push(`or a list of an axis keyword ${spec.axis.join('|')} then an angle (experimental: may change)`)
  else if (spec.list) parts.push(`or a list of up to ${spec.list.max}`)
  if (spec.depth) parts.push(`its third item a depth: length ${spec.depth.units.join('|')} min ${spec.depth.min} max ${spec.depth.max} (experimental: may change)`)
  if (spec.experimental) parts.push('experimental: may change')
  return parts.join('; ')
}

/** The styles as stored, CONFLICT when `revision` (from website_get_site) is given and they were saved since. */
async function currentSheet(ctx: ServiceContext, revision: string | null | undefined) {
  const sheet = await getStyles(ctx)
  if (revision !== undefined && revision !== sheet.revision) throw conflict('The site\'s styles changed since you read them: call website_get_site again and redo the change')
  return sheet
}

const VALUE_KINDS = 'Values are typed, never CSS text: { kind: "keyword", value }, { kind: "length", value, unit }, { kind: "number", value }, { kind: "color", hex: "#rrggbb" }, { kind: "var", name }, { kind: "fluid", min: <length>, max: <length> }, { kind: "calc", left: <length>, operator: "+" | "-", right: <length> }, { kind: "angle", value, unit: "deg" }, { kind: "time", value, unit: "ms" | "s" }, { kind: "font", families: [names] }, { kind: "tracks", repeat?: <count> | "auto-fill" | "auto-fit", tracks: [<length> | { kind: "minmax", min, max }] }, { kind: "placement", start?, end?, span? }, { kind: "ratio", width, height }, { kind: "gradient", angle, stops: [{ color, at? }] }, { kind: "radial-gradient", shape?, size?, position?: { x, y } (percent) | "pointer", rest?: { x, y }, stops } (a "pointer" centre follows the mouse over the node an animation { on: "pointer" } names, or inside it, and stays at rest, default the middle, on touch and under reduced motion), { kind: "state-number", state, min, max, rest, unit? } (inside a client island, follows its number state with a range, kept between min and max, rest before the island runs; no unit for a number such as opacity, a length unit or "deg"), { kind: "list", items: [values] }. Only longhands: row-gap and column-gap, not gap; margin-top, not margin.'

const TREE_FORMAT = 'Content (a page\'s, or a header\'s or footer\'s with partId in place of pageId) is a node tree { version: 2, nodes }. An element is { id, type: "element", tag, attributes?: { <name>: { kind: "literal", value } }, classes?: [class ids], children?: [nodes] }; a text is { id, type: "text", value: { kind: "literal", value: { <language>: "text" } } }, always with the site\'s default language (website_get_site names the languages). Ids are letters, digits, dashes and underscores, starting with a letter, unique in the page. Tags and attributes are HTML\'s, from an allow-list (no script, style, iframe or on* attributes); a link\'s href is a path on the site or an http(s), mailto or tel address. A component instance is { id, type: "component", component: <name from website_list_components>, props?: { <property>: { kind: "literal", value } }, variant?: <variant>, classes?: [class ids], parts?: { <part>: [class ids] }, slots?: { <slot>: [nodes] } }; text properties take { <language>: "text" } as their value. An instance\'s classes go on its component\'s top elements, or on a SHADE widget\'s (shade:…) outermost element. shade:navigation\'s foldAt is the id of a breakpoint from website_get_site, below which it folds behind its Menu button (at and below it on a desktop-first site), or "none" to never fold; without it, it folds below 48rem.'

export const websiteTools: ModuleMcpTool[] = [
  defineMcpTool({
    name: 'website_list_pages',
    description: 'List the website\'s pages with title, slug, status and whether they have unpublished changes. Use search to filter by title.',
    action: 'collections.website-pages.read',
    readOnly: true,
    input: ListQuery.pick({ search: true, page: true, perPage: true }).extend({ status: PageStatus.optional() }).strict(),
    handler: async (ctx, input) => {
      const result = await listPages(ctx, input)
      return { ...result, items: result.items.map(page => ({ id: page.id, title: page.title, slug: page.slug, status: page.status, hasUnpublishedChanges: page.hasUnpublishedChanges })) }
    }
  }),
  defineMcpTool({
    name: 'website_get_page',
    description: `Get a page with its current draft content. ${TREE_FORMAT} Call this before editing a page. With \`locale\` (one of the site's other languages), \`untranslated\` lists the texts that have nothing in that language yet ({ nodeId, attribute? }).`,
    action: 'collections.website-pages.read',
    readOnly: true,
    input: z.strictObject({ pageId: Id, locale: z.string().max(10).optional() }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      const content = page.draft?.content ?? { version: 2, nodes: [] }
      return {
        id: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        seo: page.seo,
        structuredData: page.structuredData,
        hasUnpublishedChanges: page.hasUnpublishedChanges,
        // Pass this back as `baseVersionId` to the write tools: they refuse when the draft changed since.
        draftVersionId: page.draft?.id ?? null,
        content,
        ...(input.locale ? { locale: input.locale, untranslated: untranslatedTexts(content, input.locale) } : {})
      }
    }
  }),
  defineMcpTool({
    name: 'website_set_structured_data',
    description: 'Set the structured data (schema.org JSON-LD) of a page: typed presets built from fields of the page itself, never free JSON. Replaces all presets, so pass every one the page should have; a preset left out is off. article: the page is an article (its title, description, image and dates are used; author names a person, else the site name). breadcrumb: true for the trail of pages above it. faq: up to 20 questions with answers, which must also be visible on the page. application: a piece of software, with its category and optionally operating system and price (amount 0 is free). Saves to the draft; a person publishes.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ pageId: Id, structuredData: PageStructuredData, baseVersionId }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      if (input.baseVersionId && input.baseVersionId.toLowerCase() !== (page.draft?.id ?? null)) {
        throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
      }
      const saved = await setStructuredData(ctx, page.id, { structuredData: input.structuredData, baseVersionId: page.draft?.id ?? null })
      return { pageId: page.id, draftVersionId: saved.id }
    }
  }),
  defineMcpTool({
    name: 'website_get_layout',
    description: 'Get the website\'s published navigation (the menu\'s items, the call to action) and footer (columns, social links, closing words). To change them, the collections website-navigation and website-footer take drafts through the entry tools (get_entry, update_draft_entry), which a person publishes. The header and footer themselves (their elements) are parts: website_list_parts.',
    action: 'collections.website-navigation.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async (ctx) => {
      const [navigation, footer] = await Promise.all([getPublishedLayout(ctx, 'navigation'), getPublishedLayout(ctx, 'footer')])
      return { navigation, footer }
    }
  }),
  defineMcpTool({
    name: 'website_list_parts',
    description: 'List the site\'s headers and footers (each a node tree, as a page\'s content): id, title, kind (header or footer), whether it is the default (shown on every page that picks no other), status and unpublished changes. Change one with the node tools given its partId in place of pageId; a person publishes it.',
    action: 'collections.website-parts.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async ctx => listPartSummaries(ctx)
  }),
  defineMcpTool({
    name: 'website_get_part',
    description: `Get a header or footer with its current draft content. ${TREE_FORMAT} Call this before editing it. With \`locale\` (one of the site's other languages), \`untranslated\` lists the texts that have nothing in that language yet ({ nodeId, attribute? }).`,
    action: 'collections.website-parts.read',
    readOnly: true,
    input: z.strictObject({ partId: Id, locale: z.string().max(10).optional() }),
    handler: async (ctx, input) => {
      const part = await getPartDraft(ctx, input.partId)
      const content = part.draft?.content ?? { version: 2, nodes: [] }
      const { draft, ...summary } = part
      return {
        ...summary,
        // Pass this back as `baseVersionId` to the write tools: they refuse when the draft changed since.
        draftVersionId: draft?.id ?? null,
        content,
        ...(input.locale ? { locale: input.locale, untranslated: untranslatedTexts(content, input.locale) } : {})
      }
    }
  }),
  defineMcpTool({
    name: 'website_create_part',
    description: `Make a header or footer: a title, its kind (header or footer) and optionally its content. ${TREE_FORMAT} It is made unpublished and not the default: a person publishes it, and makes it the default or picks it on a page. Then change it with the node tools given its partId.`,
    action: 'collections.website-parts.create',
    readOnly: false,
    input: z.strictObject({ title: z.string().trim().min(1).max(120), kind: z.enum(['header', 'footer']), content: PageContentInput.optional() }),
    handler: async (ctx, input) => {
      const content = (input.content ?? { version: 2, nodes: [] }) as NodeTree
      if (input.content) assertFormsCanSend(content)
      const part = await byNode(content, () => createPartDraft(ctx, { title: input.title, kind: input.kind, content }))
      return { partId: part.id, title: part.title, kind: part.kind, default: part.default, status: part.status, draftVersionId: part.draft?.id ?? null }
    }
  }),
  defineMcpTool({
    name: 'website_create_draft_page',
    description: `Create a new unpublished page. A human must review and publish it. Slugs are lowercase words separated by dashes. ${TREE_FORMAT}`,
    action: 'collections.website-pages.create',
    readOnly: false,
    input: CreatePageInput.pick({ title: true, slug: true, content: true }).strict(),
    handler: async (ctx, input) => {
      const content = (input.content ?? { version: 2, nodes: [] }) as NodeTree
      if (input.content) assertFormsCanSend(content)
      const page = await byNode(content, () => createPage(ctx, input))
      return { pageId: page.id, slug: page.slug, status: page.status, draftVersionId: page.draft?.id ?? null }
    }
  }),
  defineMcpTool({
    name: 'website_add_node',
    description: `Add an element or a text, with what it holds, to a page's or a header's or footer's draft. ${TREE_FORMAT} With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).`,
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ ...TreeTarget, node: z.record(z.string(), z.unknown()), position, baseVersionId, dryRun }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      // insertNode parses the node (TreeOperationError for a wrong one), as for every caller.
      const saved = await editDraft(ctx, target, `AI added to the ${whatOf(target)}`, tree => insertNode(tree, input.node, input.position as Position), input.baseVersionId, input.dryRun)
      return { ...saved, nodeId: input.node.id }
    }
  }),
  defineMcpTool({
    name: 'website_update_node',
    description: 'Change one node of a page\'s or a header\'s or footer\'s draft: an element\'s tag, attributes or classes (each given replaces the old one), a text\'s value (the whole value, every language: { kind: "literal", value: { <language>: "text" } }), or a component instance\'s props, variant, classes or parts (a widget\'s inner elements: { <part>: [class ids] }, from website_list_components). What it holds stays. With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ ...TreeTarget, nodeId: NodeId, changes: NodeChanges, baseVersionId, dryRun }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      const patch = Object.fromEntries(Object.entries(input.changes).filter(([, value]) => value !== undefined)) as NodePatch
      const saved = await editDraft(ctx, target, `AI changed the ${whatOf(target)}`, tree => updateNode(tree, input.nodeId, patch), input.baseVersionId, input.dryRun)
      return { ...saved, nodeId: input.nodeId }
    }
  }),
  defineMcpTool({
    name: 'website_move_node',
    description: 'Move a node (with what it holds) to another position in the same draft (a page\'s, or a header\'s or footer\'s). With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ ...TreeTarget, nodeId: NodeId, position, baseVersionId, dryRun }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      const saved = await editDraft(ctx, target, `AI moved part of the ${whatOf(target)}`, tree => moveNode(tree, input.nodeId, input.position as Position), input.baseVersionId, input.dryRun)
      return { ...saved, nodeId: input.nodeId }
    }
  }),
  defineMcpTool({
    name: 'website_duplicate_node',
    description: 'Copy a node (with what it holds and its own styles) in a page draft. Without toPageId and position the copy goes right after the original; with them it goes into the draft of that page at that position. Every copied node gets a new id (the result names the copy). The animations it starts or plays go with it (when you may change animations) under new ids: those whose nodes are all inside the copy, and those of an island when the copy plays them.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ pageId: Id, nodeId: NodeId, toPageId: Id.optional(), position: position.optional(), baseVersionId }),
    handler: async (ctx, input) => {
      const source = await getPage(ctx, input.pageId)
      if (input.baseVersionId && input.baseVersionId.toLowerCase() !== (source.draft?.id ?? null)) {
        throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
      }
      const found = source.draft ? findNode(source.draft.content, input.nodeId) : undefined
      if (!found) throw validation('Invalid input', [{ path: 'nodeId', message: `The page's draft has no node "${input.nodeId}": call website_get_page for its nodes` }])
      const target = input.toPageId ?? input.pageId
      if (target !== input.pageId && !input.position) throw validation('Invalid input', [{ path: 'position', message: 'Needed to copy into another page' }])
      const ids = new Map<string, string>()
      const copy = withNewIds(found.node, ids) as TreeNode
      const where = (input.position ?? { parentId: found.parentId, list: found.list, index: found.index + 1 }) as Position
      const animations = await animationsForCopy(ctx, input.pageId, target, [copy], ids)
      const saved = await inTransaction(ctx, async (tx) => {
        if (!animations) return editDraft(tx, pageTarget(target), 'AI copied part of a page', tree => insertNode(tree, copy, where), target === input.pageId ? source.draft?.id : undefined)
        // The animations first, checked against the tree with the copy: the copy's islands may play one of them.
        const current = (await getPage(tx, target)).draft
        if (target === input.pageId && (current?.id ?? null) !== (source.draft?.id ?? null)) {
          throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
        }
        const edited = withTreeErrors(() => insertNode(current?.content ?? { version: 2, nodes: [] }, copy, where))
        await saveTreeInteractions(tx, target, { interactions: animations, tree: edited })
        return editDraft(tx, pageTarget(target), 'AI copied part of a page', () => edited)
      })
      await copyOwnStyles(ctx, input.pageId, target, ids)
      return { ...saved, nodeId: copy.id }
    }
  }),
  defineMcpTool({
    name: 'website_make_component',
    description: 'Save nodes of a page draft, next to each other in one list, as a new library component (their ids, own styles and animations kept: an animation that names nodes both inside and outside the selection cannot be kept and is dropped, the result names it) and put an instance of it in their place. The name is lowercase words with dashes (price-card). Refused when the name is taken; the component is then in the library for every page.',
    action: 'website.components.manage',
    readOnly: false,
    input: z.strictObject({ pageId: Id, nodeIds: z.array(NodeId).min(1).max(100), name: ComponentKey, label: z.string().trim().min(1).max(80), baseVersionId }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      if (input.baseVersionId && input.baseVersionId.toLowerCase() !== (page.draft?.id ?? null)) {
        throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
      }
      if (!page.draft) throw validation('Invalid input', [{ path: 'pageId', message: 'The page has no draft yet' }])
      // Own styles go with the nodes: refused before anything is made when the caller may not move them.
      const chosen = componentSelection(page.draft.content, input.nodeIds)
      if (chosen && (await ownStyledAmong(ctx, input.pageId, idsIn(chosen.nodes))).length) assertCan(ctx.actor, 'website.styles.update')
      // The animations of the nodes go to the component with them (those that name moved and unmoved nodes are dropped).
      const animations = can(ctx.actor, 'website.styles.read') ? await getTreeInteractions(ctx, input.pageId) : []
      const made = await makeComponent(ctx, input.name, { label: input.label, tree: page.draft.content, nodeIds: input.nodeIds, interactions: animations })
      // The styles move first, while the nodes are still in the page's draft: saving the draft drops the styles of nodes it lacks.
      await moveOwnStyles(ctx, input.pageId, input.name, new Set(made.moved))
      const saved = await inTransaction(ctx, async (tx) => {
        // The page's animations first, checked against the tree without the moved nodes.
        if (made.remaining.length !== animations.length) await saveTreeInteractions(tx, input.pageId, { interactions: made.remaining, tree: made.tree })
        return editDraft(tx, pageTarget(input.pageId), 'AI made a component', () => made.tree, (await getPage(tx, input.pageId)).draft?.id)
      })
      return { ...saved, component: input.name, instanceId: made.instanceId, movedAnimations: made.animations.map(item => item.id), droppedAnimations: made.dropped }
    }
  }),
  defineMcpTool({
    name: 'website_duplicate_page',
    description: 'Copy a page as a new unpublished page: its content, SEO, structured data, header and footer, own styles and animations (when you may change them), and the title, slug and SEO of every language. Without title and slug the copy is called "<title> (copy)" and its slug gets -copy on the last part; a language with its own slug gets the same, so the pair stays a pair (translations: { <language>: { title?, slug? } } sets one). A template for item pages cannot be copied. A human must review and publish it.',
    action: 'collections.website-pages.create',
    readOnly: false,
    input: DuplicatePageInput.extend({ pageId: Id }),
    handler: async (ctx, input) => {
      const { pageId, ...rest } = input
      const page = await duplicatePage(ctx, pageId, rest)
      return { pageId: page.id, slug: page.slug, title: page.title, status: page.status, draftVersionId: page.draft?.id ?? null }
    }
  }),
  defineMcpTool({
    name: 'website_remove_node_from_draft',
    description: 'Remove a node (and what it holds) from a page\'s or a header\'s or footer\'s draft. What is published is unaffected, and history keeps the old version. With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).',
    action: 'collections.website-pages.update',
    readOnly: false,
    destructive: true,
    input: z.strictObject({ ...TreeTarget, nodeId: NodeId, baseVersionId, dryRun }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      return editDraft(ctx, target, `AI removed part of the ${whatOf(target)}`, tree => removeNode(tree, input.nodeId), input.baseVersionId, input.dryRun)
    }
  }),
  defineMcpTool({
    name: 'website_replace_nodes',
    description: `Build or replace a whole part of a page's or a header's or footer's draft in one call: with nodeId, that node (and what it holds) is replaced by \`nodes\` in its place; without it, \`nodes\` become its whole content. Ids of what is replaced may be used again (an element keeping its id keeps its own styles and animations). Checked as one change: all of it is saved, or nothing. Use dryRun first to see what saving would say. ${TREE_FORMAT} With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).`,
    action: 'collections.website-pages.update',
    readOnly: false,
    destructive: true,
    input: z.strictObject({ ...TreeTarget, nodeId: NodeId.optional(), nodes: z.array(z.record(z.string(), z.unknown())).max(200), baseVersionId, dryRun }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      const note = input.nodeId ? `AI rebuilt part of the ${whatOf(target)}` : `AI rebuilt the ${whatOf(target)}`
      const saved = await editDraft(ctx, target, note, tree => replaceNodes(tree, input.nodeId, input.nodes), input.baseVersionId, input.dryRun)
      return { ...saved, nodeIds: input.nodes.map(node => node.id) }
    }
  }),
  defineMcpTool({
    name: 'website_check_publish',
    description: 'What publishing a page\'s current draft would say, without publishing (only a person publishes): the accessibility check\'s errors (publishing is refused while there are any) and warnings, each with the node it is about when it has one, or the structure problems that keep the check from running; and for a page the search engine warnings (seo), which never refuse a publish: no meta description, a title another page has, noindex on, a canonical address other than its own. A header or footer (partId) is checked around an empty page. Saved changes only: save first. With partId, the parts\' read is checked (the tool declares the pages\' action, as core wants one fixed action).',
    action: 'collections.website-pages.read',
    readOnly: true,
    input: z.strictObject(TreeTarget),
    handler: async (ctx, input) => {
      const { target, draftId, content } = await readDraft(ctx, targetOf(input))
      if (target.kind === 'part') {
        const accessibility = await checkDraftAccessibility(ctx, target.id, content, PARTS)
        // A page's shape: a part has no search engine warnings of its own.
        return { partId: target.id, draftVersionId: draftId, accessibility, seo: [] }
      }
      const accessibility = await checkDraftAccessibility(ctx, target.id, content)
      const seo = (await seoWarnings(ctx, target.id)).map(({ rule, message }) => ({ rule, message }))
      return { pageId: target.id, draftVersionId: draftId, accessibility, seo }
    }
  }),
  defineMcpTool({
    name: 'website_set_seo',
    description: 'Set a page\'s SEO fields in its draft: title (for search results, at most 120 characters), description (at most 320), noindex (true hides it from search engines) and canonical (the address of the page this one copies, else leave it out). A field left out keeps its value; null clears it. With locale (one of the site\'s other languages), the title and description in that language only. A person publishes.',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({ pageId: Id, locale: z.string().max(10).optional(), seo: PageSeoInput, baseVersionId }),
    handler: async (ctx, input) => {
      const page = await getPage(ctx, input.pageId)
      if (input.baseVersionId && input.baseVersionId.toLowerCase() !== (page.draft?.id ?? null)) {
        throw conflict('The page changed since you read it: call website_get_page again and redo the edit on the current draft')
      }
      const saved = await setSeo(ctx, page.id, { seo: input.seo, ...(input.locale ? { locale: input.locale } : {}), baseVersionId: page.draft?.id ?? null })
      return { pageId: page.id, draftVersionId: saved.id, seo: saved.seo }
    }
  }),
  defineMcpTool({
    name: 'website_list_components',
    description: 'List the site\'s component library: each component\'s name (what an instance\'s `component` names), label, properties (type, required, choices), slots and variants; then SHADE\'s widgets (widget: true): what each renders (about), its properties, slots and parts, the inner elements an instance\'s parts give classes ({ parts: { tab: [class ids] } }). Use a widget for what it renders (tabs, a menu, a dialog) rather than building it from elements. Add an instance with website_add_node; fill its slots with a position whose list is slot:<name>.',
    action: 'website.components.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async (ctx) => {
      const library = (await listComponents(ctx)).map(component => ({
        name: component.name,
        label: component.label,
        props: Object.fromEntries(Object.entries(component.props).map(([name, property]) => [name, { type: property.type, label: property.label, ...(property.required ? { required: true } : {}), ...(property.choices ? { choices: property.choices } : {}) }])),
        slots: Object.keys(component.slots),
        variants: Object.keys(component.variants)
      }))
      const widgets = (Object.keys(WIDGETS) as WidgetName[]).map((name) => {
        const widget = WIDGETS[name]
        return {
          name,
          widget: true,
          about: WIDGET_ABOUT[name],
          props: Object.fromEntries(Object.entries(widget.props).map(([prop, property]) => [prop, { type: property.type, ...(property.required ? { required: true } : {}), ...(property.choices ? { choices: [...property.choices] } : {}) }])),
          slots: Object.keys(widget.slots),
          ...(widget.parts?.length ? { parts: [...widget.parts] } : {})
        }
      })
      return [...library, ...widgets]
    }
  }),
  defineMcpTool({
    name: 'website_list_starters',
    description: 'List the starters an admin can add to the component library (read-only: adding one is an admin\'s), with whether the library has each already. A page\'s form comes from one: another plugin\'s Form starter, added once per form. When a component you need is missing, name its starter to the person.',
    action: 'website.components.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async (ctx) => (await listStarters(ctx, 'en')).map(starter => ({
      name: starter.name,
      label: starter.label,
      ...(starter.added !== undefined ? { added: starter.added } : {}),
      ...(starter.pick ? { addedOncePer: starter.pick.label } : {}),
      ...(starter.source ? { addedOncePerDataSource: true } : {})
    }))
  }),
  defineMcpTool({
    name: 'website_get_site',
    description: `Get what writing a page needs to know of the site: its languages (texts always have the default one), and its styles: the starting point (mobile-first or desktop-first), breakpoints, classes (id and name, for an element's classes), variables (by name, for { kind: "var", name }) and the CSS properties an element's own styles may set, each with the values it takes. ${VALUE_KINDS} Call this once before building.`,
    action: 'website.styles.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async (ctx) => {
      const [{ languages }, sheet] = await Promise.all([readSiteSettings(ctx.db), getStyles(ctx)])
      return {
        languages: { default: languages.default, others: languages.others.map(other => other.code) },
        base: sheet.base,
        breakpoints: sheet.breakpoints,
        // Pass this to website_set_class, website_set_variable and website_set_breakpoint: they refuse when the styles changed since.
        revision: sheet.revision,
        classes: sheet.classes.map(item => ({ id: item.id, name: item.name })),
        variables: sheet.variables.flatMap(collection => collection.variables.map(variable => ({ name: variable.name, type: variable.type }))),
        properties: Object.fromEntries(Object.entries(PROPERTIES).map(([name, spec]) => [name, takes(spec)]))
      }
    }
  }),
  defineMcpTool({
    name: 'website_set_class',
    description: `Add or change one of the site's classes, or remove it: { class: { id, name, rules: [...], container? } } replaces the class with that id (or adds it), its rules as an element's own styles take them (website_set_element_style); { id, remove: true } removes it. A class's id is letters, digits, - and _. Every element and widget part with the class follows on every page, once a page is published (the styles go live with a publish). Checked as a save of the styles: refused with the reasons. Pass the revision from website_get_site to be refused when the styles changed since. ${VALUE_KINDS}`,
    action: 'website.styles.update',
    readOnly: false,
    input: z.strictObject({
      class: z.record(z.string(), z.unknown()).optional(),
      id: z.string().max(64).optional(),
      remove: z.literal(true).optional(),
      revision: z.string().nullable().describe('The revision from website_get_site (null while the styles were never saved)')
    }),
    handler: async (ctx, input) => {
      const sheet = await currentSheet(ctx, input.revision)
      if (input.class !== undefined && input.id !== undefined && input.class.id !== input.id) {
        throw validation('Invalid input', [{ path: 'id', message: 'The class\'s id and the id given differ: give one' }])
      }
      const id = typeof input.class?.id === 'string' ? input.class.id : input.id
      if (!id || (input.remove === true) === (input.class !== undefined)) {
        throw validation('Invalid input', [{ path: 'class', message: 'Give a class to add or change, or the id of one with remove: true' }])
      }
      const at = sheet.classes.findIndex(item => item.id === id)
      if (input.remove && at < 0) throw validation('Invalid input', [{ path: 'id', message: `The site has no class "${id}"` }])
      const classes = input.remove
        ? sheet.classes.filter(item => item.id !== id)
        : at >= 0 ? sheet.classes.map(item => (item.id === id ? input.class as never : item)) : [...sheet.classes, input.class as never]
      const saved = await saveStyles(ctx, { ...sheet, classes })
      return { id, removed: input.remove === true, class: saved.classes.find(item => item.id === id) ?? null, revision: saved.revision }
    }
  }),
  defineMcpTool({
    name: 'website_set_variable',
    description: `Add or change one of the site's variables, or remove it: { collection, variable: { name, type, label?, values: { light: <value>, dark?: <value> } } } replaces the variable (a label left out keeps the one it has) with that name in that collection (or adds it; a collection that isn't there is made, with a dark mode when the value has one); { collection, name, remove: true } removes it, refused while a style uses it. A name is lowercase letters, digits and dashes, starting with a letter (its custom property is --<name>). Types: color, size, font, radius, shadow, number. The theme's variables are the theme's: website_save_theme_draft. Checked as a save of the styles. Pass the revision from website_get_site to be refused when the styles changed since. ${VALUE_KINDS}`,
    action: 'website.styles.update',
    readOnly: false,
    input: z.strictObject({
      collection: z.string().max(32),
      variable: z.strictObject({ name: z.string().max(64), type: z.string().max(16), label: z.string().max(120).optional(), values: z.record(z.string(), z.unknown()) }).optional(),
      name: z.string().max(64).optional(),
      remove: z.literal(true).optional(),
      revision: z.string().nullable().describe('The revision from website_get_site (null while the styles were never saved)')
    }),
    handler: async (ctx, input) => {
      if (input.collection === THEME_COLLECTION) throw validation('Invalid input', [{ path: 'collection', message: 'The theme\'s variables are changed with website_save_theme_draft' }])
      if (input.variable !== undefined && input.name !== undefined && input.variable.name !== input.name) {
        throw validation('Invalid input', [{ path: 'name', message: 'The variable\'s name and the name given differ: give one' }])
      }
      const name = input.variable?.name ?? input.name
      if (!name || (input.remove === true) === (input.variable !== undefined)) {
        throw validation('Invalid input', [{ path: 'variable', message: 'Give a variable to add or change, or the name of one with remove: true' }])
      }
      const sheet = await currentSheet(ctx, input.revision)
      const found = sheet.variables.find(collection => collection.id === input.collection)
      if (input.remove && !found?.variables.some(variable => variable.name === name)) {
        throw validation('Invalid input', [{ path: 'name', message: `The collection "${input.collection}" has no variable "${name}"` }])
      }
      const collection = found ?? { id: input.collection, modes: Object.hasOwn(input.variable?.values ?? {}, 'dark') ? ['light', 'dark'] : ['light'], variables: [] }
      // A change that leaves out the label keeps the one the variable has.
      const before = collection.variables.find(variable => variable.name === name)
      const given = input.variable && input.variable.label === undefined && before?.label !== undefined ? { ...input.variable, label: before.label } : input.variable
      const variables = input.remove
        ? collection.variables.filter(variable => variable.name !== name)
        : before ? collection.variables.map(variable => (variable.name === name ? given as never : variable)) : [...collection.variables, given as never]
      const next = { ...collection, variables }
      const saved = await saveStyles(ctx, { ...sheet, variables: found ? sheet.variables.map(item => (item.id === input.collection ? next as never : item)) : [...sheet.variables, next as never] })
      const kept = saved.variables.find(item => item.id === input.collection)?.variables.find(variable => variable.name === name) ?? null
      return { collection: input.collection, name, removed: input.remove === true, variable: kept, revision: saved.revision }
    }
  }),
  defineMcpTool({
    name: 'website_set_breakpoint',
    description: 'Add or change one of the site\'s breakpoints, or remove it: { breakpoint: { id, label?, width } } replaces the breakpoint with that id (or adds it; a label left out keeps the one it has), its width in pixels (from it up on a mobile-first site, up to it on a desktop-first one, as website_get_site\'s base says); { id, remove: true } removes it, refused while a style, an animation or a navigation\'s foldAt uses it. An id is lowercase letters, digits and dashes, never none. Checked as a save of the styles on the Site styles screen. Pass the revision from website_get_site: refused when the styles changed since. Live with the next publish.',
    action: 'website.styles.update',
    readOnly: false,
    input: z.strictObject({
      breakpoint: z.strictObject({ id: z.string().max(32), label: z.string().max(120).optional(), width: z.number() }).optional(),
      id: z.string().max(32).optional(),
      remove: z.literal(true).optional(),
      revision: z.string().nullable().describe('The revision from website_get_site (null while the styles were never saved)')
    }),
    handler: async (ctx, input) => {
      const sheet = await currentSheet(ctx, input.revision)
      if (input.breakpoint !== undefined && input.id !== undefined && input.breakpoint.id !== input.id) {
        throw validation('Invalid input', [{ path: 'id', message: 'The breakpoint\'s id and the id given differ: give one' }])
      }
      const id = input.breakpoint?.id ?? input.id
      if (!id || (input.remove === true) === (input.breakpoint !== undefined)) {
        throw validation('Invalid input', [{ path: 'breakpoint', message: 'Give a breakpoint to add or change, or the id of one with remove: true' }])
      }
      const before = sheet.breakpoints.find(item => item.id === id)
      if (input.remove && !before) throw validation('Invalid input', [{ path: 'id', message: `The site has no breakpoint "${id}"` }])
      // A change that leaves out the label keeps the one it has.
      const given = input.breakpoint && input.breakpoint.label === undefined && before?.label !== undefined ? { ...input.breakpoint, label: before.label } : input.breakpoint
      const breakpoints = input.remove
        ? sheet.breakpoints.filter(item => item.id !== id)
        : before ? sheet.breakpoints.map(item => (item.id === id ? given! : item)) : [...sheet.breakpoints, given!]
      const saved = await saveStyles(ctx, { ...sheet, breakpoints })
      return { id, removed: input.remove === true, breakpoint: saved.breakpoints.find(item => item.id === id) ?? null, revision: saved.revision }
    }
  }),
  defineMcpTool({
    name: 'website_get_styles',
    description: 'Get a page\'s, or a header\'s or footer\'s (partId), elements\' own styles, by node id. The site\'s classes, variables, breakpoints and properties are in website_get_site. With partId, the parts\' read is checked as well (the tool declares its own action, as core wants one fixed action).',
    action: 'website.styles.read',
    readOnly: true,
    input: z.strictObject(TreeTarget),
    handler: async (ctx, input) => {
      const { target } = await readDraft(ctx, targetOf(input))
      const sheet = await getStyles(ctx)
      return { ...named(target), ownStyles: sheet.local?.[target.treeId] ?? {} }
    }
  }),
  defineMcpTool({
    name: 'website_set_element_style',
    description: 'Set (or with null remove) one element\'s own styles on a page, or a header or footer (partId): { rules: [{ breakpoint?, media?, supports?, island?, state?, declarations: { <css property>: <typed value> } }] }, a breakpoint by its id; media is a visitor\'s setting ("forced-colors" or "reduced-motion") and supports a feature test ({ property, value, not? }: a property from website_get_site with a typed value it takes, never a variable or an image), and island a state of the client island around the element ({ state, is }: while the client island around the element has its text state with fixed options at that option); a rule has at most one of breakpoint, media, supports and island. The properties and the values each takes are in website_get_site. The element must be in the page\'s or part\'s saved draft. Refused with the reason when a value or property isn\'t allowed. A change is a new draft version of the page or part (use the draftVersionId it gives back) and goes live when it is published. With partId, the parts\' read is checked as well (the tool declares its own action, as core wants one fixed action).',
    action: 'website.styles.update',
    readOnly: false,
    input: z.strictObject({ ...TreeTarget, nodeId: NodeId, style: z.record(z.string(), z.unknown()).nullable() }),
    handler: async (ctx, input) => {
      const { target, content } = await readDraft(ctx, targetOf(input))
      if (input.style !== null && !findNode(content, input.nodeId)) {
        throw validation('Invalid input', [{ path: 'nodeId', message: `The ${whatOf(target)}'s draft has no node "${input.nodeId}": add it first, or call ${readTool(target)} for its nodes` }])
      }
      const sheet = await getStyles(ctx)
      const own = { ...sheet.local?.[target.treeId] }
      if (input.style === null) delete own[input.nodeId]
      else own[input.nodeId] = input.style as never
      // The revision it read goes back, so a save by someone else meanwhile is a CONFLICT, which is the answer.
      const saved = await withPaths(`local.${target.treeId}.`, '', () => saveStyles(ctx, { ...sheet, local: { ...sheet.local, [target.treeId]: own } }))
      return { ...named(target), nodeId: input.nodeId, style: saved.local?.[target.treeId]?.[input.nodeId] ?? null, draftVersionId: await draftVersionOf(ctx, target) }
    }
  }),
  defineMcpTool({
    name: 'website_get_animations',
    description: 'Get a page\'s, or a header\'s or footer\'s (partId), animations (decision 0015). Each is { id, label?, trigger, targets: [node ids], animation, scope?, reducedMotion? }. trigger: { on: "load" } | { on: "action" } | { on: "hover", node } | { on: "click", node, toggle? } (buttons and links only) | { on: "inView", node, threshold: 0–1, once? } | { on: "scrollProgress", node?, start: 0–1, end: 0–1 } | { on: "pointer", node, leave?: "stay" | "rest" } (follows the mouse over the node for gradients whose centre is "pointer": no targets, animation or reducedMotion; one per page, not inside a list). animation: { kind: "keyframes", keyframes, timing } or { kind: "timeline", steps: [{ targets?, at?: <time>, keyframes, timing }] }. A keyframe is { offset?: 0–1, opacity?: <number>, translateX?: <length>, translateY?: <length>, translateZ?: <length, no %>, scale?: <number>, rotate?: <angle>, rotateX?: <angle>, rotateY?: <angle> (one of rotate, rotateX, rotateY per keyframe; X, Y and Z show depth under a parent with a perspective style; experimental), blur?: <length>, color?: <colour var>, backgroundColor?: <colour var> }, typed as styles are: { kind: "number", value }, { kind: "length", value, unit }, { kind: "angle", value, unit: "deg" }, { kind: "var", name }. timing: { duration: { kind: "time", value, unit: "ms" | "s" }, delay?: <time>, easing?, iterations?: 1–10 | "infinite", direction? }. Example: { id: "in", trigger: { on: "inView", node: "features", threshold: 0.2 }, targets: ["features"], animation: { kind: "keyframes", keyframes: [{ opacity: { kind: "number", value: 0 } }, { opacity: { kind: "number", value: 1 } }], timing: { duration: { kind: "time", value: 400, unit: "ms" } } } }. With partId, the parts\' read is checked as well (the tool declares its own action, as core wants one fixed action).',
    action: 'website.styles.read',
    readOnly: true,
    input: z.strictObject(TreeTarget),
    handler: async (ctx, input) => {
      const { target } = await readDraft(ctx, targetOf(input))
      return getTreeInteractions(ctx, target.treeId)
    }
  }),
  defineMcpTool({
    name: 'website_set_animations',
    description: 'Replace a page\'s, or a header\'s or footer\'s (partId), animations with `animations` (as website_get_animations gives them), checked against the page\'s or part\'s saved draft and the site\'s styles: what starts by itself runs at most 5 seconds unless it repeats forever ("infinite": on hover, or on load, inView or action only when the page has a shade:pause-motion widget), nothing flashes more than 3 times a second, clicks only on buttons and links. Refused with the reasons. A change is a new draft version of the page or part (use the draftVersionId it gives back) and goes live when it is published. With partId, the parts\' read is checked as well (the tool declares its own action, as core wants one fixed action).',
    action: 'website.styles.update',
    readOnly: false,
    input: z.strictObject({ ...TreeTarget, animations: z.array(z.unknown()).max(512) }),
    handler: async (ctx, input) => {
      const { target } = await readDraft(ctx, targetOf(input))
      const animations = await withPaths(`trees.${target.treeId}.`, 'animations.', () => saveTreeInteractions(ctx, target.treeId, { interactions: input.animations }))
      return { ...named(target), animations, draftVersionId: await draftVersionOf(ctx, target) }
    }
  }),
  defineMcpTool({
    name: 'website_delete_part',
    description: 'Delete a header or footer: it goes to the trash, where a person restores it or removes it for good. Refused for the default header or footer (shown on every page that picks no other: a person makes another the default first) and for one a page picks, naming the page. Find it with website_list_parts (its id, title, kind and whether it is the default).',
    action: 'collections.website-parts.delete',
    readOnly: false,
    destructive: true,
    input: z.strictObject({ partId: Id }),
    handler: async (ctx, input) => deletePart(ctx, input.partId)
  }),
  defineMcpTool({
    name: 'website_translate_texts',
    description: 'Translate texts of a page\'s, or a header\'s or footer\'s (partId), draft into another of the site\'s languages: each { nodeId, attribute?, text } gives a text node (no attribute) or a text attribute such as an image\'s alt its text in that language; other texts and languages keep theirs. Read it with website_get_page or website_get_part and `locale` first. With partId, the parts\' read and update are checked (each tool declares the pages\' action, as core wants one fixed action).',
    action: 'collections.website-pages.update',
    readOnly: false,
    input: z.strictObject({
      ...TreeTarget,
      locale: z.string().max(10),
      texts: z.array(z.strictObject({ nodeId: NodeId, attribute: z.string().max(40).optional(), text: z.string().max(10_000) })).min(1).max(500),
      baseVersionId
    }),
    handler: async (ctx, input) => {
      const target = targetOf(input)
      const texts = input.texts.map(({ nodeId, attribute, text }) => ({ nodeId, text, ...(attribute !== undefined ? { attribute } : {}) }))
      if (target.kind === 'page') {
        const version = await translatePageTexts(ctx, target.id, { locale: input.locale, texts, note: `AI translated the page into ${input.locale}`, ...(input.baseVersionId ? { baseVersionId: input.baseVersionId } : {}) })
        return { pageId: target.id, locale: input.locale, draftVersionId: version.id }
      }
      const { target: part, draftId, content } = await readDraft(ctx, target)
      if (input.baseVersionId && input.baseVersionId.toLowerCase() !== draftId) throw conflict('The header or footer changed since you read it: call website_get_part again and redo the edit on the current draft')
      const version = await savePartDraft(ctx, part.id, { content: await translatedTree(ctx, content, input.locale, texts), baseVersionId: draftId, note: `AI translated the header or footer into ${input.locale}` })
      return { partId: part.id, locale: input.locale, draftVersionId: version.id }
    }
  }),
  defineMcpTool({
    name: 'website_get_theme',
    description: 'Get the site\'s theme (colours, dark colours, fonts, type scale, spacing, radius, container width, web fonts): the draft (what editors see), the published tokens (what the site shows), their version ids and whether the draft has changes nobody published. The rules the tokens follow are in `rules`. Call this before website_save_theme_draft.',
    action: 'collections.website-theme.read',
    readOnly: true,
    input: z.strictObject({}),
    handler: async ctx => getThemeState(ctx)
  }),
  defineMcpTool({
    name: 'website_save_theme_draft',
    description: 'Change the theme\'s draft: `changes` holds only what changes, a section ({ colors: { primary: "#1a2b3c" } }) or single tokens ({ radius: 12 }); the rest of the draft stays. The whole result is checked as a save checks it (the schema in website_get_theme\'s `rules`, web fonts as WOFF2 files of the media library, the consent banner\'s contrast) and refused with the issues when it fails. Pass the draftVersionId from website_get_theme as baseVersionId to be refused when the draft changed since. It is a draft only: a person publishes the theme, and it goes live then.',
    action: 'collections.website-theme.update',
    readOnly: false,
    input: z.strictObject({ changes: ThemeChanges, baseVersionId, note: z.string().max(200).optional(), dryRun }),
    handler: async (ctx, input) => {
      const options = { ...(input.baseVersionId ? { baseVersionId: input.baseVersionId } : {}), ...(input.note ? { note: input.note } : {}) }
      if (input.dryRun) {
        await rehearse(ctx, on => saveThemeChanges(on, input.changes, options))
        return { draftVersionId: (await getThemeState(ctx)).draftVersionId, dryRun: true }
      }
      return { draftVersionId: await saveThemeChanges(ctx, input.changes, options) }
    }
  })
]
