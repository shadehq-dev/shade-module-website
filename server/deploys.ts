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
import { ReportBuildInput, type Deploy } from '../shared/deploys'
import { websiteDeploys } from './website.sql'

/*
 * The site's deploys (decision 0013). Core's deploy trigger gathers every request for a rebuild into one burst;
 * this plugin's part of each burst (the manifest's `rebuild`) calls the site's deploy webhook, a secret setting of the
 * plugin, and keeps a row per call. The site's builder reports back how the build went (`reportBuild`).
 */

/** The plugin's settings that say where the site is built and previewed. */
export interface SiteAddresses {
  /** Where the site's preview server answers (decision 0013): `<previewUrl>/preview?token=…`. Empty: no live preview. */
  previewUrl: string | null
  /** The site's deploy webhook (Coolify's, or the site runner's `/rebuild`); empty: no automatic rebuilds of the site. */
  deployWebhookUrl: string | null
}

const clean = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\/+$/, '') : null)

/** The plugin's site addresses (its settings), on a context SHADE made for the plugin. */
export async function siteAddresses(ctx: ServiceContext): Promise<SiteAddresses> {
  const settings = await getPluginSettings(ctx, 'website')
  return { previewUrl: clean(settings.previewUrl), deployWebhookUrl: typeof settings.deployWebhookUrl === 'string' && settings.deployWebhookUrl.trim() ? settings.deployWebhookUrl.trim() : null }
}

/**
 * A webhook call takes at most 10 seconds; a deploy still `pending` a minute after it started was cut off (SHADE
 * stopped during the call). It is shown as failed, so the admin stops waiting for it.
 */
const INTERRUPTED_AFTER_MS = 60_000

/** How a call of the site's deploy webhook went: the answer's status only, never the other side's text. */
export interface BuildHookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
}

/**
 * POSTs to the site's deploy webhook through `pluginFetch` (SHADE decision 0008 point 3), under the plugin's `network`
 * capability (`fromSettings: ['deployWebhookUrl']`): https to the setting's own host, never an address inside the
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
    const url = (await siteAddresses(ctx)).deployWebhookUrl
    if (!url) return
    const [row] = await ctx.db.insert(websiteDeploys).values({ reasons: [...burst.reasons], requestedById: burst.requestedById }).returning({ id: websiteDeploys.id })
    const result = await callBuildHook(ctx, url)
    await ctx.db.update(websiteDeploys)
      .set({ ...(result.ok ? { status: 'sent' as const } : { status: 'failed' as const, error: result.error }), responseStatus: result.status, finishedAt: new Date() })
      .where(eq(websiteDeploys.id, row!.id))
    if (!result.ok) throw new Error(result.error ?? 'Deploy webhook failed')
  }
}

/** Deploy log, newest first; an interrupted deploy reads as failed. Permission: `website.deploys.read`. */
export async function listDeploys(ctx: ServiceContext, query: z.input<typeof ListQuery>): Promise<Paginated<Deploy>> {
  assertCan(ctx.actor, 'website.deploys.read')
  const parsed = parseInput(ListQuery, query)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(websiteDeploys).orderBy(desc(websiteDeploys.createdAt)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(websiteDeploys)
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
 * The builder reports how a build went (the site runner, with the site's build token): every sent deploy from before
 * the build started, not yet reported, gets the outcome. That is what "Site up to date" in the admin waits for.
 * - Permission: `deploy.report`, which only a build token gets: not a read token, not a signed-in user.
 * - Audit `deploy.report` with the outcome and how many deploys it settled.
 */
export async function reportBuild(ctx: ServiceContext, input: z.input<typeof ReportBuildInput>): Promise<{ deploys: number }> {
  assertCan(ctx.actor, 'deploy.report')
  const { ok, error, startedAt } = parseInput(ReportBuildInput, input)
  const buildError = ok ? null : (error ?? 'The build failed')
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.update(websiteDeploys)
      .set({ buildStatus: ok ? 'succeeded' : 'failed', buildError, builtAt: new Date() })
      .where(and(eq(websiteDeploys.status, 'sent'), isNull(websiteDeploys.buildStatus), lte(websiteDeploys.createdAt, new Date(startedAt))))
      .returning({ id: websiteDeploys.id })
    const settled = `${rows.length} deploy${rows.length === 1 ? '' : 's'}`
    await recordAudit(tx, ctx, {
      action: 'deploy.report',
      targetType: 'deploy',
      summary: ok ? `Build succeeded (${settled})` : `Build failed: ${buildError!.slice(0, 200)} (${settled})`,
      meta: { ok, startedAt, deploys: rows.map(row => row.id) }
    })
    return { deploys: rows.length }
  })
}

/**
 * Manual "Deploy now".
 * - Permission: `website.deploys.trigger`. VALIDATION "No deploy webhook configured" without the site's webhook.
 * - Asks for a rebuild and fires it at once. Audit `website.deploys.trigger`.
 */
export async function requestDeploy(ctx: ServiceContext): Promise<void> {
  assertCan(ctx.actor, 'website.deploys.trigger')
  if (!(await siteAddresses(ctx)).deployWebhookUrl) throw validation('No deploy webhook configured', [{ path: 'deployWebhookUrl', message: 'Add the site\'s deploy webhook in the plugin\'s settings first' }])
  await recordAudit(ctx.db, ctx, { action: 'website.deploys.trigger', targetType: 'deploy', summary: 'Requested a deploy of the site' })
  requestRebuild(ctx, 'manual deploy')
  await ctx.deploy.flush()
}
