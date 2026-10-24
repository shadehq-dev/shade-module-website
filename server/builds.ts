import { and, count, desc, eq, isNull, lte } from 'drizzle-orm'
import {
  assertCan,
  buildHookRedirectMessage,
  getPluginSettings,
  isShadeError,
  ListQuery,
  OutboundFailure,
  pageOf,
  parseInput,
  pluginFetch,
  recordAudit,
  requestRebuild,
  toIso,
  toIsoOrNull,
  validation,
  type Paginated,
  type RebuildTarget,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import type * as z from 'zod'
import { ReportBuildInput, type Build } from '../shared/builds'
import { websiteBuilds } from './website.sql'

/*
 * The site's builds (decision 0013). Core's rebuild trigger gathers every request for a rebuild into one burst;
 * this plugin's part of each burst (the manifest's `rebuild`) calls the site's build hook, a secret setting of the
 * plugin, and keeps a row per call. The site's builder reports back how the build went (`reportBuild`).
 */

/** The plugin's settings that say where the site is built and previewed. */
export interface SiteAddresses {
  /** Where the site's preview server answers (decision 0013): `<previewUrl>/preview?token=…`. Empty: no live preview. */
  previewUrl: string | null
  /** The site's build hook (Coolify's, or the site runner's `/rebuild`); empty: no automatic rebuilds of the site. */
  buildHookUrl: string | null
}

const clean = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\/+$/, '') : null)

/** The plugin's site addresses (its settings), on a context SHADE made for the plugin. */
export async function siteAddresses(ctx: ServiceContext): Promise<SiteAddresses> {
  const settings = await getPluginSettings(ctx, 'website')
  return { previewUrl: clean(settings.previewUrl), buildHookUrl: typeof settings.buildHookUrl === 'string' && settings.buildHookUrl.trim() ? settings.buildHookUrl.trim() : null }
}

/**
 * A webhook call takes at most 10 seconds; a build still `pending` a minute after it started was cut off (SHADE
 * stopped during the call). It is shown as failed, so the admin stops waiting for it.
 */
const INTERRUPTED_AFTER_MS = 60_000

/** How a call of the site's build hook went: the answer's status only, never the other side's text. */
export interface BuildHookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
}

/**
 * POSTs to the site's build hook through `pluginFetch` (SHADE decision 0008 point 3), under the plugin's `network`
 * capability (`fromSettings: ['buildHookUrl']`): https to the setting's own host, never an address inside the
 * server's network, except the site runner's `/rebuild` (`allowInternal: 'rebuild'`), which lives on that network and
 * may be plain http. A redirect is not followed (a public address could send the call on): the failed build says where
 * it points, scheme and host only, and that the address needs updating (`buildHookRedirectMessage`, the words core's
 * frontends use). 10 seconds. Never throws.
 */
export async function callBuildHook(ctx: ServiceContext, url: string): Promise<BuildHookResult> {
  try {
    const answer = await pluginFetch(ctx, url, { method: 'POST', redirect: 'manual', allowInternal: 'rebuild' })
    if (answer.status >= 300 && answer.status < 400) return { ok: false, status: answer.status, error: buildHookRedirectMessage(answer.headers.get('location'), url) }
    return answer.ok ? { ok: true, status: answer.status, error: null } : { ok: false, status: answer.status, error: `The webhook answered ${answer.status}` }
  } catch (error) {
    // A refusal says why in the capability's words, with the address's scheme and host only (its path holds a token).
    if (isShadeError(error)) return { ok: false, status: null, error: error.message }
    if (error instanceof OutboundFailure && error.reason === 'timeout') return { ok: false, status: null, error: 'The webhook did not answer within 10 seconds' }
    if (error instanceof OutboundFailure && error.reason === 'unresolved') return { ok: false, status: null, error: 'The webhook’s host name was not found' }
    return { ok: false, status: null, error: 'The webhook could not be reached' }
  }
}

/**
 * The plugin's part of a rebuild (the manifest's `rebuild`): without the site's webhook there is nothing of the site to
 * rebuild (no row). Otherwise a `pending` row with the burst's reasons, the webhook POSTed (`callBuildHook`), then
 * `sent` with the answer's status or `failed` with SHADE's own words. Throws after logging a failure, so core reports
 * it.
 */
export function siteRebuild(): RebuildTarget {
  return async (ctx, burst) => {
    const url = (await siteAddresses(ctx)).buildHookUrl
    if (!url) return
    const [row] = await ctx.db.insert(websiteBuilds).values({ reasons: [...burst.reasons], requestedById: burst.requestedById }).returning({ id: websiteBuilds.id })
    const result = await callBuildHook(ctx, url)
    await ctx.db.update(websiteBuilds)
      .set({ ...(result.ok ? { status: 'sent' as const } : { status: 'failed' as const, error: result.error }), responseStatus: result.status, finishedAt: new Date() })
      .where(eq(websiteBuilds.id, row!.id))
    if (!result.ok) throw new Error(result.error ?? 'Build hook failed')
  }
}

/** The site's builds, newest first; an interrupted build reads as failed. Permission: `website.builds.read`. */
export async function listBuilds(ctx: ServiceContext, query: z.input<typeof ListQuery>): Promise<Paginated<Build>> {
  assertCan(ctx.actor, 'website.builds.read')
  const parsed = parseInput(ListQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(websiteBuilds).orderBy(desc(websiteBuilds.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(websiteBuilds)
  ])
  const interrupted = (row: typeof rows[number]) => row.status === 'pending' && Date.now() - row.createdAt.getTime() > INTERRUPTED_AFTER_MS
  return {
    items: rows.map(row => ({
      id: row.id,
      status: interrupted(row) ? 'failed' : row.status,
      reasons: row.reasons,
      responseStatus: row.responseStatus,
      error: interrupted(row) ? 'Interrupted: SHADE stopped during the webhook call' : row.error,
      requestedById: row.requestedById,
      createdAt: toIso(row.createdAt),
      finishedAt: toIsoOrNull(row.finishedAt),
      buildStatus: row.buildStatus ?? null,
      buildError: row.buildError,
      builtAt: toIsoOrNull(row.builtAt)
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/**
 * The builder reports how a build went (the site runner, with the site's build token): every sent build from before
 * the build started, not yet reported, gets the outcome. That is what "Site up to date" in the admin waits for.
 * - Permission: `build.report`, which only a build token gets: not a read token, not a signed-in user.
 * - Audit `build.report` with the outcome and how many builds it settled.
 */
export async function reportBuild(ctx: ServiceContext, input: z.input<typeof ReportBuildInput>): Promise<{ builds: number }> {
  assertCan(ctx.actor, 'build.report')
  const { ok, error, startedAt } = parseInput(ReportBuildInput, input)
  const buildError = ok ? null : (error ?? 'The build failed')
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.update(websiteBuilds)
      .set({ buildStatus: ok ? 'succeeded' : 'failed', buildError, builtAt: new Date() })
      .where(and(eq(websiteBuilds.status, 'sent'), isNull(websiteBuilds.buildStatus), lte(websiteBuilds.createdAt, new Date(startedAt))))
      .returning({ id: websiteBuilds.id })
    const settled = `${rows.length} build${rows.length === 1 ? '' : 's'}`
    await recordAudit(tx, ctx, {
      action: 'build.report',
      targetType: 'build',
      summary: ok ? `Build succeeded (${settled})` : `Build failed: ${buildError!.slice(0, 200)} (${settled})`,
      meta: { ok, startedAt, builds: rows.map(row => row.id) }
    })
    return { builds: rows.length }
  })
}

/**
 * Manual "Rebuild now".
 * - Permission: `website.builds.trigger`. VALIDATION "No build hook configured" without the site's webhook.
 * - Asks for a rebuild and fires it at once. Audit `website.builds.trigger`.
 */
export async function rebuildNow(ctx: ServiceContext): Promise<void> {
  assertCan(ctx.actor, 'website.builds.trigger')
  if (!(await siteAddresses(ctx)).buildHookUrl) throw validation('No build hook configured', [{ path: 'buildHookUrl', message: 'Add the site\'s build hook in the plugin\'s settings first' }])
  await recordAudit(ctx.db, ctx, { action: 'website.builds.trigger', targetType: 'build', summary: 'Asked for a rebuild of the site' })
  requestRebuild(ctx, 'manual rebuild')
  await ctx.rebuild.flush()
}
