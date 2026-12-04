import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, followPublicPaths, getPublicSite, listPublicEntries, publishEntry, readModuleModel, tables, updateSettings } from '@shadestack/module-sdk/testing'
import { actAsModule, deleteEntry, getEntry, saveEntry, type PreviewLink, type PublishedPageSummary, type ServiceContext } from '@shadestack/module-sdk/server'
import website from '../../module.ts'
import { FOOTER, NAVIGATION, PAGES, POSTS } from '../../shared/collections.ts'
import { itemPathsOverlap } from '../../server/pages.ts'
import { createCanvasLink, createPreviewLink, createThemePreviewLink } from '../../server/preview.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { readPublishedTheme } from '../../server/theme.ts'
import { publishTheme, saveThemeDraft } from '../testing/theme.ts'
import { routes } from '../../server/routes.ts'
import { pngSize } from '../testing/png.ts'
import { files, publicSite, websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * The website's read models (decision website:0001): the pages, the site data's layout and theme, previews; read as the read
 * API serves them (a read token, the module's reader). Moved from core's content-delivery/server/public.test.ts.
 */
describe('the website\'s read models', () => {
  let site: WebsiteTest
  let imageId: string

  beforeEach(async () => {
    site = await websiteTest()
    const [image] = await site.test.owner.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'De voorbeeld' }).returning()
    imageId = image!.id
    await site.test.owner.insert(tables.mediaLocales).values({ parentId: imageId, locale: 'en', alt: 'The sky' })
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
    // Its own styles reach the site with the page's next publish (WS-AI U1), not before.
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).localStyles).toEqual([])
    await publishEntry(admin(), PAGES, home.id, {})
    const page = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(page.localStyles).toEqual(['h1-title'])
  })

  it('lists every page in every visible language, with translated slugs', async () => {
    const about = await publishedPage('Over ons', 'over-ons', [], { title: 'About us', slug: 'about-us' })
    const home = await publishedPage('Welkom', '')
    await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [] } } })
    // `/pages` reads core's address index, which the worker's follow keeps after each publish.
    await followPublicPaths(admin())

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
    const [font] = await site.test.owner.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'media/inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    const fonts = { ...await readPublishedTheme(site.ctx().db), webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable' as const, style: 'italic' as const }] }
    // A draft's web font isn't the site's until the theme is published.
    await saveThemeDraft(admin(), fonts)
    expect((await publicSite(site.token())).fontFaces).toEqual([])
    await publishTheme(admin(), fonts)
    expect((await publicSite(site.token())).fontFaces).toEqual([{ family: 'Inter', url: 'https://admin.example.org/uploads/media/inter.woff2', weight: 'variable', style: 'italic' }])
    // Its CSS, as the Astro site loads it: the font, then the theme's variables.
    const css = await (await site.read<Response>('/theme.css')).text()
    expect(css).toContain('font-family:"Inter"')
    expect(css).toContain('--color-primary')
  })

  it('gives SHADE\'s link page the site\'s theme, read as the plugin itself', async () => {
    const css = await website.links!.theme!(actAsModule(site.ctx()))
    expect(css).toBe(await (await site.read<Response>('/theme.css')).text())
    expect(css).toContain('--color-primary:#171717')
    expect(css).toContain('--radius:16px')
  })

  describe('a page\'s social image', () => {
    const withImage = (mediaId: string) => ({ image: { mediaId } })
    const article = { article: true }

    async function imagePage(slug: string, seo: Record<string, unknown>) {
      const page = await createEntry(admin(), PAGES, { data: { title: 'Met beeld', slug, seo, structuredData: article, content: { version: 2, nodes: [] } } })
      await publishEntry(admin(), PAGES, page.id, {})
      return site.read<PublishedPage>('/pages/by-slug', { slug })
    }
    const articleImage = (page: PublishedPage) => (page.seo.structuredData?.[0] as { image?: string[] } | undefined)?.image

    it('takes its own image, inlines the media and gives it to the structured data', async () => {
      const page = await imagePage('met-beeld', withImage(imageId))
      expect(page.seo.image).toMatchObject({ url: 'https://admin.example.org/uploads/voorbeeld.jpg' })
      expect(page.media[imageId]).toBeDefined()
      expect(articleImage(page)).toEqual(['https://admin.example.org/uploads/voorbeeld.jpg'])
    })

    it('falls back to the site\'s default image', async () => {
      await updateSettings(admin(), { defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: { mediaId: imageId } } })
      const page = await imagePage('zonder-beeld', {})
      expect(page.seo.image).toMatchObject({ url: 'https://admin.example.org/uploads/voorbeeld.jpg' })
      expect(articleImage(page)).toEqual(['https://admin.example.org/uploads/voorbeeld.jpg'])
    })

    it('has no image when the default image of the site is gone', async () => {
      await updateSettings(admin(), { defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: { mediaId: imageId } } })
      // Settings keep the media's id without a reference, so it can be removed behind them.
      await site.test.owner.delete(tables.mediaLocales).where(eq(tables.mediaLocales.parentId, imageId))
      await site.test.owner.delete(tables.media).where(eq(tables.media.id, imageId))
      const gone = await imagePage('beeld-weg', {})
      expect(gone.seo.image).toBeNull()
      expect(articleImage(gone)).toBeUndefined()
    })

    it('has no image when none is set anywhere', async () => {
      const none = await imagePage('geen-beeld', {})
      expect(none.seo.image).toBeNull()
      expect(articleImage(none)).toBeUndefined()
    })

    describe('generated from its title, with a web font in the theme', () => {
      const API = 'https://admin.example.org'
      const geist = new Uint8Array(readFileSync(new URL('../testing/fixtures/Geist-Variable.woff2', import.meta.url)))
      // The files port with the font in it, and SHADE's own address, as an instance gives them.
      const stored = { ...files, get: async (key: string) => (key === 'geist.woff2' ? geist : null) }
      const reader = () => site.token({ apiUrl: API, files: stored })
      const published = async (slug: string) => await readModuleModel(reader(), '/website/pages/by-slug', { slug }) as PublishedPage
      const route = (path: string) => routes.find(candidate => candidate.path === path && candidate.auth === 'public')!
      const draw = (params: Record<string, string>) => route(params.item ? '/social-image/:locale/:page/:item/:key' : '/social-image/:locale/:page/:key')
        .handler(actAsModule(site.ctx('admin', { apiUrl: API, files: stored })), { params, query: {}, body: null, headers: {}, ip: '203.0.113.1' }) as Promise<Response>
      /** The route's parts of an image's address. */
      const partsOf = (url: string) => {
        const [locale, page, ...rest] = url.slice(`${API}/api/v1/account/website/social-image/`.length).split('/')
        return { locale: locale!, page: page!, key: rest.at(-1)!, ...(rest.length === 2 ? { item: rest[0]! } : {}) }
      }

      beforeEach(async () => {
        const [font] = await site.test.owner.insert(tables.media).values({ filename: 'Geist-Variable.woff2', storageKey: 'geist.woff2', mime: 'font/woff2', size: geist.byteLength, width: 0, height: 0, alt: '' }).returning()
        const theme = await readPublishedTheme(site.ctx().db)
        await publishTheme(admin(), { ...theme, fonts: { ...theme.fonts, heading: '"Geist", sans-serif' }, webFonts: [{ family: 'Geist', mediaId: font!.id, weight: 'variable', style: 'normal' }] })
      })

      async function shared(slug: string, seo: Record<string, unknown>, title = 'Over ons'): Promise<PublishedPage> {
        const page = await createEntry(admin(), PAGES, { data: { title, slug, seo, content: { version: 2, nodes: [] } } })
        await publishEntry(admin(), PAGES, page.id, {})
        return published(slug)
      }

      it('points the page\'s social image at the plugin\'s route, which answers a PNG of 1200 by 630', async () => {
        const page = await shared('over-ons', {})
        expect(page.seo.image).toMatchObject({ mime: 'image/png', width: 1200, height: 630, alt: 'Over ons' })
        const parts = partsOf(page.seo.image!.url)
        expect(parts).toMatchObject({ locale: 'nl', page: page.id })
        const answer = await draw(parts)
        expect(answer.headers.get('content-type')).toBe('image/png')
        expect(pngSize(new Uint8Array(await answer.arrayBuffer()))).toEqual({ width: 1200, height: 630 })
      })

      it('keeps a page\'s own image and the site\'s default, and the route has none for them', async () => {
        const own = await shared('met-eigen-beeld', withImage(imageId))
        expect(own.seo.image!.url).toBe('https://admin.example.org/uploads/voorbeeld.jpg')
        await expect(draw({ locale: 'nl', page: own.id, key: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await updateSettings(admin(), { defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: { mediaId: imageId } } })
        const fallback = await shared('met-standaard-beeld', {})
        expect(fallback.seo.image!.url).toBe('https://admin.example.org/uploads/voorbeeld.jpg')
        await expect(draw({ locale: 'nl', page: fallback.id, key: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      })

      it('changes its address with the SEO title, the site name and the published theme', async () => {
        const first = partsOf((await shared('contact', {}, 'Contact')).seo.image!.url)
        const page = await getEntry(admin(), PAGES, first.page)
        await saveEntry(admin(), PAGES, page.id, { data: { title: 'Contact', slug: 'contact', seo: { title: 'Neem contact op' } }, baseVersionId: page.meta.latestVersionId })
        await publishEntry(admin(), PAGES, page.id, {})
        const retitled = partsOf((await published('contact')).seo.image!.url)
        expect(retitled.key).not.toBe(first.key)
        expect((await published('contact')).seo.image!.alt).toBe('Neem contact op')
        await updateSettings(admin(), { siteName: 'Ander' })
        const renamed = partsOf((await published('contact')).seo.image!.url)
        expect(renamed.key).not.toBe(retitled.key)
        // A draft of the theme leaves it as it is; its publish changes it.
        const theme = await readPublishedTheme(site.ctx().db)
        await saveThemeDraft(admin(), { ...theme, colors: { ...theme.colors, background: '#000000' } })
        expect(partsOf((await published('contact')).seo.image!.url).key).toBe(renamed.key)
        await publishTheme(admin(), { ...theme, colors: { ...theme.colors, background: '#000000' } })
        expect(partsOf((await published('contact')).seo.image!.url).key).not.toBe(renamed.key)
      })

      it('is drawn for an item page from the item\'s title', async () => {
        const template = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht-sjabloon', templateFor: POSTS, itemPath: 'nieuws', content: { version: 2, nodes: [] } } })
        await publishEntry(admin(), PAGES, template.id, {})
        const post = await createEntry(admin(), POSTS, { data: { title: 'Nieuw seizoen', slug: 'nieuw-seizoen', date: '2026-11-01' } })
        await publishEntry(admin(), POSTS, post.id, {})
        const page = await published('nieuws/nieuw-seizoen')
        expect(page.seo.image!.alt).toBe('Nieuw seizoen')
        const parts = partsOf(page.seo.image!.url)
        expect(parts).toMatchObject({ page: template.id, item: post.id })
        expect((await draw(parts)).headers.get('content-type')).toBe('image/png')
      })

      it('is not given to a preview, nor drawn for a draft, a hidden language or a page that isn\'t there', async () => {
        const draft = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [] } } })
        const link = await createPreviewLink(admin(), draft.id, undefined)
        expect((await readModuleModel(reader(), '/website/preview', { token: link.token }) as PublishedPage).seo.image).toBeNull()
        await expect(draw({ locale: 'nl', page: draft.id, key: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        const live = await shared('gepubliceerd', {})
        await expect(draw({ locale: 'de', page: live.id, key: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        await expect(draw({ locale: 'nl', page: '00000000-0000-4000-8000-000000000000', key: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      })

      it('has none while SHADE\'s own address is unknown', async () => {
        await shared('zonder-adres', {})
        expect((await readModuleModel(site.token({ files: stored }), '/website/pages/by-slug', { slug: 'zonder-adres' }) as PublishedPage).seo.image).toBeNull()
      })
    })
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

  it('gives the canvas the draft with its node tree, on the site\'s edit route (decision website:0002)', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept', content: { version: 2, nodes: [hero('h1', 'Welkom')] } } })
    const link = await createCanvasLink(admin(), page.id)
    expect(link.url).toMatch(/^https:\/\/preview\.example\.org\/preview\/canvas\?token=/)
    const canvas = await site.read<PublishedPage>('/canvas', { token: link.token })
    expect(canvas).toMatchObject({ id: page.id, title: 'Concept', seo: { noindex: true } })
    expect(canvas.tree.nodes).toMatchObject([{ id: 'h1', type: 'element', tag: 'section' }])
    await expect(site.read('/canvas', { token: `${link.token}x` })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('has no preview without a Preview address', async () => {
    await site.test.owner.update(tables.modules).set({ settings: {} })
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

/*
 * The site data's reads (`GET /api/v1/content/site`): the site build and every server island read it, so its
 * statements are counted, on a site whose navigation and footer link to pages and an item, with a web font. The
 * navigation, footer and links come from the module's cache between publishes; the theme is read every time.
 */
describe('the site data\'s reads', () => {
  let site: WebsiteTest
  let about: { id: string, meta: { latestVersionId: string | null } }
  let post: { id: string, meta: { latestVersionId: string | null } }
  let contact: { id: string }
  // One cache port, as Redis is for every container: the read token's and the editors' contexts share it.
  const values = new Map<string, unknown>()
  const cache: NonNullable<ServiceContext['cache']> = {
    get: async <T>(key: string) => (values.get(key) ?? null) as T | null,
    set: async (key, value) => { values.set(key, structuredClone(value)) },
    delete: async (key) => { values.delete(key) },
    take: async <T>(key: string) => {
      const value = values.get(key) ?? null
      values.delete(key)
      return value as T | null
    }
  }
  const admin = (): ServiceContext => site.ctx('admin', { cache })
  const reader = (): ServiceContext => site.token({ cache })

  /** The statements `work` sends (transactions' own included). */
  async function statements(work: () => Promise<unknown>): Promise<string[]> {
    const client = site.test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
    const seen: string[] = []
    // The statements that scope each step to its owner (row-level security) are not reads: left out of the count.
    client.options.debug = (_connection, query) => void (query.startsWith('select set_config(') || seen.push(query))
    try {
      await work()
    } finally {
      client.options.debug = undefined
    }
    return seen
  }
  const readsLayout = (seen: string[]) => seen.some(query => query.includes('"website_navigation_versions"'))

  beforeAll(async () => {
    site = await websiteTest()
    const page = async (title: string, slug: string, english: string) => {
      const entry = await createEntry(admin(), PAGES, { data: { title, slug, content: { version: 2, nodes: [] } } })
      const saved = await saveEntry(admin(), PAGES, entry.id, { data: { slug: english }, baseVersionId: entry.meta.latestVersionId, locale: 'en' })
      await publishEntry(admin(), PAGES, entry.id, {})
      return saved
    }
    about = await page('Over ons', 'over-ons', 'about-us')
    contact = await page('Contact', 'contact', 'contact')
    const template = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: POSTS, itemPath: 'nieuws', content: { version: 2, nodes: [] } } })
    await publishEntry(admin(), PAGES, template.id, {})
    post = await createEntry(admin(), POSTS, { data: { title: 'Lancering', slug: 'lancering', date: '2026-10-01', excerpt: 'Over de lancering' } })
    await publishEntry(admin(), POSTS, post.id, {})
    const link = (collection: string, id: string) => ({ kind: 'entry', collection, id, newTab: false })
    const navigation = await saveEntry(admin(), NAVIGATION, '1', {
      data: { items: [{ label: 'Over ons', link: link(PAGES, about.id), children: [{ label: 'Lancering', link: link(POSTS, post.id) }] }], cta: { label: 'Contact', link: link(PAGES, contact.id) } },
      baseVersionId: null
    })
    const items = navigation.data.items as { id: string }[]
    const english = await saveEntry(admin(), NAVIGATION, '1', { data: { items: [{ id: items[0]!.id, label: 'About us' }] }, baseVersionId: navigation.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), NAVIGATION, '1', { versionId: english.meta.latestVersionId! } as never)
    await saveEntry(admin(), FOOTER, '1', {
      data: { columns: [{ title: 'Voorbeeld', links: [{ label: 'Contact', link: link(PAGES, contact.id) }] }], social: [{ platform: 'github', url: 'https://github.com/example' }], copyright: '© {year} Voorbeeld' },
      baseVersionId: null
    })
    await publishEntry(admin(), FOOTER, '1', {})
    const [font] = await site.test.owner.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'media/inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    await publishTheme(admin(), { ...await readPublishedTheme(site.ctx().db), webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable', style: 'normal' }] })
  })
  afterAll(async () => {
    await site.drop()
  })
  beforeEach(() => {
    values.clear()
  })

  it('reads the navigation, footer and links from the cache between publishes: the same answer in 13 statements', async () => {
    // Without a cache port (Redis not answering) it reads everything.
    const uncached = await publicSite(site.token(), 'en')
    expect(uncached.links).toEqual({ [about.id]: '/en/about-us', [post.id]: '/en/nieuws/lancering', [contact.id]: '/en/contact' })
    // The first read fills the cache (outside a request the settings row is read again in each read; once in the API).
    const cold = await statements(() => publicSite(reader(), 'en'))
    expect(cold.length).toBeLessThanOrEqual(42)
    // From then on: core's own reads (settings, accounts, consent, the reader's read-only transaction), the
    // cache capability's check, the theme and its font file.
    const warm = await statements(async () => expect(await publicSite(reader(), 'en')).toEqual(uncached))
    expect(warm.length).toBeLessThanOrEqual(13)
    expect(readsLayout(warm)).toBe(false)
    expect(await publicSite(reader())).toEqual(await publicSite(site.token()))
  })

  it('reads again after a publish of the navigation, a linked page or item, or a change of the site settings', async () => {
    const english = async () => await publicSite(reader(), 'en')
    const latest = async (collection: string, id: string) => (await getEntry(admin(), collection, id)).meta.latestVersionId
    await english()

    const menu = await getEntry(admin(), NAVIGATION, '1')
    const relabelled = await saveEntry(admin(), NAVIGATION, '1', { data: { items: [{ id: (menu.data.items as { id: string }[])[0]!.id, label: 'About' }] }, baseVersionId: menu.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), NAVIGATION, '1', { versionId: relabelled.meta.latestVersionId! } as never)
    expect((await english()).navigation.items[0]!.label).toBe('About')

    await saveEntry(admin(), PAGES, about.id, { data: { slug: 'about' }, baseVersionId: await latest(PAGES, about.id), locale: 'en' })
    await publishEntry(admin(), PAGES, about.id, {})
    expect((await english()).links[about.id]).toBe('/en/about')

    await saveEntry(admin(), POSTS, post.id, { data: { slug: 'launch' }, baseVersionId: await latest(POSTS, post.id), locale: 'en' })
    await publishEntry(admin(), POSTS, post.id, {})
    expect((await english()).links[post.id]).toBe('/en/nieuws/launch')

    expect(readsLayout(await statements(english))).toBe(false)
    await updateSettings(admin(), { translations: { en: { siteName: 'Example' } } })
    expect(readsLayout(await statements(english))).toBe(true)
  })
})
