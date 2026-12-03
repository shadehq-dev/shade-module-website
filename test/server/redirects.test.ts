import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry as publishNow, runQueuedJobs, tables } from '@shadestack/plugin-sdk/testing'
import { actAsPlugin, SYSTEM_ACTOR_ID, deleteEntry as deleteNow, getEntry, isSitePath, saveEntry, unpublishEntry as unpublishNow, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../../shared/collections.ts'
import { createRedirect, deleteRedirect, followMoves, followPluginSwitch, listPublicRedirects, listRedirects } from '../../server/redirects.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { websiteRedirects } from '../../server/website.sql.ts'

// SHADE follows moved addresses as a durable subscriber of the publish, unpublish and delete events, and the plugin hears the
// moves the same way (decision 0014): on the worker, after the change. These run the deliveries as the worker would,
// round after round while one writes more, so the redirects follow at once.
const deliver = async (ctx: ServiceContext) => {
  for (let round = 0; round < 5 && (await runQueuedJobs(ctx)).length; round++);
}
const publishEntry: typeof publishNow = async (...args) => {
  const published = await publishNow(...args)
  await deliver(args[0])
  return published
}
const unpublishEntry: typeof unpublishNow = async (...args) => {
  const unpublished = await unpublishNow(...args)
  await deliver(args[0])
  return unpublished
}
const deleteEntry: typeof deleteNow = async (...args) => {
  await deleteNow(...args)
  await deliver(args[0])
}

/*
 * Redirects (decision website:0001): kept by hand, following core's moves of addresses (`paths.addresses.moved`) and the
 * plugin switch (`plugins.plugin.switched`). Moved from core's redirects/server/redirects.test.ts and paths.test.ts.
 */
describe('redirects', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest({ settings: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
  })
  afterEach(async () => {
    await site.drop()
  })

  const context = (role: 'admin' | 'editor' | 'ai' = 'admin'): ServiceContext => site.ctx(role)
  /** The build's read token, as the plugin: its list of redirects is the plugin's own code. */
  const reader = (): ServiceContext => site.ctx('admin', { via: 'api', actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', token: { kind: 'read', actions: [] } } })
  const paths = async () => (await listPublicRedirects(reader())).map(redirect => `${redirect.from} → ${redirect.to}`)
  const sorted = async () => (await paths()).sort()
  const latest = async (collection: string, id: string) => (await getEntry(context(), collection, id)).meta.latestVersionId

  async function page(title: string, slug: string) {
    const created = await createEntry(context(), PAGES, { data: { title, slug, content: { version: 2, nodes: [] } } })
    await publishEntry(context(), PAGES, created.id, {})
    return created
  }
  async function rename(id: string, data: Record<string, unknown>, locale?: string) {
    const current = await getEntry(context(), PAGES, id)
    await saveEntry(context(), PAGES, id, { data: locale ? data : { ...current.data, ...data }, baseVersionId: current.meta.latestVersionId, ...(locale ? { locale } : {}) })
    await publishEntry(context(), PAGES, id, {})
  }

  it('adds, lists and removes redirects, normalising paths', async () => {
    const created = await createRedirect(context('editor'), { from: '/oud/', to: '/nieuw' })
    expect(created).toMatchObject({ from: '/oud', to: '/nieuw', status: 301, source: 'manual' })
    await createRedirect(context(), { from: '/actie', to: 'https://example.org/actie', status: 302 })
    expect((await listRedirects(context(), { search: 'actie' })).items).toMatchObject([{ from: '/actie', status: 302 }])
    expect(site.rebuilds).toEqual(['website: Redirect /oud', 'website: Redirect /actie'])

    await expect(createRedirect(context(), { from: 'zonder-slash', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createRedirect(context(), { from: '/a?b=1', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Written as visitors see it: a `%` code would break the site build.
    await expect(createRedirect(context(), { from: '/50%25-korting', to: '/x' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await createRedirect(context(), { from: '/café', to: '/x' })).toMatchObject({ from: '/café' })
    await expect(createRedirect(context(), { from: '/zelf', to: '/zelf' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createRedirect(context('ai'), { from: '/x', to: '/y' })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await deleteRedirect(context(), created.id)
    expect(await paths()).toEqual(['/actie → https://example.org/actie', '/café → /x'])
    // Bounded (mess review 4e): past its limit the build's list refuses rather than leave redirects out.
    expect(await listPublicRedirects(reader(), 2)).toHaveLength(2)
    await expect(listPublicRedirects(reader(), 1)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('never makes chains or loops', async () => {
    await createRedirect(context(), { from: '/a', to: '/b' })
    await createRedirect(context(), { from: '/b', to: '/c' })
    expect(await paths()).toEqual(['/a → /c', '/b → /c'])
    await createRedirect(context(), { from: '/z', to: '/a' })
    expect(await paths()).toContain('/z → /c')
    await expect(createRedirect(context(), { from: '/c', to: '/b' })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('redirects the old path of a renamed page, and clears a redirect where a page now lives', async () => {
    const about = await page('Over ons', 'over-ons')
    expect(await paths()).toEqual([])

    await rename(about.id, { slug: 'wie-we-zijn' })
    // In every language: the English page follows the default slug while it has none of its own.
    expect((await listRedirects(context(), { search: '/over-ons' })).items.map(redirect => [redirect.from, redirect.to, redirect.source]).sort()).toEqual([['/en/over-ons', '/en/wie-we-zijn', 'page'], ['/over-ons', '/wie-we-zijn', 'page']])

    // Renaming back: the page lives at /over-ons again, which keeps no redirect.
    await rename(about.id, { slug: 'over-ons' })
    expect(await sorted()).toEqual(['/en/wie-we-zijn → /en/over-ons', '/wie-we-zijn → /over-ons'])
  })

  it('redirects a translated slug that changed, in its language', async () => {
    const about = await createEntry(context(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    await rename(about.id, { title: 'About us', slug: 'about-us' }, 'en')
    expect(await sorted()).toEqual([])
    await rename(about.id, { slug: 'about' }, 'en')
    expect(await sorted()).toEqual(['/en/about-us → /en/about'])
    // Back again: the path is a page again, and the redirect turns around without a chain.
    await rename(about.id, { slug: 'about-us' }, 'en')
    expect(await sorted()).toEqual(['/en/about → /en/about-us'])
  })

  it('redirects posts whose slug or address changed, also when republished later', async () => {
    const template = await createEntry(context(), PAGES, { data: { title: 'Bericht', slug: 'sjabloon', templateFor: POSTS, itemPath: 'nieuws', content: { version: 2, nodes: [] } } })
    await publishEntry(context(), PAGES, template.id, {})
    const post = await createEntry(context(), POSTS, { data: { title: 'Open dag', slug: 'open-dag' } })
    await publishEntry(context(), POSTS, post.id, {})
    const republish = async (data: Record<string, unknown>) => {
      await saveEntry(context(), POSTS, post.id, { data, baseVersionId: await latest(POSTS, post.id) })
      await publishEntry(context(), POSTS, post.id, {})
    }

    await republish({ title: 'Open dag', slug: 'open-dag-2026' })
    expect(await sorted()).toEqual(['/en/nieuws/open-dag → /en/nieuws/open-dag-2026', '/nieuws/open-dag → /nieuws/open-dag-2026'])
    expect((await site.test.owner.select().from(websiteRedirects)).map(row => row.source)).toEqual(['item', 'item'])

    // The template's address changes: every post follows, earlier redirects point at the new address.
    await rename(template.id, { itemPath: 'blog' })
    expect(await sorted()).toContain('/nieuws/open-dag → /blog/open-dag-2026')
    expect(await sorted()).toContain('/nieuws/open-dag-2026 → /blog/open-dag-2026')

    // Offline, then back under another slug.
    await unpublishEntry(context(), POSTS, post.id)
    await republish({ title: 'Open dag', slug: 'opendag' })
    expect(await sorted()).toContain('/blog/open-dag-2026 → /blog/opendag')
  })

  it('refuses a hand-made redirect from the path of a published page', async () => {
    const contact = await page('Contact', 'contact')
    await expect(createRedirect(context(), { from: '/contact', to: '/elders' })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'from' }] })
    // Unpublished, the path is free again.
    await unpublishEntry(context(), PAGES, contact.id)
    expect(await createRedirect(context(), { from: '/contact', to: '/elders' })).toMatchObject({ from: '/contact' })
  })

  it('flags redirects whose target has no published page, and keeps them (decision website:0001)', async () => {
    const fresh = await page('Nieuw', 'nieuw')
    await createRedirect(context(), { from: '/oud', to: '/nieuw' })
    await createRedirect(context(), { from: '/typfout', to: '/bestaat-niet' })
    await createRedirect(context(), { from: '/extern', to: 'https://example.org/' })
    await createRedirect(context(), { from: '/mijn-account', to: '/account' })
    const offline = async () => Object.fromEntries((await listRedirects(context(), {})).items.map(redirect => [redirect.from, redirect.targetOffline]))
    expect(await offline()).toEqual({ '/oud': false, '/typfout': true, '/extern': false, '/mijn-account': false })

    await unpublishEntry(context(), PAGES, fresh.id)
    expect(await offline()).toMatchObject({ '/oud': true })
    expect(await paths()).toContain('/oud → /nieuw')
  })

  it('knows the site\'s addresses, and forgets where a deleted page was public', async () => {
    expect(await isSitePath(site.ctx().db, '/made-up')).toBe(true)
    const gone = await page('Weg', 'weg')
    expect(await isSitePath(site.ctx().db, '/weg')).toBe(true)
    expect(await isSitePath(site.ctx().db, '/made-up')).toBe(false)
    const keys = async () => (await site.test.owner.select().from(tables.publicPaths)).map(row => row.key)
    expect(await keys()).toContain(`${gone.id}:nl`)
    await unpublishEntry(context(), PAGES, gone.id)
    await deleteEntry(context(), PAGES, gone.id)
    expect(await keys()).not.toContain(`${gone.id}:nl`)
  })

  // Decision website:0001: plugin-manager → redirects became an event the plugin hears (`plugins.plugin.switched`).
  it('redirects a switched-off plugin\'s item pages while it is off, and puts everything back when it is on', async () => {
    await createRedirect(context(), { from: '/oude-mok', to: '/winkel/mok' })
    await followPluginSwitch(context(), { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: ['/winkel/mok', '/en/shop/mug', '/winkel'] })
    expect(await sorted()).toEqual(['/en/shop/mug → /winkel', '/oude-mok → /winkel', '/winkel/mok → /winkel'])
    expect((await site.test.owner.select().from(websiteRedirects)).filter(row => row.source === 'plugin')).toHaveLength(2)

    // Switched on: its redirects go, and the earlier one points at the item page again.
    await followPluginSwitch(context(), { plugin: 'shop', enabled: true, redirectItemsTo: null, itemPaths: [] })
    expect(await sorted()).toEqual(['/oude-mok → /winkel/mok'])
    // Without a target nothing is redirected.
    await followPluginSwitch(context(), { plugin: 'shop', enabled: false, redirectItemsTo: null, itemPaths: ['/winkel/mok'] })
    expect(await sorted()).toEqual(['/oude-mok → /winkel/mok'])
  })

  // SHADE delivers the event on the worker as the plugin itself, never as the admin who switched (decision 0014): its
  // `uses` carry what it does there, asking for a rebuild among it.
  it('follows a switch and moved pages as the plugin itself, with a rebuild in its own name', async () => {
    const asWebsite = actAsPlugin(context())
    site.rebuilds.length = 0
    await followPluginSwitch(asWebsite, { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: ['/winkel/mok'] })
    expect(await sorted()).toEqual(['/winkel/mok → /winkel'])
    await followMoves(asWebsite, [{ collection: PAGES, id: '6d7f9a10-0000-4000-8000-000000000001', locale: 'nl', title: 'Over', from: '/over', to: '/over-ons' }], ['/over-ons'])
    expect(await sorted()).toEqual(['/over → /over-ons', '/winkel/mok → /winkel'])
    expect(site.rebuilds).toEqual(['website: Plugin shop switched off', 'website: Redirects for moved pages'])
  })

  it('keeps a redirect an admin edited while the plugin was off', async () => {
    await createRedirect(context(), { from: '/oude-mok', to: '/winkel/mok' })
    await followPluginSwitch(context(), { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: ['/winkel/mok'] })
    await createRedirect(context(), { from: '/oude-mok', to: '/zomer' })
    await followPluginSwitch(context(), { plugin: 'shop', enabled: true, redirectItemsTo: null, itemPaths: [] })
    expect(await sorted()).toEqual(['/oude-mok → /zomer'])
  })

  it('redirects the other item pages when the target already redirects to one of them', async () => {
    await createRedirect(context(), { from: '/winkel', to: '/winkel/mok' })
    await followPluginSwitch(context(), { plugin: 'shop', enabled: false, redirectItemsTo: '/winkel', itemPaths: ['/winkel/mok', '/winkel/kan'] })
    expect(await sorted()).toEqual(['/winkel → /winkel/mok', '/winkel/kan → /winkel/mok'])
  })

  it('never makes a loop from two redirects added at once (W6)', async () => {
    // The first has written and stops before it commits (at its audit entry) while the second is added.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const first = createRedirect(context(), { from: '/a', to: '/b' })
    await untilWaiting(site.test.owner, 1, first)
    const second = createRedirect(context(), { from: '/b', to: '/a' })
    await untilWaiting(site.test.owner, 2, second)
    await release()
    expect(await Promise.all([outcomeOf(first), outcomeOf(second)])).toEqual(['ok', 'CONFLICT'])
    expect(await paths()).toEqual(['/a → /b'])
  })
})
