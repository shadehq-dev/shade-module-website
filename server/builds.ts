import {
  assertCan,
  callBuildHook,
  inTransaction,
  listBuildHooks,
  purgeSiteCaches,
  recordAudit,
  reportBuildHooks,
  requestRebuild,
  validation,
  type ListQuery,
  type Paginated,
  type RebuildTarget,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import type * as z from 'zod'
import type { Build, ReportBuildInput } from '../shared/builds.ts'
import { rebuildPortOf } from './ports.ts'
import { siteAddresses } from './settings.ts'

/*
 * The site's builds (decision website:0001). Core's rebuild trigger gathers every request for a rebuild into one burst;
 * this module's part of each burst (the manifest's `rebuild`) calls the site's build hook, a secret setting of the
 * module, on core's one build-hook path (`callBuildHook`): each call is kept in core's delivery log of build hooks,
 * beside the frontends' calls, swept and purged there. The site's builder reports back how the build went
 * (`reportBuild`).
 */

/**
 * The module's part of a rebuild (the manifest's `rebuild`): without the site's webhook there is nothing of the site to
 * rebuild (no call). Otherwise the build hook is called through `moduleFetch` (`callBuildHook`: https to the setting's
 * own host, or the site runner's internal `/rebuild`; a redirect is never followed and says where it points), kept as
 * one of the site's builds with the burst's reasons. Throws after a failure, so core reports it.
 */
export function siteRebuild(): RebuildTarget {
  return async (ctx, burst) => {
    const url = (await siteAddresses(ctx)).buildHookUrl
    if (!url) return
    const result = await callBuildHook(ctx, url, burst)
    if (!result.ok) throw new Error(result.error ?? 'Build hook failed')
  }
}

/** The site's builds, newest first: the module's calls of its build hook. Permission: `website.builds.read`. */
export async function listBuilds(ctx: ServiceContext, query: z.input<typeof ListQuery>): Promise<Paginated<Build>> {
  assertCan(ctx.actor, 'website.builds.read')
  return listBuildHooks(ctx, query)
}

/**
 * The builder reports how a build went (the site runner, with the site's build token): every pending or sent build
 * from before the build started, not yet reported, gets the outcome (pending too: a fast builder reports before the
 * hook call's answer is written). That is what "Site up to date" in the admin waits for.
 * - Permission: `build.report`, which only a build token gets: not a read token, not a signed-in user.
 * - Audit `build.report` with the outcome and how many builds it settled.
 * - A build that `succeeded` purges the caches in front of the site (SHADE decision 0016 point 11.2): only then, since
 *   purging earlier would let the CDN fetch the old pages again. A failed build purges nothing.
 */
export async function reportBuild(ctx: ServiceContext, input: z.input<typeof ReportBuildInput>): Promise<{ builds: number }> {
  const result = await reportBuildHooks(ctx, input)
  if (input.ok) await purgeSiteCaches(ctx)
  return result
}

/**
 * Manual "Rebuild now".
 * - Permission: `website.builds.trigger`. VALIDATION "No build hook configured" without the site's webhook.
 * - Asks for a rebuild and fires it at once. Audit `website.builds.trigger`.
 */
export async function rebuildNow(ctx: ServiceContext): Promise<void> {
  assertCan(ctx.actor, 'website.builds.trigger')
  if (!(await siteAddresses(ctx)).buildHookUrl) throw validation('No build hook configured', [{ path: 'buildHookUrl', message: 'Add the site\'s build hook in the plugin\'s settings first' }])
  await inTransaction(ctx, inTx => recordAudit(inTx.db, ctx, { action: 'website.builds.trigger', targetType: 'build', summary: 'Asked for a rebuild of the site' }))
  requestRebuild(ctx, 'manual rebuild')
  // RS10f: the kernel's context names no module; the trigger is the port registered with the kernel, read on the
  // module's context (the delivery module's front door reads the same port).
  await rebuildPortOf(ctx).flush()
}
