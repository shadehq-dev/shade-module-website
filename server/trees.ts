import {
  can,
  findMediaReferences,
  findMediaTypes,
  findVisitorRoute,
  findVisitorSocket,
  readSiteSettings,
  type DbOrTx,
  type FieldCheck,
  type FieldCheckResult,
  type SaveCheck
} from '@shadestack/plugin-sdk/server'
import { asc, inArray } from 'drizzle-orm'
import { asNodeTree, attributeSpec, createExpressionChecker, editProblems, emptyTree, instancesIn, readTree, walkNodes, type EditorRole, type NodeTree, type ValidateTreeOptions } from '@shadestack/tree'
import { PARTS, pages, parts } from '../shared/collections.ts'
import { eachSourceIssues, treeFormLookup, treeTypes } from './bindings.ts'
import { treeChanges } from './changes.ts'
import { componentLookup } from './components.ts'
import { pageInteractionLookup, partInteractionLookup } from './interactions.ts'
import { websiteComponents } from './website.sql.ts'

/*
 * The check of a page's and a header's or footer's content (SHADE decisions 0005 and 0014: the json field's
 * `website:tree`), run by core at every create, save, restore and publish of an entry of `website-pages` or
 * `website-parts`. The value is a node tree: an older schema version is migrated (`readTree`) and the tree as checked
 * is stored. What it may hold:
 * - elements and text in the site's languages, bindings to what `treeTypes` gives (the page's fields, or in an item
 *   template the item of the collection it is the template for; the site, the sources' items, the visitor in a server
 *   island), a client island's route calls to plugins' visitor routes that are on, forms sent to published forms, the
 *   component library's components, the entry's own interactions, and the data sources its Each nodes and component
 *   instances name, with the parameters those take;
 * - raw HTML embeds only from whoever may manage them (`website.embeds.manage`, editor plan rule 1): anyone else keeps
 *   the stored ones as they are;
 * - from a builder or a content editor (decision 0022: whoever holds neither `website.pages.design` nor
 *   `website.pages.build` is a content editor) only what their role may change, against the stored tree, and nothing
 *   a lock keeps;
 * - media of the type each place takes: an image for an image's `src`, a video's `poster` and a component's image
 *   property, a video, audio or WebVTT file where the attribute takes one. Core takes a file of any type in a json
 *   field and only checks that it exists.
 * At publish (the precheck and again in the publish's transaction) the version going live was someone's save: its
 * embeds and roles were checked then, so only what may have changed since is checked again. Nothing slow runs here: the
 * accessibility check is the publish check's.
 */

/** The types a media library file must be where nothing more particular is said: an image. */
const IMAGES = ['image/*'] as const

/** Whether `mime` is one of `accept`: an exact type (`application/pdf`) or a family (`image/*`). */
const accepted = (mime: string, accept: readonly string[]): boolean =>
  accept.some(entry => entry === mime || (entry.endsWith('/*') && mime.startsWith(entry.slice(0, -1))))

/** The place of every node in the tree (`nodes.0.children.1`), by id, as `findMediaReferences` names locations. */
function nodePaths(tree: NodeTree): Map<string, string> {
  const paths = new Map<string, string>()
  walkNodes(tree, (node, { parentId, list, index }) => {
    const parent = parentId === null ? 'nodes' : `${paths.get(parentId)}.${list.startsWith('slot:') ? `slots.${list.slice(5)}` : list}`
    paths.set(node.id, `${parent}.${index}`)
  })
  return paths
}

/** The types each element attribute holding a media library file takes, by its location in the tree. */
function attributeAccepts(tree: NodeTree): Map<string, readonly string[]> {
  const paths = nodePaths(tree)
  const accepts = new Map<string, readonly string[]>()
  walkNodes(tree, (node) => {
    if (node.type !== 'element') return
    for (const name of Object.keys(node.attributes ?? {})) {
      const spec = attributeSpec(node.tag, name)
      const accept = spec?.kind === 'image' ? IMAGES : spec?.kind === 'media' ? spec.accept : null
      if (accept) accepts.set(`${paths.get(node.id)}.attributes.${name}.value`, accept)
    }
  })
  return accepts
}

/** Media of a type its place doesn't take, as issues at their places in the tree; files that are gone are core's. */
async function mediaTypeIssues(db: DbOrTx, tree: NodeTree): Promise<FieldCheckResult['issues']> {
  const refs = findMediaReferences(tree)
  if (!refs.length) return []
  const mimes = await findMediaTypes(db, [...new Set(refs.map(ref => ref.mediaId))])
  const accepts = attributeAccepts(tree)
  const issues: FieldCheckResult['issues'] = []
  for (const ref of refs) {
    const mime = mimes.get(ref.mediaId)
    const accept = accepts.get(ref.location) ?? IMAGES
    if (mime === undefined || accepted(mime, accept)) continue
    if (accept.every(entry => entry.startsWith('image/'))) issues.push({ path: ref.location, message: 'This file is not an image' })
    else issues.push({ path: ref.location, message: 'This type of file is not allowed here' })
  }
  return issues
}

/** The embeds of a tree, by node id: their HTML. */
function embedsOf(tree: NodeTree): Map<string, string> {
  const embeds = new Map<string, string>()
  walkNodes(tree, (node) => {
    if (node.type === 'embed') embeds.set(node.id, node.html)
  })
  return embeds
}

/** An issue's translation key, when it has one (SHADE decision 0004 point 19). */
const keyOf = (issue: { key?: string }) => (issue.key ? { key: issue.key } : {})

/** What a page's or a header's or footer's tree is read against (`readTree`): the site as it is in `db`. */
async function treeRules(db: DbOrTx, value: unknown, { collection, entryId, data }: { collection: string, entryId: string | null, data: Readonly<Record<string, unknown>> }): Promise<ValidateTreeOptions> {
  const isPart = collection === PARTS
  // An item template's bindings read the item of the collection it is the template for (SHADE decision 0013).
  const templateFor = !isPart && typeof data.templateFor === 'string' && data.templateFor ? `collection:${data.templateFor}` : undefined
  const { languages } = await readSiteSettings(db)
  return {
    languages: { default: languages.default, others: languages.others.map(other => other.code) },
    expressions: createExpressionChecker(isPart ? treeTypes(parts.fields) : treeTypes(pages.fields, templateFor)),
    visitorRoutes: findVisitorRoute,
    visitorSockets: findVisitorSocket,
    forms: await treeFormLookup(db, value),
    components: await componentLookup(db),
    interactions: await (isPart ? partInteractionLookup : pageInteractionLookup)(db, entryId),
    embeds: true
  }
}

/**
 * The json field check `website:tree` (manifest `fieldChecks.tree`), with what changed between two trees node by node
 * for SHADE's version history, reviews and AI changes (`treeChanges`).
 */
export const treeCheck: FieldCheck = {
  empty: () => emptyTree(),
  changes: treeChanges,
  check: async (value, { ctx, db, collection, entryId, data, stage }, stored) => {
    const checked = readTree(value, await treeRules(db, value, { collection, entryId, data }))
    if (!checked.ok) return { value, issues: checked.issues.map(issue => ({ path: issue.path, message: issue.message, ...keyOf(issue) })) }
    const tree = checked.tree
    const issues: FieldCheckResult['issues'] = [...eachSourceIssues(tree, ''), ...await mediaTypeIssues(db, tree)]
    if (stage === 'save') {
      const mayEmbed = can(ctx.actor, 'website.embeds.manage')
      const role: EditorRole = can(ctx.actor, 'website.pages.design') ? 'design' : can(ctx.actor, 'website.pages.build') ? 'build' : 'content'
      if (!mayEmbed || role !== 'design') {
        // A new entry has nothing stored: it starts from an empty tree.
        const before = asNodeTree(await stored())
        if (!mayEmbed) {
          const kept = embedsOf(before)
          if ([...embedsOf(tree)].some(([id, html]) => kept.get(id) !== html)) issues.push({ path: '', message: 'Only someone who may embed HTML adds or changes an embed' })
        }
        issues.push(...editProblems(before, tree, role).map(problem => ({ path: '', message: problem.message })))
      }
    }
    return { value: tree, issues }
  }
}

/**
 * The components a page's or a header's or footer's save places (W4), in the save's transaction: core checks the tree
 * (`treeCheck`) before it, so a component removed or changed at that moment would go unseen. Their rows are locked
 * (`for key share`, by name): a removal or change of one running now is waited for, and none starts until the save is
 * over. The tree is then read again against the library as it is; its issues refuse the save. A tree without
 * components has nothing to wait for.
 */
export const treeComponentsSaveCheck = (collection: string): SaveCheck => async (tx, { id, data }) => {
  const names = [...instancesIn(asNodeTree(data.content).nodes)].filter(name => !name.startsWith('shade:')).sort()
  if (!names.length) return []
  await tx.select({ name: websiteComponents.name }).from(websiteComponents).where(inArray(websiteComponents.name, names)).orderBy(asc(websiteComponents.name)).for('key share')
  const checked = readTree(data.content, await treeRules(tx, data.content, { collection, entryId: id, data }))
  return checked.ok ? [] : checked.issues.map(issue => ({ path: issue.path ? `content.${issue.path}` : 'content', message: issue.message }))
}
