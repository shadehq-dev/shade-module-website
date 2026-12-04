import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, createTestDatabase, followPublicPaths, publishEntry, resolveDataSource, runQueuedJobs } from '@shadestack/module-sdk/testing'
import { deleteEntry, getEntry, languagesOf, readSiteSettings, saveEntry, unpublishEntry, type PublishedPageSummary, type ShadeError } from '@shadestack/module-sdk/server'
import { pathIndex } from '../../server/paths.ts'
import { linksIn } from '../../server/read.ts'
import { PAGES, POSTS } from '../../shared/collections.ts'
import { createPreviewLink } from '../../server/preview.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/module-sdk/testing'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * Item templates and item pages (decision website:0001): a page marked as a collection's template gives each of
 * its published items a page of its own. Moved from core's content-delivery/server/items.test.ts. A template's tree binds
 * to the item it is shown for: its `entry` is the item (its fields, `id` and `path`), checked when it is saved and
 * published, and given to the site on each item page.
 */
describe('item templates', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest({ settings: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')

  /** The template's tree: a heading, the same for every item until bindings come (C4). */
  const templateContent = { version: 2, nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: 'Nieuws' } } }] }] }

  async function template(path = 'nieuws', english?: string) {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: POSTS, itemPath: path, content: templateContent } })
    if (english) await saveEntry(admin(), PAGES, page.id, { data: { itemPath: english }, baseVersionId: page.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, page.id, {})
    return page
  }

  async function post(title: string, slug: string, english?: { title: string, slug: string }) {
    const entry = await createEntry(admin(), POSTS, { data: { title, slug, date: '2026-10-01', excerpt: `Over ${title}` } })
    if (english) await saveEntry(admin(), POSTS, entry.id, { data: english, baseVersionId: entry.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), POSTS, entry.id, {})
    return entry
  }

  it('builds a page per published item at the template\'s address, in every language', async () => {
    await template('nieuws', 'news')
    await post('Nieuw fietsenrek', 'nieuw-fietsenrek', { title: 'New bike rack', slug: 'new-bike-rack' })
    await post('Open dag', 'open-dag')
    await createEntry(admin(), POSTS, { data: { title: 'Concept', slug: 'concept' } })
    // `/pages` reads core's address index, which the worker's follow keeps after each publish.
    await followPublicPaths(admin())

    const paths = (await site.read<PublishedPageSummary[]>('/pages')).map(page => `${page.locale} ${page.path} ${page.title}`)
    expect(paths).toEqual([
      'en /en/news/new-bike-rack New bike rack',
      'en /en/news/open-dag Open dag',
      'nl /nieuws/nieuw-fietsenrek Nieuw fietsenrek',
      'nl /nieuws/open-dag Open dag'
    ])
  })

  /** The worker's deliveries of what a change set off (the address follows among them), round after round. */
  const deliver = async () => {
    for (let round = 0; round < 5 && (await runQueuedJobs(admin())).length; round++);
  }
  const listed = async () => (await site.read<PublishedPageSummary[]>('/pages')).map(page => `${page.locale} ${page.path}`)

  it('unpublishing a template takes its items off the list', async () => {
    const page = await template('nieuws')
    await post('Open dag', 'open-dag')
    await deliver()
    expect(await listed()).toEqual(['en /en/nieuws/open-dag', 'nl /nieuws/open-dag'])

    await unpublishEntry(admin(), PAGES, page.id)
    await deliver()
    expect(await listed()).toEqual([])
  })

  it('takes the items off the list when a publish makes their template a plain page', async () => {
    const page = await template('nieuws')
    await post('Open dag', 'open-dag')
    await deliver()
    const current = await getEntry(admin(), PAGES, page.id)
    await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, templateFor: null, itemPath: null }, baseVersionId: current.meta.latestVersionId })
    await publishEntry(admin(), PAGES, page.id, {})
    await deliver()
    expect(await listed()).toEqual(['en /en/sjabloon-bericht', 'nl /sjabloon-bericht'])
  })

  it('leaves a link to an item that is not public as plain text, and throws when the database fails (mess review 4d)', async () => {
    await template()
    const live = await post('Open dag', 'open-dag')
    const draft = await createEntry(admin(), POSTS, { data: { title: 'Concept', slug: 'concept' } })
    const index = await pathIndex(site.ctx().db, languagesOf(await readSiteSettings(site.ctx().db)))
    const links = [{ kind: 'entry', collection: POSTS, id: live.id }, { kind: 'entry', collection: POSTS, id: draft.id }]
    expect(await linksIn(admin(), index, [links], 'nl')).toEqual({ [live.id]: '/nieuws/open-dag' })

    const gone = await createTestDatabase()
    await gone.drop()
    await expect(linksIn(site.ctx('admin', { db: gone.db }), index, [links], 'nl')).rejects.toThrow()
  })

  it('resolves an item page: the template showing the item, with the item\'s SEO', async () => {
    await template('nieuws', 'news')
    const rack = await post('Nieuw fietsenrek', 'nieuw-fietsenrek', { title: 'New bike rack', slug: 'new-bike-rack' })

    const page = await site.read<PublishedPage>('/pages/by-slug', { slug: 'nieuws/nieuw-fietsenrek' })
    expect(page).toMatchObject({ path: '/nieuws/nieuw-fietsenrek', title: 'Nieuw fietsenrek', alternates: { nl: '/nieuws/nieuw-fietsenrek', en: '/en/news/new-bike-rack' }, item: { id: rack.id, collection: POSTS } })
    expect(page.seo).toMatchObject({ title: 'Nieuw fietsenrek · Voorbeeld', description: 'Over Nieuw fietsenrek', canonical: 'https://example.org/nieuws/nieuw-fietsenrek', noindex: false })
    expect(page.tree).toEqual(templateContent)
    expect(page.item?.data.title).toBe('Nieuw fietsenrek')

    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'news/new-bike-rack', locale: 'en' })).title).toBe('New bike rack')
    await expect(site.read('/pages/by-slug', { slug: 'nieuws/bestaat-niet' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // The template is not a page of its own.
    await expect(site.read('/pages/by-slug', { slug: 'sjabloon-bericht' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives data source items their page, and previews the template with the newest item', async () => {
    const page = await template()
    await post('Open dag', 'open-dag')
    const items = await resolveDataSource(site.token(), `collection:${POSTS}`, {})
    expect(items[0]!.path).toBe('/nieuws/open-dag')
    // The template is not one of the site's pages.
    expect(await resolveDataSource(site.token(), `collection:${PAGES}`, {})).toEqual([])

    const link = await createPreviewLink(admin(), page.id, undefined)
    const preview = await site.read<PublishedPage>('/preview', { token: new URL(link.url).searchParams.get('token')! })
    expect(preview.tree).toEqual(templateContent)
    expect(preview.item?.data.title).toBe('Open dag')
  })

  it('binds a template to its item: checked against the item\'s fields, the item\'s values on each item page', async () => {
    const path = (...keys: string[]) => ({ kind: 'binding', expression: { type: 'path', root: 'entry', keys } })
    const bound = { version: 2, nodes: [
      { id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: path('title') }] },
      { id: 'summary', type: 'element', tag: 'p', children: [{ id: 'summary-text', type: 'text', value: path('excerpt') }] },
      { id: 'self', type: 'element', tag: 'a', attributes: { href: path('path') }, children: [{ id: 'self-text', type: 'text', value: { kind: 'literal', value: { nl: 'Deze pagina' } } }] }
    ] }
    const page = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: POSTS, itemPath: 'nieuws', content: bound } })
    await publishEntry(admin(), PAGES, page.id, {})
    const rack = await post('Nieuw fietsenrek', 'nieuw-fietsenrek')
    const item = await site.read<PublishedPage>('/pages/by-slug', { slug: 'nieuws/nieuw-fietsenrek' })
    expect(item.entry).toMatchObject({ id: rack.id, title: 'Nieuw fietsenrek', excerpt: 'Over Nieuw fietsenrek', path: '/nieuws/nieuw-fietsenrek' })

    // A page's own field is no item's: refused on a template, and a template's item field on a page that is none.
    const refused = async (data: Record<string, unknown>) => {
      const error = await createEntry(admin(), PAGES, { data: { title: 'Fout', slug: `fout-${String(data.itemPath ?? 'pagina')}`, ...data } }).then(() => null, (caught: unknown) => caught) as { code?: string, issues?: { path: string }[] } | null
      expect(error?.code).toBe('VALIDATION')
      return error!.issues!.map(issue => issue.path)
    }
    const reading = (key: string) => ({ version: 2, nodes: [{ id: 'x', type: 'text', value: path(key) }] })
    expect(await refused({ templateFor: POSTS, itemPath: 'berichten', content: reading('templateFor') })).toEqual([expect.stringMatching(/^data\.content\.nodes\.0\.value/)])
    expect(await refused({ content: reading('excerpt') })).toEqual([expect.stringMatching(/^data\.content\.nodes\.0\.value/)])
  })

  it('makes a page a template: one per collection with item pages', async () => {
    const first = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', content: { version: 2, nodes: [] } } })
    const saved = await saveEntry(admin(), PAGES, first.id, { data: { ...first.data, templateFor: POSTS, itemPath: 'nieuws' }, baseVersionId: first.meta.latestVersionId })
    expect(saved.data).toMatchObject({ templateFor: POSTS, itemPath: 'nieuws' })

    const second = await createEntry(admin(), PAGES, { data: { title: 'Ander', slug: 'ander', content: { version: 2, nodes: [] } } })
    await expect(saveEntry(admin(), PAGES, second.id, { data: { ...second.data, templateFor: POSTS, itemPath: 'blog' }, baseVersionId: second.meta.latestVersionId })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(saveEntry(admin(), PAGES, second.id, { data: { ...second.data, templateFor: PAGES, itemPath: 'x' }, baseVersionId: second.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
    const current = await getEntry(admin(), PAGES, first.id)
    expect((await saveEntry(admin(), PAGES, first.id, { data: { ...current.data, templateFor: null, itemPath: null }, baseVersionId: current.meta.latestVersionId })).data.templateFor).toBeNull()
  })

  it('keeps a template in the trash the template, and says so (decision 0008 point 14)', async () => {
    const first = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', templateFor: POSTS, itemPath: 'nieuws', content: { version: 2, nodes: [] } } })
    await deleteEntry(admin(), PAGES, first.id)
    await expect(createEntry(admin(), PAGES, { data: { title: 'Ander', slug: 'ander', templateFor: POSTS, itemPath: 'blog', content: { version: 2, nodes: [] } } }))
      .rejects.toMatchObject({ code: 'CONFLICT', message: '"Bericht" in the trash is the template for these items still: restore it, or delete it forever first' })
  })

  it('refuses a page whose slug lies under an item path, which would hide the item pages', async () => {
    const template = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', content: { version: 2, nodes: [] } } })
    await saveEntry(admin(), PAGES, template.id, { data: { ...template.data, templateFor: POSTS, itemPath: 'nieuws' }, baseVersionId: template.meta.latestVersionId })
    const error = await createEntry(admin(), PAGES, { data: { title: 'Lancering', slug: 'nieuws/lancering', content: { version: 2, nodes: [] } } }).then(() => null, (caught: unknown) => caught) as ShadeError | null
    expect(error?.code).toBe('VALIDATION')
    expect(error?.issues?.map(issue => issue.path)).toEqual(['data.slug'])
    // The overview page at the path itself, and a page elsewhere, are fine.
    await createEntry(admin(), PAGES, { data: { title: 'Nieuws', slug: 'nieuws', content: { version: 2, nodes: [] } } })
    await createEntry(admin(), PAGES, { data: { title: 'Over', slug: 'over/ons', content: { version: 2, nodes: [] } } })
  })

  /** Creates `first`, which writes and stops before it commits (at its audit entry), and `second` meanwhile. */
  async function createAtOnce(first: Record<string, unknown>, second: Record<string, unknown>) {
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const one = createEntry(admin(), PAGES, { data: { content: { version: 2, nodes: [] }, ...first } })
    await untilWaiting(site.test.owner, 1, one)
    const two = createEntry(admin(), PAGES, { data: { content: { version: 2, nodes: [] }, ...second } })
    await untilWaiting(site.test.owner, 2, two)
    await release()
    return Promise.all([outcomeOf(one), outcomeOf(two)])
  }

  it('keeps one template per collection when two pages become one at once (W5)', async () => {
    expect(await createAtOnce({ title: 'Bericht', slug: 'bericht', templateFor: POSTS, itemPath: 'nieuws' }, { title: 'Ander', slug: 'ander', templateFor: POSTS, itemPath: 'blog' })).toEqual(['ok', 'CONFLICT'])
  })

  it('keeps item paths free when a template and a page under its path are saved at once (W5)', async () => {
    expect(await createAtOnce({ title: 'Bericht', slug: 'bericht', templateFor: POSTS, itemPath: 'nieuws' }, { title: 'Lancering', slug: 'nieuws/lancering' })).toEqual(['ok', 'VALIDATION'])
  })

  it('keeps one live template per collection when two templates go live at once (W5)', async () => {
    // A was the template in an earlier version only; B is the template now. Both are published at once: A's old version.
    const a = await createEntry(admin(), PAGES, { data: { title: 'Oud', slug: 'oud', templateFor: POSTS, itemPath: 'nieuws', content: { version: 2, nodes: [] } } })
    const old = a.meta.latestVersionId!
    await saveEntry(admin(), PAGES, a.id, { data: { ...a.data, templateFor: null, itemPath: null }, baseVersionId: old })
    const b = await createEntry(admin(), PAGES, { data: { title: 'Nieuw', slug: 'nieuw', templateFor: POSTS, itemPath: 'berichten', content: { version: 2, nodes: [] } } })
    // A's publish has written and stops before it commits (at its audit entry) while B is published.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const first = publishEntry(admin(), PAGES, a.id, { versionId: old })
    await untilWaiting(site.test.owner, 1, first)
    const second = publishEntry(admin(), PAGES, b.id, {})
    await untilWaiting(site.test.owner, 2, second)
    await release()
    expect(await Promise.all([outcomeOf(first), outcomeOf(second)])).toEqual(['ok', 'VALIDATION'])
  })
})
