import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry } from '@shadestack/module-sdk/testing'
import type { ServiceContext } from '@shadestack/module-sdk/server'
import { PAGES } from '../../shared/collections.ts'
import { seoWarnings } from '../../server/seo.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

const content = { version: 2, nodes: [] }

describe('the search engine lint', () => {
  let site: WebsiteTest
  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })
  const admin = (): ServiceContext => site.ctx('admin')
  const page = (title: string, slug: string, seo: Record<string, unknown> = {}) => createEntry(admin(), PAGES, { data: { title, slug, seo, content } })
  const rules = async (id: string) => (await seoWarnings(admin(), id)).map(warning => warning.rule)

  it('says nothing of a page with its own description and title', async () => {
    const about = await page('Over ons', 'over-ons', { description: 'Wie we zijn.' })
    expect(await seoWarnings(admin(), about.id)).toEqual([])
  })

  it('warns of a missing description and a title another page shows too, ignoring case', async () => {
    await page('Contact', 'contact', { description: 'Bel ons.' })
    const twin = await page('Bereik ons', 'bereik-ons', { title: ' contact ' })
    const warnings = await seoWarnings(admin(), twin.id)
    expect(warnings.map(warning => warning.rule)).toEqual(['seo-description', 'seo-duplicate-title'])
    expect(warnings[1]!.params).toEqual({ pages: 'Contact' })
  })

  it('warns of noindex, and of a canonical address that is not the page\'s own', async () => {
    expect(await rules((await page('Verborgen', 'verborgen', { description: 'x', noindex: true })).id)).toEqual(['seo-noindex'])
    expect(await rules((await page('Eigen', 'eigen', { description: 'x', canonical: 'https://example.org/eigen/' })).id)).toEqual([])
    expect(await seoWarnings(admin(), (await page('Ander', 'ander', { description: 'x', canonical: 'https://example.org/elders' })).id)).toEqual([expect.objectContaining({ rule: 'seo-canonical-elsewhere', params: { path: '/elders' } })])
    expect(await seoWarnings(admin(), (await page('Weg', 'weg', { description: 'x', canonical: 'https://other.example/weg' })).id)).toEqual([expect.objectContaining({ rule: 'seo-canonical-other-site', params: { host: 'other.example' } })])
    // The home page's own address is the site's.
    expect(await rules((await page('Welkom', '', { description: 'x', canonical: 'https://example.org' })).id)).toEqual([])
  })

  it('needs the page\'s read permission', async () => {
    const about = await page('Over ons', 'over-ons', { description: 'x' })
    await expect(seoWarnings(site.ctx(null), about.id)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
