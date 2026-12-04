import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import {
  actAsModule,
  assertCan,
  conflict,
  languagesOf,
  likePattern,
  lockKey,
  normalizeUuid,
  notFound,
  pageOf,
  parseInput,
  publicAddresses,
  readSiteSettings,
  recordAudit,
  requestRebuild,
  teamMemberIdOf,
  toIso,
  validation,
  withDb,
  type AddressMove,
  type DbOrTx,
  type Paginated,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import type * as z from 'zod'
import { PAGES } from '../shared/collections.ts'
import { CreateRedirectInput, RedirectListQuery, RedirectPath, type Redirect } from '../shared/redirects.ts'
import { websiteRedirects } from './website.sql.ts'

/*
 * Redirects (decision website:0001). Paths are normalised (no trailing slash). There are no chains: whenever a path gets
 * a redirect, redirects pointing at it are pointed further, and a path that is an address again loses its redirect.
 * They follow core's moves (`paths.addresses.moved`: a page or item page that moved redirects from its old path) and the
 * module switch (`packages.module.switched`: a switched-off module's item pages, for as long as it is off). Every transaction
 * that writes them takes the module's lock `redirects` first (`lockRedirects`, W6): "no chains, no loops" spans rows,
 * so two writes at once would each miss the other's.
 */

/** The module's lock over the redirects (`lockKey`), until `tx` ends: taken before they are read for a write. */
const lockRedirects = (tx: DbOrTx, ctx: ServiceContext) => lockKey(withDb(ctx, tx), 'redirects')

type Row = typeof websiteRedirects.$inferSelect

/** Site paths that are no addresses of entries: the account page, in any language. */
const SITE_ROUTE = /^(\/[a-z]{2}(-[a-z]{2})?)?\/account$/

const toRedirect = (row: Row, live?: Set<string>): Redirect => ({
  id: row.id,
  from: row.fromPath,
  to: row.toPath,
  status: row.status as 301 | 302,
  source: row.source as Redirect['source'],
  note: row.note,
  targetOffline: !!live && row.toPath.startsWith('/') && !live.has(row.toPath) && !SITE_ROUTE.test(row.toPath),
  createdAt: toIso(row.createdAt)
})


/** The paths of every published page and item page, in every language. */
async function livePaths(ctx: ServiceContext): Promise<Set<string>> {
  return new Set((await publicAddresses(actAsModule(ctx), languagesOf(await readSiteSettings(ctx.db)))).map(address => address.path))
}

/**
 * Redirects, newest first; `search` matches either path. Each says whether its target is a site path without a
 * published page (`targetOffline`). Permission: `website.redirects.read`.
 */
export async function listRedirects(ctx: ServiceContext, query: z.input<typeof RedirectListQuery>): Promise<Paginated<Redirect>> {
  assertCan(ctx.actor, 'website.redirects.read')
  const parsed = parseInput(RedirectListQuery, query)
  const where = parsed.search
    ? or(ilike(websiteRedirects.fromPath, likePattern(parsed.search)), ilike(websiteRedirects.toPath, likePattern(parsed.search)))
    : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(websiteRedirects).where(where).orderBy(desc(websiteRedirects.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(websiteRedirects).where(where)
  ])
  const live = rows.length ? await livePaths(ctx) : new Set<string>()
  return { items: rows.map(row => toRedirect(row, live)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * Every redirect, for the site build (the read API's `/redirects`, `content.read`). At most `limit` (10,000): past that
 * it refuses with CONFLICT, so a build never ships with redirects left out unseen.
 */
export async function listPublicRedirects(ctx: ServiceContext, limit = 10_000): Promise<{ from: string, to: string, status: 301 | 302 }[]> {
  assertCan(ctx.actor, 'content.read')
  const rows = await ctx.db.select().from(websiteRedirects).orderBy(websiteRedirects.fromPath).limit(limit + 1)
  if (rows.length > limit) throw conflict('There are more redirects than a site build takes')
  return rows.map(row => ({ from: row.fromPath, to: row.toPath, status: row.status as 301 | 302 }))
}

/**
 * Adds or replaces the redirect of `from`, inside the caller's transaction, keeping the set chain-free: redirects to
 * `from` now go to `to` directly. Refuses loops (`to` redirecting back to `from`). Takes the redirects' lock (again,
 * which is fine) before it reads them.
 */
export async function putRedirect(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: { from: string, to: string, status: 301 | 302, source: Redirect['source'], note?: string | null }
): Promise<Row> {
  if (input.from === input.to) throw validation('Invalid input', [{ path: 'to', message: 'A path cannot redirect to itself' }])
  await lockRedirects(tx, ctx)
  const [onward] = await tx.select().from(websiteRedirects).where(eq(websiteRedirects.fromPath, input.to))
  if (onward?.toPath === input.from) throw conflict(`${input.to} already redirects to ${input.from}`)
  const to = onward ? onward.toPath : input.to
  const [row] = await tx.insert(websiteRedirects)
    .values({ fromPath: input.from, toPath: to, status: input.status, source: input.source, note: input.note ?? null, createdBy: teamMemberIdOf(ctx) })
    .onConflictDoUpdate({ target: websiteRedirects.fromPath, set: { toPath: to, status: input.status, source: input.source, note: input.note ?? null, createdBy: teamMemberIdOf(ctx), createdAt: new Date(), ...(input.source === 'package' ? {} : { repointedFrom: null }) } })
    .returning()
  // No chains: what pointed at `from` now points where `from` goes. For a module being switched off, the old target
  // (its item page) is remembered, so switching it on again can put it back.
  await tx.update(websiteRedirects)
    .set({ toPath: to, ...(input.source === 'package' ? { repointedFrom: sql`coalesce(${websiteRedirects.repointedFrom}, ${input.from})` } : {}) })
    .where(and(eq(websiteRedirects.toPath, input.from), ne(websiteRedirects.id, row!.id)))
  return row!
}

/**
 * Adds a redirect by hand. Permission: `website.redirects.manage`. Replaces an existing one for the same path (that is
 * how the screen edits one). VALIDATION when a published page lives at `from`: the site would ignore the redirect.
 * That is checked under the redirects' lock (W10), which the redirects following a publish take too: a page published
 * at that path just before is seen, and one published just after removes the redirect.
 * Audit `website.redirects.manage`; the site rebuilds.
 */
export async function createRedirect(ctx: ServiceContext, input: z.input<typeof CreateRedirectInput>): Promise<Redirect> {
  assertCan(ctx.actor, 'website.redirects.manage')
  const parsed = parseInput(CreateRedirectInput, input)
  const { row, live } = await ctx.db.transaction(async (tx) => {
    await lockRedirects(tx, ctx)
    const live = await livePaths(withDb(ctx, tx))
    if (live.has(parsed.from)) throw validation('Invalid input', [{ path: 'from', message: 'A published page lives at this path: change or unpublish the page first' }])
    const saved = await putRedirect(tx, ctx, { ...parsed, source: 'manual' })
    await recordAudit(tx, ctx, { action: 'website.redirects.manage', targetType: 'redirect', targetId: saved.id, summary: `Redirected ${saved.fromPath} to ${saved.toPath}` })
    return { row: saved, live }
  })
  requestRebuild(ctx, `Redirect ${row.fromPath}`)
  return toRedirect(row, live)
}

/** Removes a redirect. Permission: `website.redirects.manage`. NOT_FOUND. Audited; the site rebuilds. */
export async function deleteRedirect(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'website.redirects.manage')
  const key = normalizeUuid(id)
  const row = await ctx.db.transaction(async (tx) => {
    const [deleted] = key ? await tx.delete(websiteRedirects).where(eq(websiteRedirects.id, key)).returning() : []
    if (!deleted) throw notFound('Redirect not found')
    await recordAudit(tx, ctx, { action: 'website.redirects.manage', targetType: 'redirect', targetId: deleted.id, summary: `Removed the redirect of ${deleted.fromPath}` })
    return deleted
  })
  requestRebuild(ctx, `Redirect ${row.fromPath} removed`)
}

// ─── following core's moves and the module switch ────────────────────────────────────────────────

/**
 * Moved addresses (decision website:0001; core's `paths.addresses.moved`, after a publish): a page or item page that moved gets a
 * redirect from its old path (301), unless something else is public there now; a path that is an address again keeps
 * no redirect. Covers translated slugs, renamed items and a template whose item address changed alike. Runs as the
 * module itself (`actAsModule`, its manifest's `uses`, audited as `package:website`): the redirects follow the site,
 * whoever published.
 */
export async function followMoves(ctx: ServiceContext, moves: readonly AddressMove[], live: readonly string[]): Promise<number> {
  const system = actAsModule(ctx)
  const livePathSet = new Set(live)
  let added = 0
  await ctx.db.transaction(async (tx) => {
    await lockRedirects(tx, system)
    for (const move of moves) {
      await tx.delete(websiteRedirects).where(eq(websiteRedirects.fromPath, move.to))
      if (move.from === null || livePathSet.has(move.from)) continue
      const [existing] = await tx.select().from(websiteRedirects).where(and(eq(websiteRedirects.fromPath, move.from), eq(websiteRedirects.toPath, move.to)))
      if (existing) continue
      const isPage = move.collection === PAGES
      const redirect = await putRedirect(tx, system, { from: move.from, to: move.to, status: 301, source: isPage ? 'page' : 'item', note: move.title })
      await recordAudit(tx, system, { action: 'website.redirects.manage', targetType: 'redirect', targetId: redirect.id, summary: `Redirected ${move.from} to ${move.to} (${isPage ? 'page' : 'item'} moved)`, meta: { [isPage ? 'pageId' : 'itemId']: move.id } })
      added++
    }
  })
  if (added) requestRebuild(ctx, 'Redirects for moved pages')
  return added
}

/** The note on redirects a module's switch-off made (its item pages), so switching it on removes exactly those. */
export const moduleRedirectNote = (name: string) => `Module ${name} is off`

/**
 * Another module was switched (decision 0011; core's `packages.module.switched`, after the switch):
 * - off with `redirectItemsTo`: every public item page of its collections redirects there (302) while it is off; a path
 *   that redirects to itself is left alone;
 * - on: the redirects its switch-off made go, and those that pointed at its item pages before point there again.
 * Audited `website.redirects.manage` as the module itself, which SHADE delivers the switch to (decision 0014); the site
 * rebuilds.
 */
export async function followModuleSwitch(ctx: ServiceContext, event: { plugin: string, enabled: boolean, redirectItemsTo: string | null, itemPaths: readonly string[] }): Promise<void> {
  const { plugin } = event
  if (!event.enabled) {
    const to = event.redirectItemsTo
    const paths = to ? event.itemPaths.filter(path => path !== to) : []
    if (!paths.length) return
    await ctx.db.transaction(async (tx) => {
      await lockRedirects(tx, ctx)
      const redirectIds: string[] = []
      const skipped: string[] = []
      // The target may redirect to one of the item pages already (an admin's /shop to /shop/featured): that page keeps
      // no redirect of its own, or the two would loop.
      const [onward] = await tx.select().from(websiteRedirects).where(eq(websiteRedirects.fromPath, to!))
      for (const path of paths) {
        if (onward?.toPath === path) {
          skipped.push(path)
          continue
        }
        redirectIds.push((await putRedirect(tx, ctx, { from: path, to: to!, status: 302, source: 'package', note: moduleRedirectNote(plugin) })).id)
      }
      await recordAudit(tx, ctx, { action: 'website.redirects.manage', targetType: 'redirect', summary: `Redirected ${redirectIds.length} item page(s) of the ${plugin} plugin to ${to}`, meta: { plugin, redirectIds, ...(skipped.length ? { skipped } : {}) } })
    })
    requestRebuild(ctx, `Module ${plugin} switched off`)
    return
  }
  const changed = await ctx.db.transaction(async (tx) => {
    await lockRedirects(tx, ctx)
    // Its item pages are back: the redirects made when it was switched off go (decision 0011).
    const removed = await tx.delete(websiteRedirects)
      .where(and(eq(websiteRedirects.source, 'package'), eq(websiteRedirects.note, moduleRedirectNote(plugin))))
      .returning({ id: websiteRedirects.id, fromPath: websiteRedirects.fromPath })
    if (!removed.length) return false
    // Redirects that pointed at those item pages before (re-pointed to keep the set chain-free) point there again.
    const restored = await tx.update(websiteRedirects).set({ toPath: sql`${websiteRedirects.repointedFrom}`, repointedFrom: null })
      .where(inArray(websiteRedirects.repointedFrom, removed.map(row => row.fromPath)))
      .returning({ id: websiteRedirects.id })
    await recordAudit(tx, ctx, { action: 'website.redirects.manage', targetType: 'redirect', summary: `Removed ${removed.length} redirect(s) of the ${plugin} plugin's item pages`, meta: { plugin, redirectIds: removed.map(row => row.id), restoredIds: restored.map(row => row.id) } })
    return true
  })
  if (changed) requestRebuild(ctx, `Module ${plugin} switched on`)
}
