import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, resolveDataSource, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { getEntry, saveEntry, type BlockNode, type PublishedPage, type PublishedPageSummary } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../shared/collections'
import { createPreviewLink } from './preview'
import { websiteTest, type WebsiteTest } from './test-support'

/*
 * Item templates and item pages (decision 0013): a page marked as a collection's template gives each of
 * its published items a page of its own. Moved from core's publishing/server/items.test.ts.
 */
describe.skipIf(!TEST_DATABASE_URL)('item templates', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest({ settings: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')

  /** A hero showing the item's title, and a List of pages whose bindings stay the List's. */
  const templateContent: BlockNode[] = [
    { id: 'hero', type: 'hero', variant: 'centered', props: { eyebrow: '', headline: { bind: 'title' }, subheadline: { bind: 'excerpt' }, image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
    { id: 'more', type: 'list', variant: 'grid', props: { source: `collection:${PAGES}`, parameters: {}, columns: '3', empty: '' }, children: [
      { id: 'more-cta', type: 'cta', variant: 'inline', props: { headline: { bind: 'title' }, body: '', primaryLabel: 'Lees', primaryLink: null, secondaryLabel: '', secondaryLink: null } }
    ] }
  ]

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

    const paths = (await site.read<PublishedPageSummary[]>('/pages')).map(page => `${page.locale} ${page.path} ${page.title}`)
    expect(paths).toEqual([
      'en /en/news/new-bike-rack New bike rack',
      'en /en/news/open-dag Open dag',
      'nl /nieuws/nieuw-fietsenrek Nieuw fietsenrek',
      'nl /nieuws/open-dag Open dag'
    ])
  })

  it('resolves an item page: the template showing the item, with the item\'s SEO', async () => {
    await template('nieuws', 'news')
    const rack = await post('Nieuw fietsenrek', 'nieuw-fietsenrek', { title: 'New bike rack', slug: 'new-bike-rack' })

    const page = await site.read<PublishedPage>('/pages/by-slug', { slug: 'nieuws/nieuw-fietsenrek' })
    expect(page).toMatchObject({ path: '/nieuws/nieuw-fietsenrek', title: 'Nieuw fietsenrek', alternates: { nl: '/nieuws/nieuw-fietsenrek', en: '/en/news/new-bike-rack' }, item: { id: rack.id, collection: POSTS } })
    expect(page.seo).toMatchObject({ title: 'Nieuw fietsenrek · Voorbeeld', description: 'Over Nieuw fietsenrek', canonical: 'https://example.org/nieuws/nieuw-fietsenrek', noindex: false })
    expect(page.content[0]!.props).toMatchObject({ headline: 'Nieuw fietsenrek', subheadline: 'Over Nieuw fietsenrek' })
    // The List inside keeps its own bindings.
    expect(page.content[1]!.children![0]!.props.headline).toEqual({ bind: 'title' })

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
    expect(preview.content[0]!.props.headline).toBe('Open dag')
    expect(preview.item?.data.title).toBe('Open dag')
  })

  it('only binds outside Lists on a template page', async () => {
    await expect(createEntry(admin(), PAGES, { data: { title: 'Los', slug: 'los', content: [templateContent[0]!] } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const bad = { ...templateContent[0]!, props: { ...templateContent[0]!.props, headline: { bind: 'price' } } }
    await expect(createEntry(admin(), PAGES, { data: { title: 'Fout', slug: 'fout', templateFor: POSTS, itemPath: 'nieuws', content: [bad] } })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('makes a page a template: one per collection with item pages', async () => {
    const first = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', content: [] } })
    const saved = await saveEntry(admin(), PAGES, first.id, { data: { ...first.data, templateFor: POSTS, itemPath: 'nieuws' }, baseVersionId: first.meta.latestVersionId })
    expect(saved.data).toMatchObject({ templateFor: POSTS, itemPath: 'nieuws' })

    const second = await createEntry(admin(), PAGES, { data: { title: 'Ander', slug: 'ander', content: [] } })
    await expect(saveEntry(admin(), PAGES, second.id, { data: { ...second.data, templateFor: POSTS, itemPath: 'blog' }, baseVersionId: second.meta.latestVersionId })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(saveEntry(admin(), PAGES, second.id, { data: { ...second.data, templateFor: PAGES, itemPath: 'x' }, baseVersionId: second.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
    const current = await getEntry(admin(), PAGES, first.id)
    expect((await saveEntry(admin(), PAGES, first.id, { data: { ...current.data, templateFor: null, itemPath: null }, baseVersionId: current.meta.latestVersionId })).data.templateFor).toBeNull()
  })
})
