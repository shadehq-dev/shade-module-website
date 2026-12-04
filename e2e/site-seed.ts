import { readFileSync, writeFileSync } from 'node:fs'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'
import { createEntry, getEntry, listMedia, publishEntry, readSiteSettings, saveEntry, uploadMedia, type ServiceContext } from '@shadestack/module-sdk/server'
import { moduleContext, setModuleSettings } from '@shadestack/module-sdk/testing'
import { FOOTER, NAVIGATION, PAGES, PARTS, POSTS, THEME } from '../shared/collections.ts'
import type { LibraryEntry } from '../shared/components.ts'
import { createComponent, getComponent } from '../server/components.ts'
import { addStarter, listStarterPicks, listStarters, pickedName } from '../server/starters/index.ts'
import { createStartingParts } from '../server/parts.ts'
import { createCanvasLink } from '../server/preview.ts'
import { saveTreeInteractions } from '../server/interactions.ts'
import { createRedirect } from '../server/redirects.ts'
import { getStyles, saveStyles } from '../server/styles.ts'
import { groupOf } from '../shared/structured-data.ts'
import { DEFAULT_DARK_COLORS, DEFAULT_THEME } from '../shared/theme.ts'

/*
 * The site tests' content (SHADE's site-server.ts runs it once the API has loaded this package, so its tables exist;
 * the module is on), moved here with website editing (decision website:0001): pages built from elements (editor plan C3), a
 * home page with an image, a section, a link, a class and a node's own styles, an about page with a library component
 * (a feature: its title a property, its text a slot, a raised variant; editor plan C5), the Call to action starter as a
 * banner and a raw HTML embed (C5b), the language switcher (C5c),
 * a news page bound to data
 * (its title, the site's name and the newest posts, editor plan C4; a greeting per visitor and a "show more" that
 * responds in the browser, C4b; each post linked to its own page; its title fading in on load and its button waving when
 * clicked, editor plan C7; a quiet footer of its own whose line fades in), the posts' item template (each post at
 * /berichten/<slug>, its title and address from the post, decision website:0001), a search page with the Search starter (C5c),
 * the 404 page, navigation and
 * footer in Dutch and English, two posts, two redirects and the theme's web font. SHADE's own seed made the site's settings and
 * the image; they are looked up here. The Preview address is the site's own address (astro preview serves /preview).
 */

const font = new Uint8Array(readFileSync(new URL('fixtures/test-font.woff2', import.meta.url)))

/** A text node, in Dutch and, when given, English. */
const text = (id: string, nl: string, en?: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl, ...(en ? { en } : {}) } } })
/** An element with what it holds. */
const element = (id: string, tag: string, children: unknown[] = [], attributes: Record<string, unknown> = {}) => ({
  id,
  type: 'element',
  tag,
  ...(Object.keys(attributes).length ? { attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { kind: 'literal', value }])) } : {}),
  children
})
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
/** A component's defaults as the literal props of its place on a page. */
const literalProps = (defaults: Record<string, unknown>) => Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, { kind: 'literal', value }]))
/** The starters other modules give for the account page: a visitor's own appointments and orders. */
const ACCOUNT_STARTERS = ['appointments-my-appointments', 'commerce-my-orders']
/** A text that shows what `root.key` holds (editor plan C4). */
const bound = (id: string, root: string, key: string) => ({ id, type: 'text', value: { kind: 'binding', expression: { type: 'path', root, keys: [key] } } })

async function mediaNamed(ctx: ServiceContext, filename: string): Promise<string> {
  const found = (await listMedia(ctx, { search: filename })).items.find(item => item.filename === filename)
  if (!found) throw new Error(`SHADE's site seed has no ${filename}`)
  return found.id
}

export async function seedSite(seed: ServiceContext): Promise<void> {
  // The module's own services, as its routes run them: a context made for it.
  const ctx = moduleContext(seed, 'website')
  const { siteUrl } = await readSiteSettings(ctx.db)
  await setModuleSettings(ctx.db, 'website', { previewUrl: siteUrl })

  const picture = { mediaId: await mediaNamed(ctx, 'sky.png') }
  // A self-hosted web font (a stand-in file with the WOFF2 signature): the build copies it into the site.
  const webFont = await uploadMedia(ctx, { filename: 'test-font.woff2', data: font })
  // SHADE's dark colours, and night first as on SHADE's own site: a visitor's switch changes it and is remembered.
  // The theme is an entry: saved, then published, so the site shows it.
  await saveEntry(ctx, THEME, '1', {
    data: {
      tokens: {
        ...DEFAULT_THEME,
        darkColors: DEFAULT_DARK_COLORS,
        defaultMode: 'dark',
        webFonts: [{ family: 'Voorbeeld Sans', mediaId: webFont.id, weight: 'variable', style: 'normal' }]
      }
    },
    baseVersionId: null
  })
  await publishEntry(ctx, THEME, '1', {})

  // The header and footer SHADE starts a site with, as switching the module on makes them (this install skipped that).
  await createStartingParts(ctx)

  // A component of the library: a title from its property, its text from the page (a slot), a raised variant.
  await createComponent(ctx, 'feature', {
    label: 'Feature',
    tree: tree(element('feature-root', 'article', [
      element('feature-title', 'h2', [bound('feature-title-text', 'props', 'title')]),
      { id: 'feature-body', type: 'slot', name: 'body', fallback: [element('feature-empty', 'p', [text('feature-empty-text', 'Binnenkort meer.')])] }
    ])),
    props: { title: { type: 'text', label: 'Title', required: true } },
    slots: { body: { label: 'Body' } },
    variants: { raised: { label: 'Raised', classes: ['lead'] } },
    defaults: {}
  })
  // A starter component (C5b), as an admin adds it from the Components screen.
  await addStarter(ctx, 'call-to-action', { locale: 'nl' })
  // C5c: the language switcher; search.
  await addStarter(ctx, 'language-switcher', { locale: 'nl' })
  await addStarter(ctx, 'search', { locale: 'nl' })
  // A video behind the visitor's consent for its provider (SHADE decision 0017 point 6).
  await addStarter(ctx, 'video-or-map', { locale: 'nl' })
  const about = await createEntry(ctx, PAGES, { data: { title: 'Over ons', slug: 'over-ons', structuredData: groupOf({ article: { author: 'Sanne de Vries' }, faq: [{ question: 'Waar zitten jullie?', answer: 'In drie werkplaatsen.' }] }), content: tree(
    element('about-title', 'h1', [text('about-title-text', 'Over ons', 'About us')]),
    element('about-text', 'p', [text('about-text-text', 'Wij zijn Voorbeeld.', 'We are Example.')]),
    {
      id: 'about-feature',
      type: 'component',
      component: 'feature',
      variant: 'raised',
      props: { title: { kind: 'literal', value: { nl: 'Onze werkplaatsen', en: 'Our workshops' } } },
      slots: { body: [element('about-feature-text', 'p', [text('about-feature-text-text', 'Drie werkplaatsen, één voorbeeld.')])] }
    },
    { id: 'about-embed', type: 'embed', html: '<p>Onze kaart <a href="/contact">vind je hier</a></p>' },
    {
      id: 'about-video',
      type: 'component',
      component: 'video-or-map',
      props: literalProps({ provider: 'vimeo', address: { nl: 'https://vimeo.com/76979871' }, title: { nl: 'Rondleiding door de werkplaats', en: 'A tour of the workshop' } })
    },
    {
      id: 'about-cta',
      type: 'component',
      component: 'call-to-action',
      variant: 'banner',
      props: {
        headline: { kind: 'literal', value: { nl: 'Kom langs', en: 'Come by' } },
        primaryLabel: { kind: 'literal', value: { nl: 'Plan een bezoek', en: 'Plan a visit' } },
        primaryLink: { kind: 'literal', value: { kind: 'url', url: '/contact' } }
      }
    },
    { id: 'about-languages', type: 'component', component: 'language-switcher', props: { label: { kind: 'literal', value: { nl: 'Taal', en: 'Language' } } } }
  ) } })
  const aboutEn = await saveEntry(ctx, PAGES, about.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: about.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, PAGES, about.id, { versionId: aboutEn.meta.latestVersionId! } as never)
  const toAbout = { kind: 'entry', collection: PAGES, id: about.id, newTab: false }

  const content = tree(
    element('hero', 'section', [
      element('hero-title', 'h1', [text('hero-title-text', 'Welkom bij Voorbeeld', 'Welcome to Example')]),
      { ...element('hero-intro', 'p', [text('hero-intro-text', 'Alles op één plek.', 'Everything in one place.')]), classes: ['lead'] },
      element('hero-image', 'img', [], { src: picture, alt: { nl: 'Een blauwe lucht', en: 'A blue sky' } })
    ]),
    // Text only in Dutch: the English page shows it in Dutch.
    element('story', 'section', [
      element('story-title', 'h2', [text('story-title-text', 'Ons verhaal')]),
      element('story-text', 'p', [text('story-text-a', 'We bouwen '), element('story-strong', 'strong', [text('story-text-b', 'snelle')]), text('story-text-c', ' sites.')])
    ], { id: 'werkwijze' }),
    element('contact', 'a', [text('contact-text', 'Neem contact op', 'Contact us')], { href: '/over-ons' })
  )
  const home = await createEntry(ctx, PAGES, { data: { title: 'Welkom', slug: '', content } })
  // A class and a node's own styles (decision 0015), compiled when the page is published.
  const sheet = await getStyles(ctx)
  await saveStyles(ctx, {
    ...sheet,
    classes: [...sheet.classes, { id: 'lead', name: 'Lead', rules: [{ declarations: { 'font-size': { kind: 'length', value: 1.25, unit: 'rem' } } }] }],
    local: { ...sheet.local, [home.id]: { 'story-title': { rules: [{ declarations: { color: { kind: 'color', hex: '#0b6e4f' } } }] } } }
  })
  // The own styles are a new version of the page (WS-AI U1): the translation starts from it.
  const styled = await getEntry(ctx, PAGES, home.id)
  const homeEn = await saveEntry(ctx, PAGES, home.id, { data: { title: 'Welcome' }, baseVersionId: styled.meta.latestVersionId, locale: 'en' })
  await publishEntry(ctx, PAGES, home.id, { versionId: homeEn.meta.latestVersionId! } as never)

  const notFound = await createEntry(ctx, PAGES, { data: { title: 'Niet gevonden', slug: '404', content: tree(
    element('missing', 'p', [text('missing-text', 'Deze pagina is verhuisd of bestaat niet meer.', 'This page has moved or no longer exists.')])
  ) } })
  await publishEntry(ctx, PAGES, notFound.id, {})

  await createRedirect(ctx, { from: '/team', to: '/over-ons' })
  // A path with a non-ASCII character (redirects.md).
  await createRedirect(ctx, { from: '/café', to: '/over-ons' })
  // Hidden from search engines.
  const searchPage = await createEntry(ctx, PAGES, { data: { title: 'Zoeken', slug: 'zoeken', seo: { noindex: true }, content: tree(
    element('search-title', 'h1', [text('search-title-text', 'Zoeken')]),
    {
      id: 'search-box',
      type: 'component',
      component: 'search',
      props: Object.fromEntries(Object.entries({ label: 'Zoek op deze site', buttonLabel: 'Zoeken', found: 'gevonden', noResults: 'Niets gevonden.' }).map(([name, nl]) => [name, { kind: 'literal', value: { nl } }]))
    }
  ) } })
  await publishEntry(ctx, PAGES, searchPage.id, {})
  // A scroll scene from its starter, five screens long, between a heading and a closing line.
  await addStarter(ctx, 'pinned-scene', { locale: 'nl' })
  const scene = await createEntry(ctx, PAGES, { data: { title: 'Scène', slug: 'scene', content: tree(
    element('scene-title', 'h1', [text('scene-title-text', 'Hoe een pagina ontstaat')]),
    { id: 'scene', type: 'component', component: 'pinned-scene', variant: 'five', props: {} },
    element('scene-after', 'p', [text('scene-after-text', 'En dan staat hij live.')])
  ) } })
  await publishEntry(ctx, PAGES, scene.id, {})
  // The account's pages (layout plan step 2), hidden from search engines: signing in, with My account beside it for
  // whoever is signed in; creating an account, where the confirmation email links back; a new password, where the
  // reset email does. Their starters link to each other at /account, /sign-up and /reset-password.
  for (const name of ['sign-in', 'sign-up', 'reset-password', 'my-account']) await addStarter(ctx, name, { locale: 'nl' })
  // The account page also shows a visitor's own appointments and orders, from the starters those modules give for it,
  // when they are installed and on (their site tests), with their defaults.
  const forAccount: { name: string, props: Record<string, unknown> }[] = []
  for (const given of (await listStarters(ctx, 'nl')).filter(starter => starter.plugin && ACCOUNT_STARTERS.includes(starter.name))) {
    const component = await addStarter(ctx, given.name, { locale: 'nl' })
    forAccount.push({ name: component.name, props: literalProps(component.defaults) })
  }
  const accountPage = async (slug: string, [nl, en]: [string, string], components: (string | { name: string, props: Record<string, unknown> })[]) => {
    const created = await createEntry(ctx, PAGES, { data: { title: nl, slug, seo: { noindex: true }, content: tree(
      element(`${slug}-title`, 'h1', [text(`${slug}-title-text`, nl, en)]),
      ...components.map(part => (typeof part === 'string'
        ? { id: `${slug}-${part}`, type: 'component', component: part }
        : { id: `${slug}-${part.name}`, type: 'component', component: part.name, props: part.props }) as never)
    ) } })
    const translated = await saveEntry(ctx, PAGES, created.id, { data: { title: en }, baseVersionId: created.meta.latestVersionId, locale: 'en' })
    await publishEntry(ctx, PAGES, created.id, { versionId: translated.meta.latestVersionId! } as never)
  }
  await accountPage('account', ['Mijn account', 'My account'], ['sign-in', 'my-account', ...forAccount])
  await accountPage('sign-up', ['Account maken', 'Create account'], ['sign-up'])
  await accountPage('reset-password', ['Nieuw wachtwoord', 'New password'], ['reset-password'])
  for (const [title, date] of [['De werkplaats is open', '2026-10-01'], ['Nieuwe fietsenrekken', '2026-10-15']] as const) {
    const post = await createEntry(ctx, POSTS, { data: { title, slug: title.toLowerCase().replace(/\W+/g, '-'), date } })
    await publishEntry(ctx, POSTS, post.id, {})
  }
  // A quiet footer of its own for the news page, whose line fades in as the page opens (its Motion tab): played with
  // the page's own animations, from one script.
  const quietFooter = await createEntry(ctx, PARTS, { data: { title: 'Rustig', kind: 'footer', content: tree(
    element('quiet-root', 'footer', [element('quiet-line', 'p', [text('quiet-line-text', 'Voorbeeld, rustig aan de rand van de stad')])])
  ) } })
  await saveTreeInteractions(ctx, `part-${quietFooter.id}`, { interactions: [
    { id: 'line-in', trigger: { on: 'load' }, targets: ['quiet-line'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 600, unit: 'ms' } } } }
  ] })
  await publishEntry(ctx, PARTS, quietFooter.id, {})
  // Its title, the site's name (when it has one) and the newest posts, from data (editor plan C4).
  const news = await createEntry(ctx, PAGES, { data: { title: 'Nieuws', slug: 'nieuws', layout: { footer: quietFooter.id }, content: tree(
    element('news-title', 'h1', [bound('news-title-text', 'entry', 'title')]),
    // The colour-mode switch (UI review 6b): shows the mode the page is in, its words in Dutch.
    { id: 'news-mode', type: 'component', component: 'shade:mode-switch', props: {}, slots: {} },
    {
      id: 'news-named',
      type: 'if',
      condition: { kind: 'binding', expression: { type: 'binary', operator: '!=', left: { type: 'path', root: 'site', keys: ['name'] }, right: { type: 'literal', value: '' } } },
      then: [element('news-text', 'p', [text('news-text-text', 'Wat er speelt in '), bound('news-text-site', 'site', 'name')])]
    },
    {
      id: 'news-posts',
      type: 'each',
      source: { kind: 'literal', value: { source: `collection:${POSTS}`, parameters: { limit: 6 } } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] },
      children: [element('news-post', 'article', [
        element('news-post-title', 'h2', [bound('news-post-title-text', 'post', 'title')]),
        { ...element('news-post-link', 'a', [text('news-post-link-text', 'Lees verder')]), attributes: { href: { kind: 'binding', expression: { type: 'path', root: 'post', keys: ['path'] } } } }
      ])],
      empty: [element('news-none', 'p', [text('news-none-text', 'Nog geen nieuws.')])]
    },
    // Per visitor: a greeting by name for the signed-in, a way to sign in for the others.
    {
      id: 'news-greeting',
      type: 'island',
      render: 'server',
      children: [{
        id: 'news-signed-in',
        type: 'if',
        condition: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['signedIn'] } },
        then: [element('news-hello', 'p', [text('news-hello-text', 'Welkom terug, '), bound('news-hello-name', 'visitor', 'name')])],
        else: [element('news-sign-in', 'a', [text('news-sign-in-text', 'Log in voor je eigen overzicht')], { href: '/account' })]
      }]
    },
    // In the browser: a button that shows and hides more.
    {
      id: 'news-more',
      type: 'island',
      render: 'client',
      state: { open: { type: 'boolean', initial: { kind: 'literal', value: false } } },
      children: [
        { ...element('news-more-button', 'button', [text('news-more-button-text', 'Toon meer')], { type: 'button' }), events: [{ on: 'click', actions: [{ action: 'toggleState', state: 'open' }] }] },
        {
          id: 'news-more-shown',
          type: 'if',
          condition: { kind: 'binding', expression: { type: 'path', root: 'state', keys: ['open'] } },
          // An icon in the part the browser shows (UI review 6b): its SVG comes from the server, the browser writes it.
          then: [element('news-more-text', 'p', [{ id: 'news-more-icon', type: 'component', component: 'shade:icon', props: { name: { kind: 'literal', value: 'bike' } }, slots: {} }, text('news-more-text-text', 'Elke maand een nieuw fietsenrek.')])]
        }
      ]
    }
  ) } })
  // Its animations (editor plan C7): the title fades in as the page opens, and "Toon meer" plays a wave from its island.
  const ms = (value: number) => ({ kind: 'time', value, unit: 'ms' })
  const opacity = (value: number) => ({ opacity: { kind: 'number', value } })
  await saveTreeInteractions(ctx, news.id, { interactions: [
    { id: 'title-in', trigger: { on: 'load' }, targets: ['news-title'], animation: { kind: 'keyframes', keyframes: [opacity(0), opacity(1)], timing: { duration: ms(600) } } },
    { id: 'wave', trigger: { on: 'action' }, targets: ['news-more-button'], animation: { kind: 'keyframes', keyframes: [{ rotate: { kind: 'angle', value: 0, unit: 'deg' } }, { rotate: { kind: 'angle', value: 10, unit: 'deg' } }], timing: { duration: ms(2000), direction: 'alternate', iterations: 2 } } }
  ] })
  const newsTree = news.data.content as { nodes: { id: string, children?: { id: string, events?: { on: string, actions: unknown[] }[] }[] }[] }
  const button = newsTree.nodes.find(node => node.id === 'news-more')!.children!.find(node => node.id === 'news-more-button')!
  button.events![0]!.actions.push({ action: 'playInteraction', interaction: 'wave' })
  // The animations are a new version of the page (WS-AI U1): the island's save starts from it.
  const animated = await getEntry(ctx, PAGES, news.id)
  await saveEntry(ctx, PAGES, news.id, { data: { ...animated.data, content: newsTree }, baseVersionId: animated.meta.latestVersionId })
  await publishEntry(ctx, PAGES, news.id, {})
  // The posts' item template: each post's own page shows its title and its own address.
  const postTemplate = await createEntry(ctx, PAGES, { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: POSTS, itemPath: 'berichten', content: tree(
    element('post-title', 'h1', [bound('post-title-text', 'entry', 'title')]),
    element('post-address', 'p', [text('post-address-label', 'Adres: '), bound('post-address-text', 'entry', 'path')])
  ) } })
  await publishEntry(ctx, PAGES, postTemplate.id, {})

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

  // The starters other modules give the editor (SHADE decision 0012), each added and on a page of its own at /<name>
  // (`/appointments-booking`) with its defaults, published (so it passes the accessibility check), for their site tests.
  // One with a pick waits for `seedSiteLast`, once its giver's seed published its items.
  for (const given of (await listStarters(ctx, 'nl')).filter(starter => starter.plugin && !starter.pick)) {
    await givenPage(ctx, given.added ? await getComponent(ctx, given.name) : await addStarter(ctx, given.name, { locale: 'nl' }))
  }

  // The site tests' own data (SHADE's seed wrote the rest): the home page on the canvas.
  const written = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as Record<string, unknown>
  writeFileSync(PREVIEW_FILE, JSON.stringify({ ...written, canvas: (await createCanvasLink(ctx, home.id)).url }))
}

/** A given starter's component on a page of its own at /<its name>, with its defaults, published. */
async function givenPage(ctx: ServiceContext, component: LibraryEntry): Promise<void> {
  const page = await createEntry(ctx, PAGES, { data: { title: component.label, slug: component.name, content: tree({ id: 'given', type: 'component', component: component.name, props: literalProps(component.defaults) }) } })
  await publishEntry(ctx, PAGES, page.id, {})
}

/**
 * Once every module's seed ran (SHADE's e2e/modules.ts): the starters with a pick (SHADE decision 0012 point 26), once
 * per item their giver's seed published, each on a page at /<its component's name> (`/forms-form-contact`). One at a
 * time: the seed's pool may hold one connection.
 */
export async function seedSiteLast(ctx: ServiceContext): Promise<void> {
  for (const given of (await listStarters(ctx, 'nl')).filter(starter => starter.plugin && starter.pick)) {
    for (const item of await listStarterPicks(ctx, given.name)) {
      await givenPage(ctx, item.added ? await getComponent(ctx, pickedName(given.name, item)) : await addStarter(ctx, given.name, { locale: 'nl', item: item.id }))
    }
  }
}
