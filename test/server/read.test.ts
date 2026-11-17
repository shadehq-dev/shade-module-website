import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, getPublicSite, listPublicEntries, publishEntry, tables, TEST_DATABASE_URL, updateSettings } from '@shadestack/plugin-sdk/testing'
import { deleteEntry, saveEntry, type PreviewLink, type PublishedPageSummary, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES } from '../../shared/collections.ts'
import { itemPathsOverlap } from '../../server/pages.ts'
import { createCanvasLink, createPreviewLink, createThemePreviewLink } from '../../server/preview.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { getTheme, updateTheme } from '../../server/theme.ts'
import { publicSite, websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * The website's read models (decision 0013): the pages, the site data's layout and theme, previews; read as the read
 * API serves them (a read token, the plugin's reader). Moved from core's publishing/server/public.test.ts.
 */
describe.skipIf(!TEST_DATABASE_URL)('the website\'s read models', () => {
  let site: WebsiteTest
  let imageId: string

  beforeEach(async () => {
    site = await websiteTest()
    const [image] = await site.test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'De voorbeeld' }).returning()
    imageId = image!.id
    await site.test.db.insert(tables.mediaLocales).values({ parentId: imageId, locale: 'en', alt: 'The sky' })
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')

  async function expectIssues(promise: Promise<unknown>): Promise<unknown> {
    const error = await promise.then(() => null, (caught: unknown) => caught) as { code?: string, issues?: unknown } | null
    expect(error?.code).toBe('VALIDATION')
    return error!.issues
  }

  /** A section with a heading in Dutch (and English) and the image, as the website editor builds it (editor plan C3). */
  const hero = (id: string, nl: string, en?: string) => ({
    id,
    type: 'element',
    tag: 'section',
    children: [
      { id: `${id}-title`, type: 'element', tag: 'h1', children: [{ id: `${id}-text`, type: 'text', value: { kind: 'literal', value: { nl, ...(en ? { en } : {}) } } }] },
      { id: `${id}-image`, type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: { mediaId: imageId } }, alt: { kind: 'literal', value: { nl: 'De voorbeeld' } } } }
    ]
  })

  async function publishedPage(title: string, slug: string, nodes: unknown[] = [], english?: Record<string, unknown>) {
    const page = await createEntry(admin(), PAGES, { data: { title, slug, content: { version: 2, nodes } } })
    let latest = page.meta.latestVersionId
    if (english) latest = (await saveEntry(admin(), PAGES, page.id, { data: english, baseVersionId: latest, locale: 'en' })).meta.latestVersionId
    await publishEntry(admin(), PAGES, page.id, {})
    return { ...page, latest }
  }

  it('names the nodes of its tree that have local styles, so the renderer marks them (decision 0015)', async () => {
    const home = await publishedPage('Welkom', '', [hero('h1', 'Welkom bij Voorbeeld')])
    const sheet = await getStyles(admin())
    await saveStyles(admin(), { ...sheet, local: { [home.id]: { 'h1-title': { rules: [{ declarations: { color: { kind: 'color', hex: '#0b6e4f' } } }] } } } })
    const page = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(page.localStyles).toEqual(['h1-title'])
  })

  it('lists every page in every visible language, with translated slugs', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const home = await publishedPage('Welkom', '')
    await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [] } } })

    const pages = await site.read<PublishedPageSummary[]>('/pages')
    expect(pages.map(page => `${page.locale} ${page.path} ${page.title}`)).toEqual([
      'nl / Welkom',
      'en /en Welkom',
      'en /en/about-us About us',
      'nl /over-ons Over ons'
    ])
    expect(pages.find(page => page.path === '/en/about-us')).toMatchObject({ id: about.id, slug: 'about-us' })
    expect(pages.find(page => page.path === '/')!.id).toBe(home.id)
  })

  it('resolves a page in a language: its tree, SEO, media and alternates', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const home = await publishedPage('Welkom', '', [hero('h1', 'Welkom bij Voorbeeld', 'Welcome to Example')], { title: 'Welcome' })

    const dutch = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(dutch).toMatchObject({
      id: home.id,
      locale: 'nl',
      path: '/',
      alternates: { nl: '/', en: '/en' },
      seo: { title: 'Welkom · Voorbeeld', description: 'Het voorbeeld', canonical: 'https://example.org', noindex: false },
      tree: { version: 2, nodes: [hero('h1', 'Welkom bij Voorbeeld', 'Welcome to Example')] }
    })
    expect(dutch.media[imageId]).toMatchObject({ alt: 'De voorbeeld', url: 'https://admin.example.org/uploads/voorbeeld.jpg' })

    const english = await site.read<PublishedPage>('/pages/by-slug', { slug: '', locale: 'en' })
    // One tree, its text in every language: the renderer picks the page's.
    expect(english).toMatchObject({ locale: 'en', path: '/en', title: 'Welcome', seo: { title: 'Welcome · Voorbeeld', canonical: 'https://example.org/en' }, tree: dutch.tree })
    expect(english.media[imageId]!.alt).toBe('The sky')
    // No node has local styles yet.
    expect(dutch.localStyles).toEqual([])

    // Slugs are per language; hidden and unknown languages are not public.
    await expect(site.read('/pages/by-slug', { slug: 'about-us' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'about-us', locale: 'en' })).id).toBe(about.id)
    await expect(site.read('/pages/by-slug', { slug: '', locale: 'de' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(site.read('/pages/by-slug', { slug: 'concept' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives a link to a page by id its address in each language, and refuses publishing one to a page that is gone', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const link = (id: string) => ({ id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: { kind: 'entry', collection: PAGES, id } } }, children: [{ id: 'more-text', type: 'text', value: { kind: 'literal', value: { nl: 'Over ons', en: 'About us' } } }] })
    await publishedPage('Welkom', '', [link(about.id)])
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).links).toEqual({ [about.id]: '/over-ons' })
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '', locale: 'en' })).links).toEqual({ [about.id]: '/en/about-us' })
    // A linked page stays while it is linked to, as a navigation link's does; a link to one that is gone is refused.
    await expect(deleteEntry(admin(), PAGES, about.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    const gone = await createEntry(admin(), PAGES, { data: { title: 'Weg', slug: 'weg', content: { version: 2, nodes: [] } } })
    await deleteEntry(admin(), PAGES, gone.id)
    const issues = await expectIssues(createEntry(admin(), PAGES, { data: { title: 'Nieuw', slug: 'nieuw', content: { version: 2, nodes: [link(gone.id)] } } }))
    expect(issues).toEqual([expect.objectContaining({ path: 'data.content.nodes.0.attributes.href.value', message: 'The linked page no longer exists' })])
  })

  it('gives the site data its navigation, footer, links and theme per language', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { slug: 'about-us' })
    const navigation = await saveEntry(admin(), 'website-navigation', '1', {
      data: { items: [{ label: 'Over ons', link: { kind: 'entry', collection: PAGES, id: about.id, newTab: false }, children: [] }] },
      baseVersionId: null
    })
    const items = navigation.data.items as { id: string }[]
    const translated = await saveEntry(admin(), 'website-navigation', '1', { data: { items: [{ id: items[0]!.id, label: 'About us' }] }, baseVersionId: navigation.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), 'website-navigation', '1', { versionId: translated.meta.latestVersionId! } as never)

    const data = await publicSite(site.token(), 'en')
    expect(data.locale).toBe('en')
    expect(data.settings.languages).toEqual({ default: 'nl', others: [{ code: 'en', visible: true }] })
    expect(data.navigation.items[0]!.label).toBe('About us')
    expect(data.links).toEqual({ [about.id]: '/en/about-us' })
    expect((await publicSite(site.token())).navigation.items[0]!.label).toBe('Over ons')
    // Never published: the footer's defaults.
    expect(data.footer).toEqual({ columns: [], social: [], copyright: '' })
  })

  it('serves the theme\'s web fonts with the address of their files', async () => {
    expect((await publicSite(site.token())).fontFaces).toEqual([])
    const [font] = await site.test.db.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'media/inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    await updateTheme(admin(), { ...(await getTheme(admin())), webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable', style: 'italic' }] })
    expect((await publicSite(site.token())).fontFaces).toEqual([{ family: 'Inter', url: 'https://admin.example.org/uploads/media/inter.woff2', weight: 'variable', style: 'italic' }])
    // Its CSS, as the Astro site loads it: the font, then the theme's variables.
    const css = await (await site.read<Response>('/theme.css')).text()
    expect(css).toContain('font-family:"Inter"')
    expect(css).toContain('--color-primary')
  })

  it('uses the site name and SEO defaults of each language, falling back to the default language', async () => {
    await updateSettings(admin(), { translations: { en: { siteName: 'Example', titleTemplate: '%s | Example', description: 'The example' } } })
    await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    expect((await getPublicSite(site.token(), 'en')).settings.siteName).toBe('Example')
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'about-us', locale: 'en' })).seo).toMatchObject({ title: 'About us | Example', description: 'The example' })
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'over-ons' })).seo).toMatchObject({ title: 'Over ons · Voorbeeld', description: 'Het voorbeeld' })
    // Empty fields use the default language's.
    await updateSettings(admin(), { translations: { en: { siteName: '', titleTemplate: '' } } })
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: 'about-us', locale: 'en' })).seo.title).toBe('About us · Voorbeeld')
  })

  it('serves its pages as public entries in a language, by translated slug', async () => {
    await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    expect((await listPublicEntries(site.token(), PAGES, { locale: 'en' })).items.map(item => item.data.title)).toEqual(['About us'])
    await expect(listPublicEntries(site.token(), PAGES, { locale: 'de' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('previews drafts with a short-lived signed link, hidden languages too, and only its own', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [] } } })
    await saveEntry(admin(), PAGES, page.id, { data: { title: 'Entwurf' }, baseVersionId: page.meta.latestVersionId, locale: 'de' })

    const link = await createPreviewLink(admin(), page.id, undefined)
    expect(link.url).toMatch(/^https:\/\/preview\.example\.org\/preview\?token=/)
    const preview = await site.read<PublishedPage>('/preview', { token: link.token })
    expect(preview).toMatchObject({ id: page.id, title: 'Concept', seo: { noindex: true } })

    const german = await createPreviewLink(admin(), page.id, undefined, 'de')
    expect((await site.read<PublishedPage>('/preview', { token: german.token })).title).toBe('Entwurf')

    await expect(site.read('/preview', { token: `${link.token}x` })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(createPreviewLink(admin(), page.id, undefined, 'fr')).rejects.toMatchObject({ code: 'VALIDATION' })
    // A role that may not read pages gets no link: a preview shows the draft.
    await expect(createPreviewLink(site.ctx('editor', { actor: { id: '00000000-0000-0000-0000-000000000000', role: 'editor', name: 'Pia', token: { kind: 'data', actions: ['collections.website-posts.read'] } } }), page.id, undefined)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('gives the canvas the draft with its node tree, on the site\'s edit route (decision 0021)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [hero('h1', 'Welkom')] } } })
    const link = await createCanvasLink(admin(), page.id)
    expect(link.url).toMatch(/^https:\/\/preview\.example\.org\/preview\/canvas\?token=/)
    const canvas = await site.read<PublishedPage>('/canvas', { token: link.token })
    expect(canvas).toMatchObject({ id: page.id, title: 'Concept', seo: { noindex: true } })
    expect(canvas.tree.nodes).toMatchObject([{ id: 'h1', type: 'element', tag: 'section' }])
    await expect(site.read('/canvas', { token: `${link.token}x` })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('has no preview without a Preview address', async () => {
    await site.test.db.update(tables.plugins).set({ settings: {} })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [] } } })
    await expect(createPreviewLink(admin(), page.id, undefined)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('keeps page and item addresses apart from the languages, the site and each other', async () => {
    // nl is the default, en and de (hidden) the others: /en/… and /de/… are theirs.
    const slug = async (value: string) => (await expectIssues(createEntry(admin(), PAGES, { data: { title: 'X', slug: value, content: { version: 2, nodes: [] } } })))
    expect(await slug('en/about')).toEqual([{ path: 'data.slug', message: '"en" is the address of a language of the site' }])
    expect(await slug('de')).toEqual([{ path: 'data.slug', message: '"de" is the address of a language of the site' }])
    expect(await slug('preview')).toEqual([{ path: 'data.slug', message: '"preview" is used by the site itself' }])
    await createEntry(admin(), PAGES, { data: { title: 'English', slug: 'english', content: { version: 2, nodes: [] } } })

    const template = (itemPath: string) => createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: `t-${itemPath.replace('/', '-')}`, templateFor: 'website-posts', itemPath, content: { version: 2, nodes: [] } } })
    expect(await expectIssues(template('en'))).toEqual([{ path: 'data.itemPath', message: '"en" is the address of a language of the site' }])
    expect(await expectIssues(template('preview/x'))).toEqual([{ path: 'data.itemPath', message: '"preview" is used by the site itself' }])
    await template('nieuws')
    await expect(template('nieuws/archief')).rejects.toMatchObject({ code: 'CONFLICT' })

    // Item paths may not contain one another, by whole segments.
    expect(itemPathsOverlap('news', 'news/archive')).toBe(true)
    expect(itemPathsOverlap('news/archive', 'news')).toBe(true)
    expect(itemPathsOverlap('news', 'news')).toBe(true)
    expect(itemPathsOverlap('news', 'newsletter')).toBe(false)
    expect(itemPathsOverlap('news/a', 'news/b')).toBe(false)
  })

  it('previews the theme on the canvas of the home page, or the latest page', async () => {
    await expect(createThemePreviewLink(admin())).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const about = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: { version: 2, nodes: [] } } })
    const preview = async (link: PreviewLink) => (await site.read<PublishedPage>('/preview', { token: link.token })).id
    const latest = await createThemePreviewLink(admin())
    expect(latest).toMatchObject({ pageId: about.id, url: expect.stringContaining('/preview/canvas?token=') })
    expect(await preview(latest)).toBe(about.id)
    const home = await createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: '', content: { version: 2, nodes: [] } } })
    expect(await preview(await createThemePreviewLink(admin()))).toBe(home.id)
  })
})
