import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listAudit, runQueuedJobs, stubPluginNetwork, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { eq } from 'drizzle-orm'
import { listBuilds, reportBuild, rebuildNow, siteRebuild, sweepInterruptedBuilds } from '../../server/builds.ts'
import website from '../../plugin.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { websiteBuilds } from '../../server/website.sql.ts'

/*
 * The site's builds (decision 0013): the plugin's part of every rebuild calls the site's build hook (a secret
 * setting) through `pluginFetch` and keeps the log; the builder reports back. Moved from core's
 * publishing/server/frontends.test.ts. The network is a stand-in (`stubPluginNetwork`): nothing leaves the machine.
 */
describe.skipIf(!TEST_DATABASE_URL)('the site\'s builds', () => {
  let site: WebsiteTest
  let calls: string[]
  let answer: number
  /** The answer's `Location`, for a redirect; none when null. */
  let location: string | null
  let restore = () => {}
  /** Where host names resolve: a public address unless a test says otherwise. */
  let addresses = ['8.8.8.8']

  beforeEach(async () => {
    site = await websiteTest()
    calls = []
    answer = 200
    location = null
    addresses = ['8.8.8.8']
    restore = stubPluginNetwork({
      resolve: async () => addresses,
      send: async (url) => {
        calls.push(url.href)
        return new Response(null, { status: answer, headers: location === null ? {} : { location } })
      }
    })
  })
  afterEach(async () => {
    restore()
    await site.drop()
  })

  /** The site's build hook, as an admin sets it on the Plugins screen (encrypted). */
  const webhook = async (url: string | null) => {
    const sealed = url ? site.ctx().vault!.seal(url) : null
    await site.test.db.update(tables.plugins).set({ secrets: sealed ? { buildHookUrl: sealed } : {} } as never)
  }

  it('calls the site\'s webhook once per rebuild, logged, and does nothing without one', async () => {
    const rebuild = siteRebuild()
    await rebuild(site.ctx(), { reasons: ['no webhook yet'], requestedById: null })
    expect(calls).toEqual([])
    expect(await site.test.db.select().from(websiteBuilds)).toEqual([])

    await webhook('https://deploy.example/hook')
    await rebuild(site.ctx(), { reasons: ['publish page "about"', 'publish page "home"'], requestedById: null })
    expect(calls).toEqual(['https://deploy.example/hook'])
    const [row] = await site.test.db.select().from(websiteBuilds)
    expect(row).toMatchObject({ status: 'sent', responseStatus: 200, reasons: ['publish page "about"', 'publish page "home"'] })
    expect(row!.finishedAt).not.toBeNull()

    // A failure is logged, and thrown so core reports it.
    answer = 500
    await expect(rebuild(site.ctx(), { reasons: ['publish'], requestedById: null })).rejects.toThrow()
    expect((await site.test.db.select().from(websiteBuilds)).find(build => build.reasons[0] === 'publish')).toMatchObject({ status: 'failed', responseStatus: 500 })
  })

  it('calls an internal address only for the site runner\'s /rebuild', async () => {
    const rebuild = siteRebuild()
    addresses = ['172.18.0.4']
    await webhook('http://shade-site:8081/rebuild?token=geheim')
    await rebuild(site.ctx(), { reasons: ['publish'], requestedById: null })
    expect(calls).toEqual(['http://shade-site:8081/rebuild?token=geheim'])

    // Any other path into the server's own network is refused, and logged as a failed build.
    await webhook('http://shade-api:4000/api/users')
    await expect(rebuild(site.ctx(), { reasons: ['publish again'], requestedById: null })).rejects.toThrow()
    expect(calls).toHaveLength(1)
    const rows = await site.test.db.select().from(websiteBuilds)
    expect(rows.find(row => row.reasons[0] === 'publish again')).toMatchObject({ status: 'failed', error: 'The website plugin does not have the network capability for http://shade-api:4000 (https only)' })
    // Over https too: the address is inside the server's network.
    await webhook('https://shade-api:4000/api/users')
    await expect(rebuild(site.ctx(), { reasons: ['and again'], requestedById: null })).rejects.toThrow()
    expect((await site.test.db.select().from(websiteBuilds)).find(row => row.reasons[0] === 'and again')).toMatchObject({ status: 'failed', error: "The website plugin does not have the network capability for https://shade-api:4000 (it points into the server's own network)" })
    expect(calls).toHaveLength(1)
  })

  it('fails a build on a 301, 302 or 307, saying the scheme and host it points to and to update the address, never its path or query', async () => {
    const rebuild = siteRebuild()
    await webhook('https://deploy.example/hook/secret-token')
    location = 'https://api.vercel.com/v1/integrations/deploy/prj_secret?buildCache=false&token=abc'
    for (const status of [301, 302, 307]) {
      answer = status
      await expect(rebuild(site.ctx(), { reasons: [`moved ${status}`], requestedById: null })).rejects.toThrow('The build hook answered with a redirect to https://api.vercel.com. Update the build hook address to the new one.')
      const row = (await site.test.db.select().from(websiteBuilds)).find(build => build.reasons[0] === `moved ${status}`)
      expect(row, String(status)).toMatchObject({ status: 'failed', responseStatus: status, error: 'The build hook answered with a redirect to https://api.vercel.com. Update the build hook address to the new one.' })
      expect(row!.error).not.toMatch(/prj_secret|token=|buildCache|\/v1/)
    }
    // Never followed: only the build hook itself was called.
    expect(calls).toEqual(['https://deploy.example/hook/secret-token', 'https://deploy.example/hook/secret-token', 'https://deploy.example/hook/secret-token'])
    // The builds show the same words.
    expect((await listBuilds(site.ctx('admin'), {})).items.filter(build => build.reasons[0]?.startsWith('moved')).map(build => build.error))
      .toEqual(Array(3).fill('The build hook answered with a redirect to https://api.vercel.com. Update the build hook address to the new one.'))
  })

  it('says only "a redirect" when the answer has no Location it can read, and resolves a relative one against the hook', async () => {
    const rebuild = siteRebuild()
    await webhook('https://deploy.example/hook/secret-token')
    answer = 302
    const nowhere = 'The build hook answered with a redirect. Update the build hook address to the new one.'
    for (const [name, to] of [['none', null], ['unreadable', 'http://[unclosed/path']] as const) {
      location = to
      await expect(rebuild(site.ctx(), { reasons: [name], requestedById: null })).rejects.toThrow(nowhere)
      expect((await site.test.db.select().from(websiteBuilds)).find(build => build.reasons[0] === name)).toMatchObject({ status: 'failed', error: nowhere })
    }
    location = '/moved/secret?token=abc'
    await expect(rebuild(site.ctx(), { reasons: ['relative'], requestedById: null })).rejects.toThrow('The build hook answered with a redirect to https://deploy.example. Update the build hook address to the new one.')
  })

  it('rebuilds on request, for roles that may', async () => {
    await expect(rebuildNow(site.ctx('admin'))).rejects.toMatchObject({ code: 'VALIDATION' })
    await webhook('https://deploy.example/hook')
    await expect(rebuildNow(site.ctx('ai'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await rebuildNow(site.ctx('editor'))
    expect(site.rebuilds).toEqual(['website: manual rebuild'])
  })

  it('records the build report on the builds sent before the build started', async () => {
    // The site runner's build token: reads, and reports builds.
    const ctx = (role: 'admin' | 'editor' | 'ai' | null, credential: 'build' | 'read' | 'session' = 'build'): ServiceContext => site.ctx(role, {
      actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'Site build', ...(credential === 'build' ? { token: { kind: 'build' as const, actions: [] } } : credential !== 'session' ? { token: { kind: 'read' as const, actions: [] } } : {}) } : null,
      via: 'api'
    })
    const at = (minutes: number) => new Date(Date.UTC(2026, 9, 11, 10, minutes))
    await site.test.db.insert(websiteBuilds).values([
      { status: 'sent', reasons: ['early'], createdAt: at(0) },
      { status: 'failed', reasons: ['webhook down'], createdAt: at(1) },
      { status: 'sent', reasons: ['during the build'], createdAt: at(5) }
    ])
    await expect(reportBuild(ctx('ai'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(reportBuild(ctx(null), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // A plain read token or a signed-in admin may not report a build.
    await expect(reportBuild(ctx('admin', 'read'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(reportBuild(ctx('admin', 'session'), { ok: true, startedAt: at(2).toISOString() })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // The build started at 10:02 settles the first one only; a build hook call that failed was never sent.
    expect(await reportBuild(ctx('editor'), { ok: false, error: 'astro build exited with 1', startedAt: at(2).toISOString() })).toEqual({ builds: 1 })
    const items = (await listBuilds(site.ctx('admin'), { page: 1, perPage: 5 })).items
    expect(items.map(item => [item.reasons[0], item.buildStatus, item.buildError])).toEqual([
      ['during the build', null, null],
      ['webhook down', null, null],
      ['early', 'failed', 'astro build exited with 1']
    ])
    // The next build takes the rest; reports never overwrite an earlier outcome.
    expect(await reportBuild(ctx('editor'), { ok: true, startedAt: at(6).toISOString() })).toEqual({ builds: 1 })
    const after = (await listBuilds(site.ctx('admin'), { page: 1, perPage: 5 })).items
    expect(after.map(item => item.buildStatus)).toEqual(['succeeded', null, 'failed'])
    const audit = (await listAudit(site.ctx('admin'), { search: 'Build' })).items
    expect(audit.map(entry => entry.summary).sort()).toEqual(['Build failed: astro build exited with 1 (1 build)', 'Build succeeded (1 build)'])
  })

  it('purges the caches in front of the site after a build that succeeded, never after one that failed (decision 0017 point 11.2)', async () => {
    const builder = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Site build', token: { kind: 'build' as const, actions: [] } }, via: 'api' })
    const [target] = await site.test.db.insert(tables.purgeTargets).values({ name: 'Site CDN', fronts: 'site', driver: 'cloudflare', zoneId: '0123456789abcdef0123456789abcdef', tokenSealed: site.ctx().vault!.seal('cf-token-only-cache-purge-0123456789') }).returning()
    const waiting = async () => (await site.test.db.select().from(tables.purgeTargets).where(eq(tables.purgeTargets.id, target!.id)))[0]!.pending
    const jobs = async () => (await site.test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'publishing.purge'))).length

    await reportBuild(builder, { ok: false, error: 'astro build exited with 1', startedAt: new Date().toISOString() })
    await runQueuedJobs(site.ctx())
    expect(await waiting()).toBeNull()
    expect(await jobs()).toBe(0)
    // A build that succeeded is the event publishing.build.succeeded, which the purge hears on the worker (decision 0051).
    await reportBuild(builder, { ok: true, startedAt: new Date().toISOString() })
    await runQueuedJobs(site.ctx())
    expect(await waiting()).toEqual({ everything: true })
    expect(await jobs()).toBe(1)
  })

  it('keeps a report that arrives before the build is marked sent, and marks sent only a build still pending', async () => {
    const builder = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Site build', token: { kind: 'build' as const, actions: [] } }, via: 'api' })
    await webhook('https://deploy.example/hook')
    restore()
    // A fast builder: it reports while the hook call is still unanswered.
    restore = stubPluginNetwork({
      resolve: async () => addresses,
      send: async () => {
        expect(await reportBuild(builder, { ok: true, startedAt: new Date(Date.now() + 1000).toISOString() })).toEqual({ builds: 1 })
        return new Response(null, { status: 200 })
      }
    })
    await siteRebuild()(site.ctx(), { reasons: ['fast builder'], requestedById: null })
    const [row] = await site.test.db.select().from(websiteBuilds)
    expect(row).toMatchObject({ status: 'sent', buildStatus: 'succeeded', responseStatus: 200 })

    // A build the sweep already settled is not marked sent by a late answer.
    restore()
    restore = stubPluginNetwork({
      resolve: async () => addresses,
      send: async () => {
        await site.test.db.update(websiteBuilds).set({ createdAt: new Date(Date.now() - 5 * 60_000) }).where(eq(websiteBuilds.reasons, ['slow answer']))
        expect(await sweepInterruptedBuilds(site.ctx())).toBe(1)
        return new Response(null, { status: 200 })
      }
    })
    await siteRebuild()(site.ctx(), { reasons: ['slow answer'], requestedById: null })
    expect((await site.test.db.select().from(websiteBuilds)).find(build => build.reasons[0] === 'slow answer')).toMatchObject({ status: 'failed', error: 'Interrupted: SHADE stopped during the webhook call' })
  })

  it('sweeps only the builds cut off during their webhook call', async () => {
    await site.test.db.insert(websiteBuilds).values([
      // A second apart, so the newest-first list has one order.
      { status: 'pending', reasons: ['before a restart'], createdAt: new Date(Date.now() - 5 * 60_000 - 2000) },
      { status: 'pending', reasons: ['under way'], createdAt: new Date() },
      { status: 'sent', reasons: ['old, sent'], createdAt: new Date(Date.now() - 5 * 60_000 - 1000) },
      { status: 'failed', reasons: ['old, failed'], error: 'The webhook answered 500', createdAt: new Date(Date.now() - 5 * 60_000) }
    ])
    expect(await sweepInterruptedBuilds(site.ctx())).toBe(1)
    expect(await sweepInterruptedBuilds(site.ctx())).toBe(0)
    const items = (await listBuilds(site.ctx('editor'), { page: 1, perPage: 5 })).items
    expect(items.map(item => [item.reasons[0], item.status, item.error])).toEqual([
      ['under way', 'pending', null],
      ['old, failed', 'failed', 'The webhook answered 500'],
      ['old, sent', 'sent', null],
      ['before a restart', 'failed', 'Interrupted: SHADE stopped during the webhook call']
    ])
  })

  it('keeps the builds of the retention period, and always the newest one', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)
    await site.test.db.insert(websiteBuilds).values([
      { status: 'sent', reasons: ['a year ago'], createdAt: daysAgo(365) },
      { status: 'failed', reasons: ['four months ago'], error: 'The webhook answered 500', createdAt: daysAgo(120) },
      { status: 'sent', reasons: ['last month'], createdAt: daysAgo(30) }
    ])
    const builds = website.retention!.find(rule => rule.key === 'builds')!
    expect(builds).toMatchObject({ defaultDays: 90, minDays: 7 })
    expect(await builds.purge!(site.test.db, daysAgo(90), new Date())).toBe(2)
    expect((await site.test.db.select().from(websiteBuilds)).map(row => row.reasons[0])).toEqual(['last month'])
    // A site not rebuilt for longer than the period still shows its last build.
    expect(await builds.purge!(site.test.db, new Date(), new Date())).toBe(0)
    expect(await site.test.db.$count(websiteBuilds)).toBe(1)
  })
})
