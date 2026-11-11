import { eq } from 'drizzle-orm'
import {
  conflict,
  getEntry,
  readSiteSettings,
  reportError,
  runThreadTask,
  type DbOrTx,
  type ServiceContext,
  type PublishCheck,
  type PublishPrecheck
} from '@shadestack/plugin-sdk/server'
import { checkAccessibility, type AccessibilityReport, type CheckInput } from '@shadestack/a11y'
import { asNodeTree, createExpressionChecker, emptyTree, validateTree, type NodeTree } from '@shadestack/tree'
import type { StyleSheet } from '@shadestack/styles'
import { PAGES, pages, parts } from '../shared/collections.ts'
import { PART_TREE, readStyleSheet } from './styles.ts'
import { treeFormLookup, treeTypes } from './bindings.ts'
import { componentLookup, componentsForTree } from './components.ts'
import { shownPartTree } from './parts.ts'
import { pageInteractionLookup, partInteractionLookup } from './interactions.ts'
import { websiteAccessibility } from './website.sql.ts'

/*
 * Publishing a page checks its accessibility (decisions 0013, 0016), whichever route publishes it (the entry routes,
 * releases, schedules; the AI never publishes), as the manifest's publish check for `website-pages`. Its content's
 * own check (`website:tree`, trees.ts) runs first, again at publish, against the library as it is now: a component
 * that changed since the page was saved (a property gone, now interactive inside a link) refuses the publish there, so
 * a page checked here fits its components.
 * `checkAccessibility` runs on the server as the plugin's thread task `accessibility` (SHADE decision 0010 point 26), in
 * a worker thread with a 30-second budget, with the page, the component library (library components by their trees),
 * the styles it reads (`stylesFor`) and the site's languages. Errors refuse the publish with their issues; warnings are
 * kept with the page (`website_accessibility`) and shown beside it. A run past the budget, or one that stopped
 * (`internal`, a thread that failed), doesn't publish and goes to the error log. It runs before the publish's
 * transaction (the manifest's `publishPrechecks`), so it holds no connection or row lock while it runs or waits for a
 * thread; in the transaction its result counts only while the page, its components, the styles it reads and the
 * languages are what it checked: otherwise CONFLICT (core's, when the page was saved meanwhile).
 * The editor's own run is advisory (in a Web Worker, editor plan C1); only this one decides.
 */

/** The budget of one check on publish: 30 seconds (decision 0013). */
export const ACCESSIBILITY_BUDGET_MS = 30_000

/** The time budget of one check; tests shorten it. */
export const accessibilityBudget = { ms: ACCESSIBILITY_BUDGET_MS }

/** The thread task (manifest `threadTasks.accessibility`): `@shadestack/a11y`'s check of the input it is given. */
export const accessibilityTask = (input: unknown): AccessibilityReport => checkAccessibility(input as CheckInput)

/** How a check on the server ended: its report, or past its budget, or failed (its thread stopped, a bug). */
export type ServerAccessibilityResult
  = | { status: 'done', report: AccessibilityReport }
    | { status: 'timeout', timeoutMs: number }
    | { status: 'failed', error: string }

/**
 * Runs the check as the plugin's thread task, with its budget. Never throws for the check: a run past the budget is
 * `timeout`, one that failed or gave something other than a report `failed`; the caller doesn't publish either.
 */
async function checkOnServer(ctx: ServiceContext, input: CheckInput): Promise<ServerAccessibilityResult> {
  const result = await runThreadTask(ctx, 'accessibility', input, { timeoutMs: accessibilityBudget.ms })
  if (result.status !== 'done') return result
  const report = result.result as Partial<AccessibilityReport> | null
  if (!report || !Array.isArray(report.errors) || !Array.isArray(report.warnings)) return { status: 'failed', error: 'The check gave no report' }
  return { status: 'done', report: report as AccessibilityReport }
}

/** The page's issues under the publish's paths. */
const issuesOf = (issues: readonly { message: string }[], max = 20) => issues.slice(0, max).map(issue => ({ path: 'data.content', message: issue.message }))

type TreePart = { id: string, tree: NodeTree }

/**
 * The check's input, read from `db`: the tree with the layout around it, the component library, the styles and the
 * site's languages. The tree fits its components: at publish its content's check has just said so, and a draft is
 * checked first (`draftProblems`).
 * - A page (`collection` PAGES) is checked with the header and footer it shows (the site's header and footer as trees,
 *   as published now), before and after it, the layout's `<main>` around it.
 * - A header or footer (PARTS) is checked alone, before or after an empty page, under its tree id `part-<id>`.
 */
async function inputOf(db: DbOrTx, collection: string, id: string, data: Record<string, unknown>): Promise<CheckInput> {
  const isPart = collection === PARTS_COLLECTION
  const own: TreePart = { id: isPart ? `${PART_TREE}${id}` : id, tree: asNodeTree(data.content) }
  let page: TreePart = own
  let before: TreePart[] = []
  let after: TreePart[] = []
  if (isPart) {
    page = { id: 'page', tree: emptyTree() }
    if (data.kind === 'footer') after = [own]
    else before = [own]
  } else {
    const layout = data.layout as Parameters<typeof shownPartTree>[2]
    // Read through `db`: in the publish's check, its transaction, which may hold the only connection.
    const header = await shownPartTree(db, 'header', layout)
    const footer = await shownPartTree(db, 'footer', layout)
    before = header ? [header] : []
    after = footer ? [footer] : []
  }
  const trees = [...before, page, ...after]
  const { languages } = await readSiteSettings(db)
  const components: Record<string, { tree?: NodeTree, code?: boolean, treeId?: string, defaults?: Record<string, unknown>, variants?: unknown, defaultVariant?: string }> = {}
  // The library components they use, those they use included, with their own tree ids (`component-<name>`, C5).
  for (const part of trees) {
    for (const [name, used] of Object.entries(await componentsForTree(db, part.tree))) {
      components[name] = { tree: used.tree, treeId: `component-${name}`, defaults: used.defaults, variants: used.variants, ...(used.defaultVariant ? { defaultVariant: used.defaultVariant } : {}) }
    }
  }
  return {
    page,
    layout: { before, after, main: true },
    // The frontends' layouts put the page in `<main id="content">`, their skip link's target (UI review 6b).
    reservedIds: ['content'],
    components: components as never,
    styles: stylesFor(await readStyleSheet(db), [...trees.map(part => part.id), ...Object.keys(components).map(name => `component-${name}`)]),
    languages: { default: languages.default, others: languages.others.map(other => other.code) }
  }
}

/**
 * What doesn't fit in a draft's tree, against the library as it is now (`validateTree`): a draft hasn't been through
 * its content's check. Its bindings read what they read when it is saved (editor plan C4): the page's fields (a
 * template's item), the site, the sources; its forms must be published (C5c); the animations its islands play must be
 * the page's, or the header's or footer's (C7).
 */
async function draftProblems(db: DbOrTx, collection: string, id: string, data: Record<string, unknown>): Promise<string[]> {
  const isPart = collection === PARTS_COLLECTION
  const templateFor = !isPart && typeof data.templateFor === 'string' && data.templateFor ? `collection:${data.templateFor}` : undefined
  const tree = asNodeTree(data.content)
  const checked = validateTree(tree, {
    components: await componentLookup(db),
    embeds: true,
    forms: await treeFormLookup(db, tree),
    interactions: await (isPart ? partInteractionLookup : pageInteractionLookup)(db, id),
    expressions: createExpressionChecker(isPart ? treeTypes(parts.fields) : treeTypes(pages.fields, templateFor))
  })
  if (checked.ok) return []
  const what = isPart ? (data.kind === 'footer' ? 'The footer' : 'The header') : 'The page'
  return checked.issues.slice(0, 20).map(issue => `${what} doesn't fit its components as they are now: ${issue.message}`)
}

const PARTS_COLLECTION = parts.slug

/**
 * The part of the sheet the check reads for a page: its global parts, and the local styles only of the trees it renders
 * (the page's own, and its components' by their tree ids). Another page's local styles never style it, so a publish of
 * that page (which removes its orphan local styles, as in a release with both) or a style save for it doesn't change
 * what this page's check checked, and so never makes its publish refuse with CONFLICT.
 */
function stylesFor(sheet: StyleSheet, trees: readonly string[]): StyleSheet {
  const { local, ...global } = sheet
  const own = Object.fromEntries(trees.flatMap(tree => local && Object.hasOwn(local, tree) ? [[tree, local[tree]!] as const] : []))
  return Object.keys(own).length ? { ...global, local: own } : global
}

/** The input as one string, its objects' keys in order, to compare what was checked with what is published. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item)
}

/** What the precheck gives the check: the input it checked, and how the check ended. */
interface Prechecked { input: string, result: ServerAccessibilityResult }
const isPrechecked = (value: unknown): value is Prechecked => !!value && typeof value === 'object' && typeof (value as Prechecked).input === 'string' && !!(value as Prechecked).result

/**
 * Accessibility, in a worker thread with its budget, before the publish's transaction (the manifest's
 * `publishPrechecks`): on the version being published, with the library, styles and languages as they are now, so a
 * check that runs or waits for a thread for up to 30 seconds holds no connection and no row lock.
 */
const precheckFor = (collection: string): PublishPrecheck => async ({ id, data }, ctx): Promise<Prechecked> => {
  const input = await inputOf(ctx.db, collection, id, data)
  return { input: canonical(input), result: await checkOnServer(ctx, input) }
}

/**
 * The check in the publish's transaction: the precheck's result, only while what it checked is what is published
 * (CONFLICT when the components, the styles it reads (`stylesFor`) or the languages changed meanwhile: publish again).
 * Without a precheck (a check called on its own) it runs the check itself.
 */
const checkFor = (collection: string): PublishCheck => async (tx, { id, data, prechecked }, ctx) => {
  const input = await inputOf(tx, collection, id, data)
  if (isPrechecked(prechecked) && prechecked.input !== canonical(input)) {
    throw conflict('The page\'s components, styles or languages changed while it was being checked: publish it again')
  }
  const result = isPrechecked(prechecked) ? prechecked.result : await checkOnServer(ctx, input)
  if (result.status === 'timeout') {
    await reportError(ctx, new Error(`The accessibility check of page ${id} took longer than ${result.timeoutMs} ms`), 'accessibility check')
    return [{ path: 'data.content', message: `The accessibility check took longer than ${Math.round(result.timeoutMs / 1000)} seconds, so the page isn't published: make it smaller, or try again` }]
  }
  if (result.status === 'failed') {
    await reportError(ctx, new Error(`The accessibility check of page ${id} failed: ${result.error}`), 'accessibility check')
    return [{ path: 'data.content', message: 'The accessibility check could not run, so the page isn\'t published: the error log says why' }]
  }
  const { errors, warnings } = result.report
  const internal = errors.filter(issue => issue.rule === 'internal')
  if (internal.length) await reportError(ctx, new Error(`The accessibility check of page ${id} stopped: ${internal[0]!.message}`), 'accessibility check')
  if (errors.length) return issuesOf(errors.map(issue => ({ message: `Accessibility: ${issue.message}` })))
  // A page keeps its warnings for the panel beside it; a header's or footer's show on the pages around them.
  if (collection === PAGES) {
    await tx.insert(websiteAccessibility).values({ pageId: id, warnings, checkedAt: new Date() })
      .onConflictDoUpdate({ target: websiteAccessibility.pageId, set: { warnings, checkedAt: new Date() } })
  }
  return []
}

/** A page's checks: with the header and footer it shows. */
export const accessibilityPrecheck = precheckFor(PAGES)
export const accessibilityPublishCheck = checkFor(PAGES)
/** A header's or footer's checks: alone, around an empty page (the site's header and footer as trees). */
export const partAccessibilityPrecheck = precheckFor(PARTS_COLLECTION)
export const partAccessibilityPublishCheck = checkFor(PARTS_COLLECTION)

/** One problem the editor's Accessibility panel lists: its element (on the page) when it has one. */
export interface DraftIssue {
  rule: string
  message: string
  nodeId?: string
}

/** What checking a draft found: `done` with its errors and warnings, or why it couldn't check. */
export type DraftCheck
  = | { status: 'done', errors: DraftIssue[], warnings: DraftIssue[] }
    | { status: 'invalid', errors: DraftIssue[], warnings: [] }
    | { status: 'timeout' | 'failed', errors: [], warnings: [] }

/**
 * An issue for the panel: its element only when it stands in the tree being edited itself (`treeId`), not inside a
 * component instance or the header and footer around a page.
 */
const draftIssue = (issue: { rule: string, message: string, nodeId?: string | undefined, treeId?: string | undefined, instances?: readonly unknown[] }, treeId: string): DraftIssue => ({
  rule: issue.rule,
  message: issue.message,
  ...(issue.nodeId && (!issue.treeId || issue.treeId === treeId) && !issue.instances?.length ? { nodeId: issue.nodeId } : {})
})

/**
 * The accessibility check on the editor's draft (editor plan C8): the page's (or header's or footer's, `collection`
 * PARTS) saved fields with `tree` as its content, checked as a publish checks it (against the library, styles and
 * languages as they are now), in a worker thread with the same budget. Nothing is stored. A tree that doesn't fit its
 * components gives its problems (`invalid`). Permission: the entry's read action. NOT_FOUND for one that isn't there.
 */
export async function checkDraftAccessibility(ctx: ServiceContext, id: string, tree: unknown, collection: string = PAGES): Promise<DraftCheck> {
  const entry = await getEntry(ctx, collection, id)
  const data = { ...entry.data, content: tree }
  const problems = await draftProblems(ctx.db, collection, entry.id, data)
  if (problems.length) return { status: 'invalid', errors: problems.map(message => ({ rule: 'structure', message })), warnings: [] }
  const result = await checkOnServer(ctx, await inputOf(ctx.db, collection, entry.id, data))
  if (result.status !== 'done') return { status: result.status, errors: [], warnings: [] }
  const treeId = collection === PARTS_COLLECTION ? `${PART_TREE}${entry.id}` : entry.id
  return {
    status: 'done',
    errors: result.report.errors.map(issue => draftIssue(issue, treeId)),
    warnings: result.report.warnings.map(issue => draftIssue(issue, treeId))
  }
}

/** The warnings of a page's last publish, for the panel beside it. Permission: the page's read action (the route checks it). */
export async function accessibilityWarnings(db: DbOrTx, pageId: string): Promise<{ warnings: unknown[], checkedAt: string | null }> {
  const [row] = await db.select().from(websiteAccessibility).where(eq(websiteAccessibility.pageId, pageId))
  return { warnings: row?.warnings ?? [], checkedAt: row?.checkedAt.toISOString() ?? null }
}
