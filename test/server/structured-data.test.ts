import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/module-sdk/testing'
import type { ServiceContext } from '@shadestack/module-sdk/server'
import type { PublishedPage } from '@shadestack/render/published'
import { PAGES } from '../../shared/collections.ts'
import { groupOf } from '../../shared/structured-data.ts'
import { getPage, pageSaveCheck, setStructuredData } from '../../server/pages.ts'
import { structuredDataOf, type StructuredDataInput } from '../../server/structured-data.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

const base: Omit<StructuredDataInput, 'group'> = {
  locale: 'nl',
  siteUrl: 'https://example.org',
  siteName: 'Voorbeeld',
  path: '/producten/voorbeeld',
  title: 'Het voorbeeld',
  description: 'Een voorbeeldpagina.',
  imageUrl: 'https://example.org/media/voorbeeld.jpg',
  publishedAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
  crumbs: [{ name: 'Voorbeeld', path: '/' }, { name: 'Producten', path: '/producten' }, { name: 'Het voorbeeld', path: '/producten/voorbeeld' }]
}

describe('the JSON-LD written from a page\'s presets', () => {
  it('writes nothing when no preset is on', () => {
    expect(structuredDataOf({ ...base, group: groupOf({}) })).toEqual([])
    expect(structuredDataOf({ ...base, group: null })).toEqual([])
  })

  it('writes an Article from the page\'s own fields, its author a person or else the site', () => {
    const [own] = structuredDataOf({ ...base, group: groupOf({ article: { author: 'Sanne de Vries' } }) })
    expect(own).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Article',
      'headline': 'Het voorbeeld',
      'description': 'Een voorbeeldpagina.',
      'image': ['https://example.org/media/voorbeeld.jpg'],
      'datePublished': '2026-11-01T10:00:00.000Z',
      'dateModified': '2026-11-20T10:00:00.000Z',
      'inLanguage': 'nl',
      'mainEntityOfPage': { '@type': 'WebPage', '@id': 'https://example.org/producten/voorbeeld' },
      'author': { '@type': 'Person', 'name': 'Sanne de Vries' },
      'publisher': { '@type': 'Organization', 'name': 'Voorbeeld' }
    })
    const [site] = structuredDataOf({ ...base, group: groupOf({ article: {} }), imageUrl: null, description: '' })
    expect(site).toMatchObject({ author: { '@type': 'Organization', 'name': 'Voorbeeld' } })
    expect(site).not.toHaveProperty('image')
    expect(site).not.toHaveProperty('description')
  })

  it('writes a BreadcrumbList with absolute addresses, and none for a trail of one', () => {
    const [list] = structuredDataOf({ ...base, group: groupOf({ breadcrumb: true }) })
    expect(list).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Voorbeeld', 'item': 'https://example.org' },
        { '@type': 'ListItem', 'position': 2, 'name': 'Producten', 'item': 'https://example.org/producten' },
        { '@type': 'ListItem', 'position': 3, 'name': 'Het voorbeeld', 'item': 'https://example.org/producten/voorbeeld' }
      ]
    })
    expect(structuredDataOf({ ...base, group: groupOf({ breadcrumb: true }), crumbs: [base.crumbs[0]!] })).toEqual([])
  })

  it('writes a FAQPage from its questions', () => {
    const [faq] = structuredDataOf({ ...base, group: groupOf({ faq: [{ question: 'Wat kost het?', answer: 'Niets.' }, { question: 'Voor wie?', answer: 'Voor iedereen.' }] }) })
    expect(faq).toMatchObject({
      '@type': 'FAQPage',
      'mainEntity': [
        { '@type': 'Question', 'name': 'Wat kost het?', 'acceptedAnswer': { '@type': 'Answer', 'text': 'Niets.' } },
        { '@type': 'Question', 'name': 'Voor wie?', 'acceptedAnswer': { '@type': 'Answer', 'text': 'Voor iedereen.' } }
      ]
    })
  })

  it('writes a SoftwareApplication with its offer, free as "0.00"', () => {
    const [app] = structuredDataOf({ ...base, group: groupOf({ application: { category: 'DeveloperApplication', operatingSystem: 'Linux, macOS', price: { amount: 0, currency: 'EUR' } } }) })
    expect(app).toMatchObject({
      '@type': 'SoftwareApplication',
      'name': 'Het voorbeeld',
      'applicationCategory': 'DeveloperApplication',
      'operatingSystem': 'Linux, macOS',
      'offers': { '@type': 'Offer', 'price': '0.00', 'priceCurrency': 'EUR' },
      'url': 'https://example.org/producten/voorbeeld'
    })
    const [priceless] = structuredDataOf({ ...base, group: groupOf({ application: { category: 'WebApplication' } }) })
    expect(priceless).not.toHaveProperty('offers')
    expect(priceless).not.toHaveProperty('operatingSystem')
  })

  it('writes the presets in a fixed order', () => {
    const types = structuredDataOf({ ...base, group: groupOf({ application: { category: 'WebApplication' }, faq: [{ question: 'v', answer: 'a' }], breadcrumb: true, article: {} }) }).map(item => item['@type'])
    expect(types).toEqual(['Article', 'BreadcrumbList', 'FAQPage', 'SoftwareApplication'])
  })
})

describe('structured data in the website\'s read models', () => {
  let site: WebsiteTest
  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })
  const admin = (): ServiceContext => site.ctx('admin')

  async function publish(title: string, slug: string, structuredData?: object) {
    const page = await createEntry(admin(), PAGES, { data: { title, slug, content: { version: 2, nodes: [] }, ...(structuredData ? { structuredData } : {}) } })
    await publishEntry(admin(), PAGES, page.id, {})
    return page
  }

  it('gives a published page its structured data in its SEO, and none to a page without presets', async () => {
    await publish('Welkom', '')
    await publish('Producten', 'producten')
    await publish('Het voorbeeld', 'producten/voorbeeld', groupOf({ breadcrumb: true, article: {}, faq: [{ question: 'Wat kost het?', answer: 'Niets.' }] }))
    const page = await site.read<PublishedPage>('/pages/by-slug', { slug: 'producten/voorbeeld' })
    const data = page.seo.structuredData!
    expect(data.map(item => item['@type'])).toEqual(['Article', 'BreadcrumbList', 'FAQPage'])
    expect(data[1]).toMatchObject({ itemListElement: [{ name: 'Welkom', item: 'https://example.org' }, { name: 'Producten', item: 'https://example.org/producten' }, { name: 'Het voorbeeld', item: 'https://example.org/producten/voorbeeld' }] })
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'producten' })).seo.structuredData).toBeUndefined()
  })

  it('keeps presets through a draft change from the MCP tool, refusing a draft that changed', async () => {
    const page = await publish('Welkom', '')
    const draft = (await getPage(admin(), page.id)).draft!
    const saved = await setStructuredData(admin(), page.id, { structuredData: { breadcrumb: true, faq: [{ question: 'Vraag', answer: 'Antwoord' }] }, baseVersionId: draft.id })
    expect((await getPage(admin(), page.id)).structuredData).toEqual({ breadcrumb: true, faq: [{ question: 'Vraag', answer: 'Antwoord' }] })
    await expect(setStructuredData(admin(), page.id, { structuredData: {}, baseVersionId: draft.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await setStructuredData(admin(), page.id, { structuredData: {}, baseVersionId: saved.id })
    expect((await getPage(admin(), page.id)).structuredData).toEqual({})
  })

  it('refuses a software application without its category when it is saved', async () => {
    const issues = await site.ctx().db.transaction(tx => pageSaveCheck(tx, { id: null, data: { slug: 'app', structuredData: { application: true, applicationCategory: null } } } as never, admin()))
    expect(issues).toEqual([{ path: 'structuredData.applicationCategory', message: 'A software application needs its category' }])
  })
})
