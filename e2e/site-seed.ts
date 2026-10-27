import { readFileSync, writeFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'
import { createEntry, listEntries, listMedia, publishEntry, readSiteSettings, saveEntry, uploadMedia, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { pluginContext, tables } from '@shadestack/plugin-sdk/testing'
import { FOOTER, NAVIGATION, PAGES, POSTS } from '../shared/collections'
import { createCanvasLink, createThemePreviewLink } from '../server/preview'
import { createRedirect } from '../server/redirects'
import { getTheme, updateClientCss, updateTheme } from '../server/theme'

/*
 * The site tests' content (SHADE's site-server.ts runs it once the API has loaded this package, so its tables exist;
 * the plugin is on), moved here with website editing (decision 0013): a home page with every block type, an about
 * page with the contact form, the posts with their template, a search page, the 404 page, navigation and footer in
 * Dutch and English, two redirects, the theme's web font and the client's CSS. SHADE's own seed made the site's
 * settings, the image, the price list, the forms and the plugins' blocks; they are looked up here. The Preview address
 * is the site's own address (astro preview serves /preview).
 */

const text = (value: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] })
const font = new Uint8Array(readFileSync(new URL('fixtures/test-font.woff2', import.meta.url)))

async function mediaNamed(ctx: ServiceContext, filename: string): Promise<string> {
  const found = (await listMedia(ctx, { search: filename })).items.find(item => item.filename === filename)
  if (!found) throw new Error(`SHADE's site seed has no ${filename}`)
  return found.id
}

async function formTitled(ctx: ServiceContext, title: string): Promise<string> {
  const found = (await listEntries(ctx, 'forms', { perPage: 100 })).items.find(item => item.data.title === title)
  if (!found) throw new Error(`SHADE's site seed has no form "${title}"`)
  return found.id
}

export async function seedSite(seed: ServiceContext): Promise<void> {
  // The plugin's own services, as its routes run them: a context made for it.
  const ctx = pluginContext(seed, 'website')
  const { siteUrl } = await readSiteSettings(ctx.db)
  await ctx.db.update(tables.plugins).set({ settings: { previewUrl: siteUrl } }).where(eq(tables.plugins.name, 'website'))

  const picture = { mediaId: await mediaNamed(ctx, 'sky.png') }
  const priceList = await mediaNamed(ctx, 'prijslijst.pdf')
  // The client's own CSS (decision 0013): a harmless custom property the tests can read.
  await updateClientCss(ctx, { css: ':root { --client-check: yes; }' })
  // A self-hosted web font (a stand-in file with the WOFF2 signature): the build copies it into the site.
  const webFont = await uploadMedia(ctx, { filename: 'test-font.woff2', data: font })
  await updateTheme(ctx, { ...(await getTheme(ctx)), webFonts: [{ family: 'Voorbeeld Sans', mediaId: webFont.id, weight: 'variable', style: 'normal' }] })

  const form = { id: 'contact', type: 'form', variant: 'card', props: { form: await formTitled(ctx, 'Contact'), headline: 'Mail ons', intro: '' } }
  const switcher = { id: 'languages', type: 'language-switcher', variant: 'inline', props: { label: 'Lees dit in' } }
  const about = await createEntry(ctx, PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: [switcher, form] } })
  const aboutEn = await saveEntry(ctx, PAGES, about.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: about.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, PAGES, about.id, { versionId: aboutEn.meta.latestVersionId! } as never)
  const toAbout = { kind: 'entry', collection: PAGES, id: about.id, newTab: false }

  // The blocks of the untrusted plugin and the server package SHADE's seed switched on (decision 0007).
  const booking = await createEntry(ctx, PAGES, { data: { title: 'Afspraak maken', slug: 'afspraak', content: [
    { id: 'offer', type: 'offer-kit.offer', props: { product: 'Zeilcursus', price: 99 } },
    { id: 'probe', type: 'dev-probe.hello', props: { text: 'Hallo uit een pakket' } }
  ] } })
  await publishEntry(ctx, PAGES, booking.id, {})

  const content = [
    { id: 'hero', type: 'hero', variant: 'split', props: { eyebrow: 'SHADE', headline: 'Welkom bij Voorbeeld', subheadline: 'Alles op één plek.', image: picture, primaryLabel: 'Over ons', primaryLink: toAbout, secondaryLabel: '', secondaryLink: null } },
    { id: 'text', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Ons verhaal' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'We bouwen ' }, { type: 'text', text: 'snelle', marks: [{ type: 'bold' }] }, { type: 'text', text: ' sites. ' }, { type: 'text', text: 'Lees meer', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }
    ] } } },
    { id: 'features', type: 'features', variant: 'cards', props: { headline: 'Wat we doen', intro: '', columns: '3', items: [
      { icon: 'i-lucide-anchor', title: 'Ontwerp', description: 'Mooi en snel.', link: null },
      { icon: null, title: 'Bouw', description: 'Statisch en veilig.', link: null },
      { icon: null, title: 'Beheer', description: 'Zelf aanpassen.', link: toAbout }
    ] } },
    { id: 'section', type: 'section', variant: 'default', props: { background: 'surface', backgroundImage: null, padding: 'md', width: 'container', anchor: 'werkwijze' }, children: [
      { id: 'columns', type: 'columns', variant: '2', props: { gap: 'md', verticalAlign: 'start', stackBelow: 'md', reverseWhenStacked: false }, children: [
        { id: 'col-a', type: 'column', variant: 'default', props: {}, children: [{ id: 'text-a', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: text('Links') } }] },
        { id: 'col-b', type: 'column', variant: 'default', props: {}, children: [{ id: 'text-b', type: 'rich-text', variant: 'boxed', props: { width: 'normal', content: text('Rechts') } }] }
      ] }
    ] },
    { id: 'spacer', type: 'spacer', variant: 'divider', props: { size: 'md' } },
    { id: 'faq', type: 'faq', variant: 'accordion', props: { headline: 'Vragen', intro: '', structuredData: true, items: [{ question: 'Wat kost het?', answer: text('Dat hangt ervan af.') }] } },
    { id: 'pages-list', type: 'list', variant: 'cards', props: { source: `collection:${PAGES}`, parameters: { sort: 'title', limit: 10 }, columns: '3', empty: '' }, children: [
      { id: 'item-title', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: text('placeholder') } },
      { id: 'item-cta', type: 'cta', variant: 'inline', props: { headline: { bind: 'title' }, body: '', primaryLabel: 'Lees', primaryLink: null, secondaryLabel: '', secondaryLink: null } }
    ] },
    { id: 'cta', type: 'cta', variant: 'banner', props: { headline: 'Klaar om te beginnen?', body: '', primaryLabel: 'Neem contact op', primaryLink: toAbout, secondaryLabel: '', secondaryLink: null } }
  ]
  const home = await createEntry(ctx, PAGES, { data: { title: 'Welkom', slug: '', content } })
  const homeEn = await saveEntry(ctx, PAGES, home.id, {
    data: { title: 'Welcome', content: { hero: { headline: 'Welcome to Example', primaryLabel: 'About us' }, faq: { headline: 'Questions' } } },
    baseVersionId: home.meta.latestVersionId,
    locale: 'en'
  })
  await publishEntry(ctx, PAGES, home.id, { versionId: homeEn.meta.latestVersionId! } as never)

  const notFound = await createEntry(ctx, PAGES, { data: { title: 'Niet gevonden', slug: '404', content: [
    { id: 'missing', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: text('Deze pagina is verhuisd of bestaat niet meer.') } }
  ] } })
  await publishEntry(ctx, PAGES, notFound.id, {})

  await createRedirect(ctx, { from: '/team', to: '/over-ons' })
  // A path with a non-ASCII character (redirects.md).
  await createRedirect(ctx, { from: '/café', to: '/over-ons' })
  // Hidden from search engines, so the cards (only indexable pages) leave it out.
  const searchPage = await createEntry(ctx, PAGES, { data: { title: 'Zoeken', slug: 'zoeken', seo: { noindex: true }, content: [
    { id: 'search', type: 'search', variant: 'default', props: { headline: 'Zoek op de site', placeholder: 'Waar ben je naar op zoek?' } },
    { id: 'page-cards', type: 'cards', variant: 'cards', props: {
      source: `collection:${PAGES}`,
      parameters: { sort: 'title', limit: 10, filterSeoNoindex: 'no' },
      show: [{ field: 'title', label: '' }, { field: 'slug', label: 'Adres' }],
      columns: '3',
      empty: ''
    } }
  ] } })
  await publishEntry(ctx, PAGES, searchPage.id, {})

  // Posts with their own pages (decision 0013): a template at /nieuws/<slug>, /en/news/<slug> in English.
  const postTemplate = await createEntry(ctx, PAGES, { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: POSTS, itemPath: 'nieuws', content: [
    { id: 'post-hero', type: 'hero', variant: 'centered', props: { eyebrow: 'Nieuws', headline: { bind: 'title' }, subheadline: { bind: 'excerpt' }, image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
    { id: 'post-body', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: { bind: 'body' } } }
  ] } })
  await saveEntry(ctx, PAGES, postTemplate.id, { data: { itemPath: 'news' }, baseVersionId: postTemplate.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, PAGES, postTemplate.id, {})
  const post = await createEntry(ctx, POSTS, { data: { title: 'Nieuw fietsenrek', slug: 'nieuw-fietsenrek', date: '2026-10-01', excerpt: 'De voorbeeld heeft een nieuw fietsenrek.', body: text('Vanaf maandag liggen er tien extra plekken.') } })
  await saveEntry(ctx, POSTS, post.id, { data: { title: 'New bike rack', slug: 'new-bike-rack', excerpt: 'The sky has a new rack.' }, baseVersionId: post.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, POSTS, post.id, {})
  const news = await createEntry(ctx, PAGES, { data: { title: 'Nieuws', slug: 'nieuws', content: [
    // Text over a photo (a background Hero, a Section with an image): the site's accessibility test checks them.
    { id: 'news-hero', type: 'hero', variant: 'background', props: { eyebrow: '', headline: 'Nieuws', subheadline: 'Wat er speelt op de voorbeeld.', image: picture, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
    // Always up to date (decision 0017): a server island loads the posts on each visit.
    { id: 'post-cards', type: 'cards', variant: 'cards', props: { source: `collection:${POSTS}`, parameters: { sort: '-date', limit: 10 }, live: true, show: [{ field: 'title', label: '' }, { field: 'date', label: '' }], columns: '3', empty: '' } },
    { id: 'price-list', type: 'download', variant: 'card', props: { file: { mediaId: priceList }, title: 'Prijslijst', description: 'Alle prijzen op een rij.', label: 'Download' } },
    // A data block inside a List's item template gets its own items (known issue 1.11).
    { id: 'outer-list', type: 'list', variant: 'cards', props: { source: `collection:${POSTS}`, parameters: { sort: '-date', limit: 1 }, columns: '1', empty: '' }, children: [
      { id: 'inner-cards', type: 'cards', variant: 'cards', props: { source: `collection:${PAGES}`, parameters: { sort: 'title', limit: 10, filterSeoNoindex: 'no' }, show: [{ field: 'title', label: '' }], columns: '3', empty: 'Geen kaarten' } }
    ] },
    { id: 'visit', type: 'section', variant: 'default', props: { background: 'image', backgroundImage: picture, padding: 'lg', width: 'container', anchor: '' }, children: [
      { id: 'visit-text', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: text('Kom langs op de voorbeeld.') } }
    ] }
  ] } })
  await publishEntry(ctx, PAGES, news.id, {})

  // The sign-up page with SHADE's second form, and the visitor's account bar.
  const signUpPage = await createEntry(ctx, PAGES, { data: { title: 'Aanmelden', slug: 'aanmelden', content: [
    { id: 'who', type: 'account', variant: 'bar', props: { signedIn: 'Hallo {name}.', signedOut: 'Heb je een account?', accountLabel: 'Mijn account', signInLabel: 'Inloggen' } },
    { id: 'signup', type: 'form', variant: 'card', props: { form: await formTitled(ctx, 'Aanmelden open dag'), headline: 'Meld je aan', intro: '' } }
  ] } })
  await publishEntry(ctx, PAGES, signUpPage.id, {})

  // A second item with a dropdown (the header's `<details>`), for the accessibility test.
  const toNews = { kind: 'entry', collection: PAGES, id: news.id, newTab: false }
  const toSearch = { kind: 'entry', collection: PAGES, id: searchPage.id, newTab: false }
  const navigation = await saveEntry(ctx, NAVIGATION, '1', { data: { items: [
    { label: 'Over ons', link: toAbout, children: [] },
    { label: 'Meer', link: toNews, children: [{ label: 'Zoeken', link: toSearch }] }
  ] }, baseVersionId: null })
  const items = navigation.data.items as { id: string, children: { id: string }[] }[]
  const navigationEn = await saveEntry(ctx, NAVIGATION, '1', { data: { items: [
    { id: items[0]!.id, label: 'About us' },
    { id: items[1]!.id, label: 'More', children: [{ id: items[1]!.children[0]!.id, label: 'Search' }] }
  ] }, baseVersionId: navigation.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, NAVIGATION, '1', { versionId: navigationEn.meta.latestVersionId! } as never)
  const footer = await saveEntry(ctx, FOOTER, '1', { data: { copyright: '© {year} Voorbeeld', columns: [], social: [{ platform: 'github', url: 'https://github.com/shadehq-dev' }] }, baseVersionId: null })
  await publishEntry(ctx, FOOTER, '1', { versionId: footer.meta.latestVersionId! } as never)

  // The site tests' own data (SHADE's seed wrote the rest): the theme's preview link, and the home page on the canvas.
  const written = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as Record<string, unknown>
  writeFileSync(PREVIEW_FILE, JSON.stringify({ ...written, preview: (await createThemePreviewLink(ctx)).url, canvas: (await createCanvasLink(ctx, home.id)).url }))
}
