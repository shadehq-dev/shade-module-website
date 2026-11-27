import { and, eq, ne, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { validation, type DbOrTx, type SaveCheck } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet, NO_FOLD, type StyleSheet } from '@shadestack/styles'
import { asNodeTree, walkNodes } from '@shadestack/tree'
import { websitePages, websitePagesVersions, websiteParts, websitePartsVersions } from './collections.generated.sql.ts'
import { websiteComponents, websiteStyles } from './website.sql.ts'

/*
 * Where navigations fold (`shade:navigation`'s `foldAt`): a breakpoint of the site's styles, or `none` for never. A
 * breakpoint that isn't there would leave a navigation never folding, its whole menu open on a phone, so a page, header,
 * footer or component that names one is refused on its save, a styles save that takes away a breakpoint a navigation
 * folds at is refused, and the compiled styles carry the fold rules only of the breakpoints navigations name.
 */

/** Each `foldAt` the navigations of `tree` give, by the node that gives it (`none` included). */
export function foldsIn(tree: unknown): Map<string, string> {
  const folds = new Map<string, string>()
  const nodes = asNodeTree(tree)
  walkNodes(nodes, (node) => {
    if (node.type !== 'component' || node.component !== 'shade:navigation') return
    const value = (node.props?.foldAt ?? null) as { kind?: unknown, value?: unknown } | null
    if (value?.kind === 'literal' && typeof value.value === 'string' && value.value) folds.set(node.id, value.value)
  })
  return folds
}

/** The issues of the navigations in `tree` that fold at a breakpoint `breakpoints` doesn't have. */
export function foldIssues(tree: unknown, breakpoints: readonly { id: string }[], path = 'content'): { path: string, message: string }[] {
  const known = new Set(breakpoints.map(breakpoint => breakpoint.id))
  return [...foldsIn(tree)]
    .filter(([, foldAt]) => foldAt !== NO_FOLD && !known.has(foldAt))
    .map(([nodeId, foldAt]) => ({ path, message: `The navigation ${nodeId} folds at the breakpoint ${foldAt}, which the site's styles don't have: pick one of the breakpoints, or ${NO_FOLD} for never folding` }))
}

/**
 * The site's breakpoints, its styles' row locked for share: a styles save that takes one away waits for this save, and
 * then sees what it holds (`assertFoldBreakpointsKept`).
 */
async function sharedBreakpoints(tx: DbOrTx): Promise<StyleSheet['breakpoints']> {
  const [row] = await tx.select({ sheet: websiteStyles.sheet }).from(websiteStyles).for('share')
  // Before the styles are first saved, the site has the usual breakpoints.
  return (row?.sheet ?? emptyStyleSheet()).breakpoints
}

/** A page's or a header's or footer's save: its navigations fold at the site's breakpoints, or never. */
export const navigationFoldSaveCheck: SaveCheck = async (tx, { data }) => {
  if (!foldsIn(data.content).size) return []
  return foldIssues(data.content, await sharedBreakpoints(tx))
}

/** A component's tree, checked as a page's (`navigationFoldSaveCheck`); VALIDATION with the issues. */
export async function assertComponentFolds(tx: DbOrTx, tree: unknown): Promise<void> {
  if (!foldsIn(tree).size) return
  const issues = foldIssues(tree, await sharedBreakpoints(tx), 'tree')
  if (issues.length) throw validation('A navigation folds at a breakpoint the site doesn\'t have', issues)
}

/** What is being published while the site's styles compile: a page or a part, and the tree it publishes. */
export interface Publishing { kind: 'page' | 'part', id: string, tree: unknown }

/**
 * Where each breakpoint is used: the names of the pages, headers, footers and components that fold at it. Their working
 * copies and published versions, for a styles save. With `live`, for the compiled styles: only what is on the site,
 * with `live.publishing`'s tree in place of what it last published.
 */
export async function usedFolds(db: DbOrTx, live?: { publishing: Publishing }): Promise<Map<string, string[]>> {
  const publishing = live?.publishing
  const named = (tree: AnyPgColumn) => sql`${tree}::text like '%"foldAt"%'`
  // Only the trees that name a fold are read; the entry being published is read from what it publishes.
  const [pages, livePages, parts, liveParts, components] = await Promise.all([
    live ? [] : db.select({ name: websitePages.title, tree: websitePages.content }).from(websitePages).where(named(websitePages.content)),
    db.select({ name: websitePages.title, tree: websitePagesVersions.content }).from(websitePages).innerJoin(websitePagesVersions, eq(websitePagesVersions.id, websitePages.publishedVersionId))
      .where(publishing?.kind === 'page' ? and(named(websitePagesVersions.content), ne(websitePages.id, publishing.id)) : named(websitePagesVersions.content)),
    live ? [] : db.select({ name: websiteParts.title, tree: websiteParts.content }).from(websiteParts).where(named(websiteParts.content)),
    db.select({ name: websiteParts.title, tree: websitePartsVersions.content }).from(websiteParts).innerJoin(websitePartsVersions, eq(websitePartsVersions.id, websiteParts.publishedVersionId))
      .where(publishing?.kind === 'part' ? and(named(websitePartsVersions.content), ne(websiteParts.id, publishing.id)) : named(websitePartsVersions.content)),
    db.select({ name: websiteComponents.label, tree: websiteComponents.tree }).from(websiteComponents).where(named(websiteComponents.tree))
  ])
  const used = new Map<string, string[]>()
  const trees: { name: string | null, tree: unknown }[] = [...pages, ...livePages, ...parts, ...liveParts, ...components]
  if (publishing) trees.push({ name: null, tree: publishing.tree })
  for (const { name, tree } of trees) {
    for (const foldAt of new Set(foldsIn(tree).values())) {
      if (foldAt === NO_FOLD) continue
      const where = used.get(foldAt) ?? []
      const label = name || 'an untitled page'
      if (!where.includes(label)) where.push(label)
      used.set(foldAt, where)
    }
  }
  return used
}

/** A styles save keeps every breakpoint a navigation folds at (VALIDATION naming where it is used). */
export async function assertFoldBreakpointsKept(tx: DbOrTx, styles: StyleSheet): Promise<void> {
  const kept = new Set(styles.breakpoints.map(breakpoint => breakpoint.id))
  const missing = [...await usedFolds(tx)].filter(([breakpoint]) => !kept.has(breakpoint))
  if (missing.length) {
    throw validation('Invalid styles', missing.slice(0, 20).map(([breakpoint, where]) => ({ path: 'breakpoints', message: `The breakpoint ${breakpoint} is where the navigation folds on ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` and ${where.length - 3} more` : ''}` })))
  }
}
