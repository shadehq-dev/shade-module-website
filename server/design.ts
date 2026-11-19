import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { getEntry, saveEntry, type DbOrTx, type FieldCheck, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, PARTS } from '../shared/collections.ts'
import { websitePages, websiteParts } from './collections.generated.sql.ts'
import { websiteLocalStyles, websitePageInteractions, websitePartInteractions, websitePartStyles } from './website.sql.ts'

/*
 * A page's or a header's or footer's own styles and animations go live with that page or part, and only then (WS-AI
 * U1). They are kept beside the tree (`website_local_styles`, `website_page_interactions` and the parts' tables), not in
 * its versions, so each version carries a mark of them instead: its `design` field, `{ mark }`, a digest of the tree's
 * own styles and animations as they were when it was saved.
 * - A save of the styles or the animations that changes a tree's mark (from the one its working copy carries) saves a new version of that page or part with the
 *   new mark (`markDesign`), in the same transaction: the change shows as the page's unpublished changes and in its
 *   history, and needs the page's update action like any edit of it.
 * - Publishing a version whose mark is the working copy's (`designIsCurrent`) puts the tree's own styles and animations
 *   live with it; one with another mark (an older version, through a release, a schedule or `publishMany`) keeps those
 *   the page or part last published. Every way of publishing runs the manifest's publish checks, where this is decided.
 * - A content save carries the mark forward (the editor and the MCP tools send the entry's data whole), so a version
 *   made after a style change goes live with it.
 * Restoring an old version from History restores its content, not the own styles it had then.
 */

/** A tree's id for its own styles and animations: a page's id, or `part-<id>` for a header or footer. */
type DesignTree = { page: string } | { part: string }

/** `{ mark }`, a sha-256 digest in hex, or null for a tree with no own styles or animations yet. */
export type DesignMark = { mark: string } | null

const MARK = /^[0-9a-f]{64}$/

/** The `website:design` field check: null, or `{ mark }` with a digest. The editor and the tools never change it. */
export const designCheck: FieldCheck = {
  empty: () => null,
  check: (value) => {
    if (value === null || value === undefined) return { value: null, issues: [] }
    const mark = (value as { mark?: unknown }).mark
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && typeof mark === 'string' && MARK.test(mark)) return { value: { mark }, issues: [] }
    return { value, issues: [{ path: '', message: 'Not a mark of the own styles and animations' }] }
  }
}

/** A JSON value as text with its keys in order, so two copies digest the same whatever order they were stored in. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)

/** The mark of a tree's own styles and animations as stored now: null when it has neither. */
export async function designMark(db: DbOrTx, tree: DesignTree): Promise<DesignMark> {
  const [styles, interactions] = 'page' in tree
    ? await Promise.all([
        db.select({ nodeId: websiteLocalStyles.nodeId, style: websiteLocalStyles.style }).from(websiteLocalStyles).where(eq(websiteLocalStyles.treeId, tree.page)),
        db.select({ list: websitePageInteractions.interactions }).from(websitePageInteractions).where(eq(websitePageInteractions.pageId, tree.page))
      ])
    : await Promise.all([
        db.select({ nodeId: websitePartStyles.nodeId, style: websitePartStyles.style }).from(websitePartStyles).where(eq(websitePartStyles.part, tree.part)),
        db.select({ list: websitePartInteractions.interactions }).from(websitePartInteractions).where(eq(websitePartInteractions.part, tree.part))
      ])
  const own = Object.fromEntries(styles.map(row => [row.nodeId, row.style]))
  const animations = interactions[0]?.list ?? []
  if (!styles.length && !animations.length) return null
  return { mark: createHash('sha256').update(canonical({ own, animations })).digest('hex') }
}

/**
 * Saves a new version of each of `trees` whose own styles and animations no longer match the mark its working copy
 * carries, with the new mark and `note`. `ctx` is on the transaction that changed them. `content`: the editor's draft
 * the animations were checked against, saved as the version's content (the page's own save then changes nothing), so
 * the save's tidying keeps the animations of nodes the stored copy doesn't have yet.
 */
export async function markDesign(ctx: ServiceContext, trees: readonly DesignTree[], note: string, content?: unknown): Promise<void> {
  for (const tree of trees) {
    const after = await designMark(ctx.db, tree)
    const collection = 'page' in tree ? PAGES : PARTS
    const current = await getEntry(ctx, collection, 'page' in tree ? tree.page : tree.part)
    if (((current.data.design as DesignMark | undefined)?.mark ?? null) === (after?.mark ?? null)) continue
    const data = { ...current.data, design: after, ...(content === undefined ? {} : { content }) }
    await saveEntry(ctx, collection, current.id, { data, baseVersionId: current.meta.latestVersionId, note })
  }
}

/**
 * Whether the version being published (its `data`) carries the working copy's mark: then the tree's own styles and
 * animations go live with it; otherwise the page or part keeps those it last published.
 */
export async function designIsCurrent(db: DbOrTx, tree: DesignTree, data: Record<string, unknown>): Promise<boolean> {
  const [row] = 'page' in tree
    ? await db.select({ design: websitePages.design }).from(websitePages).where(eq(websitePages.id, tree.page))
    : await db.select({ design: websiteParts.design }).from(websiteParts).where(eq(websiteParts.id, tree.part))
  const working = (row?.design as DesignMark | undefined)?.mark ?? null
  return ((data.design as DesignMark | undefined)?.mark ?? null) === working
}
