import { eq } from 'drizzle-orm'
import {
  ACCESSIBILITY_BUDGET_MS,
  asNodeTree,
  blockTreeRules,
  checkAccessibilityOnServer,
  getBlock,
  isAvailable,
  readSiteSettings,
  reportError,
  type DbOrTx,
  type NodeTree,
  type PublishCheck
} from '@shadestack/plugin-sdk/server'
import { describeComponent, validateTree, walkNodes, type ComponentInterface, type ComponentLookup } from '@shadestack/tree'
import { readStyleSheet } from './styles'
import { websiteAccessibility, websiteComponents } from './website.sql'

/*
 * Publishing a page checks it (decisions 0065, 0072, 0059), whichever route publishes it (the entry routes, releases,
 * schedules; the AI never publishes), as the manifest's publish check for `website-pages`:
 * 1. `validateTree` against the current library's interfaces: a component that changed since the page was saved (a
 *    property gone, now interactive inside a link) refuses the publish;
 * 2. `checkAccessibility` on the server, in a worker thread with a 30-second budget, with the page, the component
 *    library (library components by their trees; the registered blocks as code components, `code: true` from the
 *    registry, never inferred from a missing tree), the styles and the site's languages. Errors refuse the publish with
 *    their issues; warnings are kept with the page (`website_accessibility`) and shown beside it. A run past the
 *    budget, or one that stopped (`internal`, a worker that failed), doesn't publish and goes to the error log.
 * The editor's own run is advisory (in a Web Worker, editor plan C1); only this one decides.
 */

/** The time budget of one check; tests shorten it. */
export const accessibilityBudget = { ms: ACCESSIBILITY_BUDGET_MS }

/** Every component name the tree's instances use. */
function componentNames(tree: NodeTree): Set<string> {
  const names = new Set<string>()
  walkNodes(tree, (node) => {
    if (node.type === 'component') names.add(node.component)
  })
  return names
}

/** The library components by name, with what their trees say of themselves (`describeComponent`). */
async function libraryOf(db: DbOrTx): Promise<Map<string, { tree: NodeTree, interface: ComponentInterface, defaults: Record<string, unknown> }>> {
  const rows = await db.select().from(websiteComponents)
  const rules = blockTreeRules()
  return new Map(rows.map(row => [row.name, { tree: row.tree, defaults: row.defaults, interface: { ...row.interface, ...describeComponent(row.tree, rules) } as ComponentInterface }]))
}

/** The page's issues under the publish's paths. */
const issuesOf = (issues: readonly { message: string }[], max = 20) => issues.slice(0, max).map(issue => ({ path: 'data.content', message: issue.message }))

export const accessibilityPublishCheck: PublishCheck = async (tx, { id, data }, ctx) => {
  const tree = asNodeTree(data.content)
  const library = await libraryOf(tx)
  const blocks = blockTreeRules()
  // 1. The page against the library as it is now.
  const lookup: ComponentLookup = name => library.get(name)?.interface ?? blocks.components?.(name)
  const checked = validateTree(tree, { ...blocks, components: lookup })
  if (!checked.ok) return issuesOf(checked.issues.map(issue => ({ message: `The page doesn't fit its components as they are now: ${issue.message}` })))

  // 2. Accessibility, in a worker thread with its budget.
  const { languages } = await readSiteSettings(tx)
  const components: Record<string, { tree?: NodeTree, code?: boolean, treeId?: string, defaults?: Record<string, unknown> }> = {}
  for (const name of componentNames(tree)) {
    const own = library.get(name)
    // A block of a plugin that is off is no component the site renders: it is missing.
    if (own) components[name] = { tree: own.tree, treeId: name, defaults: own.defaults as never }
    else if (getBlock(name) && isAvailable(name)) components[name] = { code: true }
  }
  const result = await checkAccessibilityOnServer(ctx, {
    page: { id, tree },
    layout: { main: true },
    components: components as never,
    styles: await readStyleSheet(tx),
    languages: { default: languages.default, others: languages.others.map(other => other.code) }
  }, { timeoutMs: accessibilityBudget.ms })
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
  await tx.insert(websiteAccessibility).values({ pageId: id, warnings, checkedAt: new Date() })
    .onConflictDoUpdate({ target: websiteAccessibility.pageId, set: { warnings, checkedAt: new Date() } })
  return []
}

/** The warnings of a page's last publish, for the panel beside it. Permission: the page's read action (the route checks it). */
export async function accessibilityWarnings(db: DbOrTx, pageId: string): Promise<{ warnings: unknown[], checkedAt: string | null }> {
  const [row] = await db.select().from(websiteAccessibility).where(eq(websiteAccessibility.pageId, pageId))
  return { warnings: row?.warnings ?? [], checkedAt: row?.checkedAt.toISOString() ?? null }
}
