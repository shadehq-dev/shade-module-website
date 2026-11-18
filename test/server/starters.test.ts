import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/plugin-sdk/testing'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../../shared/collections.ts'
import type { LibraryEntry } from '../../shared/components.ts'
import { createComponent, getComponent, updateComponent } from '../../server/components.ts'
import { addStarter, listStarters } from '../../server/starters/index.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { emptyStyleSheet } from '@shadestack/styles'
import { sql } from 'drizzle-orm'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'
import type { NodeTree } from '@shadestack/tree'
import { pageHtml, resolvePage } from '@shadestack/render'
import { CONFORMANCE_WORDS } from '@shadestack/render/conformance'
import { EMBED_CONSENT_CATEGORIES } from '../../shared/embeds.ts'
import website from '../../plugin.ts'

/*
 * The starter components (editor plan C5b; Search, Form and the language switcher C5c): the old blocks rebuilt from elements, added by an admin when they choose,
 * each an ordinary component once added, with its own styles and its variants' classes; every one of them used on a
 * page that saves, publishes and passes the accessibility check.
 */
describe('the starter components', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')
  const POSTS_SOURCE = `collection:${POSTS}`

  /** A published form of the form builder: a required name, an optional question, a choice, radio buttons and consent. */
  async function contactForm(publish = true) {
    const form = await createEntry(admin(), 'forms', { data: {
      title: 'Contact & vragen',
      fields: [
        { label: 'Naam', type: 'text', required: true },
        { label: 'Vraag', type: 'textarea', required: false, help: 'Zo kort als je wilt' },
        { label: 'Dag', type: 'select', required: false, options: 'Zaterdag\nZondag' },
        { label: 'Onderwerp', type: 'radio', required: true, options: 'Een vraag\nEen demo' }
      ],
      submitLabel: 'Verstuur',
      successMessage: 'Dank je, we antwoorden snel.',
      consent: 'Ik ga akkoord met de privacyverklaring.'
    } })
    if (publish) await publishEntry(admin(), 'forms', form.id, {})
    return form.id
  }

  /** An instance of `component` with its required properties set to its defaults, or to `props`. */
  const instance = (id: string, component: LibraryEntry, props: Record<string, unknown> = {}) => {
    const values: Record<string, unknown> = {}
    for (const [name, property] of Object.entries(component.props)) {
      if (Object.hasOwn(props, name)) values[name] = { kind: 'literal', value: props[name] }
      else if (property.required) values[name] = { kind: 'literal', value: component.defaults[name] }
    }
    return { id, type: 'component', component: component.name, props: values }
  }

  it('are listed for editors, and added by admins only', async () => {
    const listed = await listStarters(site.ctx('editor'), 'nl')
    expect(listed.map(starter => starter.name)).toEqual(['section', 'spacer', 'columns', 'grid', 'text', 'hero', 'call-to-action', 'feature-item', 'features', 'faq-item', 'faq', 'download', 'video-or-map', 'list', 'cards', 'account', 'sign-in', 'sign-up', 'reset-password', 'my-account', 'search', 'form', 'language-switcher'])
    expect(listed.find(starter => starter.name === 'hero')).toEqual({ name: 'hero', label: 'Opening', added: false })
    expect(listed.find(starter => starter.name === 'form')).toEqual({ name: 'form', label: 'Formulier', form: true })
    expect(listed.find(starter => starter.name === 'list')).toEqual({ name: 'list', label: 'Lijst', source: true })
    await expect(addStarter(site.ctx('editor'), 'hero', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(addStarter(admin(), 'nope', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('name the languages by their code in capitals, with their own name as the description (UI review 6a)', async () => {
    const switcher = await addStarter(admin(), 'language-switcher', { locale: 'en' })
    const tree = JSON.stringify(switcher.tree)
    // The text of the current language and of each link: upper(language.code).
    const code = JSON.stringify({ args: [{ keys: ['code'], root: 'language', type: 'path' }], name: 'upper', type: 'call' })
    expect(tree.split(code)).toHaveLength(3)
    // Both carry the name as their title.
    const name = JSON.stringify({ kind: 'binding', expression: { keys: ['name'], root: 'language', type: 'path' } })
    expect(tree.split(`"title":${name}`)).toHaveLength(3)
  })

  it('become ordinary components, with their own styles and their variants\' classes, in the admin\'s language', async () => {
    const hero = await addStarter(admin(), 'hero', { locale: 'nl' })
    expect(hero).toMatchObject({ name: 'hero', label: 'Opening', defaultVariant: 'centered', variants: { split: { label: 'Tekst links, afbeelding rechts', classes: ['hero-split'] } } })
    expect(hero.props.headline).toEqual({ type: 'text', label: 'Kop', required: true })
    // Every language of the site: its own file, else the site's default language (here Dutch).
    expect(hero.defaults.headline).toEqual({ nl: 'Een kop die zegt wat je doet', en: 'A headline that says what you do', de: 'Een kop die zegt wat je doet' })
    const styles = await getStyles(admin())
    expect(styles.classes.map(item => item.id)).toEqual(expect.arrayContaining(['hero-centered', 'hero-split']))
    expect(Object.keys(styles.local?.['component-hero'] ?? {})).toEqual(expect.arrayContaining(['hero-root', 'hero-title', 'hero-primary']))
    expect((await listStarters(admin(), 'en')).find(starter => starter.name === 'hero')?.added).toBe(true)
    // Added once: the library's component is left alone.
    await expect(addStarter(admin(), 'hero', {})).rejects.toMatchObject({ code: 'CONFLICT' })
    // Changed like any other.
    const { name: _name, updatedAt, ...input } = hero
    await updateComponent(admin(), 'hero', { ...input, label: 'Banner', revision: updatedAt })
    expect((await getComponent(admin(), 'hero')).label).toBe('Banner')
  })

  it('bring the components their slots take, and leave those the library has', async () => {
    await addStarter(admin(), 'faq', {})
    expect((await getComponent(admin(), 'faq-item')).label).toBe('Question')
    expect((await getComponent(admin(), 'faq')).slots.questions).toEqual({ label: 'Questions', allow: ['faq-item'] })
    // A feature item made before is kept as it is.
    await createComponent(admin(), 'feature-item', {
      label: 'My feature',
      tree: { version: 2, nodes: [{ id: 'f', type: 'element', tag: 'h3', children: [{ id: 'ft', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'props', keys: ['title'] } } }] }] },
      props: { title: { type: 'text', label: 'Title', required: true }, text: { type: 'text', label: 'Text' } }
    })
    await addStarter(admin(), 'features', {})
    expect((await getComponent(admin(), 'feature-item')).label).toBe('My feature')
  })

  it('show a data source chosen when List and Cards are added, once per source', async () => {
    await expect(addStarter(admin(), 'list', {})).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(addStarter(admin(), 'list', { source: 'collection:nope' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const list = await addStarter(admin(), 'list', { source: POSTS_SOURCE })
    expect(list).toMatchObject({ name: `list-${POSTS}`, label: 'List: Posts', props: { items: { type: 'source', source: POSTS_SOURCE } } })
    await expect(addStarter(admin(), 'list', { source: POSTS_SOURCE })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('build Form from a published form, its texts in the site\'s languages, sent to that form, once per form (C5c)', async () => {
    const id = await contactForm()
    await expect(addStarter(admin(), 'form', {})).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(addStarter(admin(), 'form', { form: await contactForm(false) })).rejects.toMatchObject({ code: 'VALIDATION' })
    const form = await addStarter(admin(), 'form', { locale: 'nl', form: id })
    expect(form).toMatchObject({ name: 'form-contact-vragen', label: 'Formulier: Contact & vragen' })
    const tree = JSON.stringify(form.tree)
    expect(tree).toContain('"action":"sendForm"')
    expect(tree).toContain(`"to":"${id}"`)
    for (const name of ['f0', 'f1', 'f2', 'f3', 'website', 'consent']) expect(tree).toContain(JSON.stringify({ kind: 'literal', value: name }))
    // A language without a translation shows the form's own texts.
    expect(tree).toContain(JSON.stringify({ de: 'Naam', en: 'Naam', nl: 'Naam' }))
    expect(tree).toContain(JSON.stringify({ kind: 'literal', value: 'Zondag' }))
    // Radio buttons: a fieldset named by its legend, a label around each button, each sending its choice.
    const fieldset = tree.slice(tree.indexOf('"tag":"fieldset"'))
    expect(fieldset).toContain('"tag":"legend"')
    for (const value of ['radio', 'f3', 'Een vraag', 'Een demo']) expect(fieldset).toContain(JSON.stringify({ kind: 'literal', value }))
    await expect(addStarter(admin(), 'form', { form: id })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('all go on one page, with an embed, that saves, publishes and passes the accessibility check', async () => {
    const names = ['section', 'spacer', 'columns', 'grid', 'text', 'hero', 'call-to-action', 'features', 'faq', 'download', 'video-or-map', 'account', 'sign-in', 'sign-up', 'reset-password', 'my-account', 'search', 'language-switcher']
    for (const name of names) await addStarter(admin(), name, { locale: 'nl' })
    const form = await addStarter(admin(), 'form', { locale: 'nl', form: await contactForm() })
    const list = await addStarter(admin(), 'list', { locale: 'nl', source: POSTS_SOURCE })
    const cards = await addStarter(admin(), 'cards', { locale: 'nl', source: POSTS_SOURCE })
    const post = await createEntry(admin(), POSTS, { data: { title: 'Nieuwe werkplaats', slug: 'nieuwe-werkplaats', excerpt: 'De voorbeeld groeit.' } })
    await publishEntry(admin(), POSTS, post.id, {})

    const library = Object.fromEntries(await Promise.all([...names, list.name, cards.name, form.name].map(async name => [name, await getComponent(admin(), name)] as const)))
    const nodes = [
      { ...instance('hero', library.hero!), variant: 'split' },
      instance('section', library.section!),
      { ...instance('spacer', library.spacer!), variant: 'small' },
      instance('columns', library.columns!),
      { ...instance('grid', library.grid!), variant: 'two' },
      instance('text', library.text!),
      { ...instance('cta', library['call-to-action']!), variant: 'banner' },
      instance('features', library.features!),
      { ...instance('faq', library.faq!), variant: 'two-columns' },
      instance('download', library.download!, { file: { kind: 'url', url: '/uploads/brochure.pdf' }, title: { nl: 'Brochure' } }),
      instance('video', library['video-or-map']!, { address: { nl: 'https://www.youtube.com/watch?v=abc123' }, title: { nl: 'Onze werkplaats' } }),
      instance('list', library[list.name]!, { items: { source: POSTS_SOURCE, parameters: { limit: 3 } } }),
      instance('cards', library[cards.name]!),
      instance('account', library.account!),
      // The account's parts (layout plan step 2): forms with password fields, which only the account action sends.
      instance('sign-in', library['sign-in']!),
      instance('sign-up', library['sign-up']!),
      instance('reset-password', library['reset-password']!),
      instance('my-account', library['my-account']!),
      instance('search', library.search!),
      instance('form', library[form.name]!, { headline: { nl: 'Vraag het ons' } }),
      instance('languages', library['language-switcher']!),
      // An embed, which an admin may add: its publish's checks take it too.
      { id: 'map', type: 'embed', html: '<p>Onze kaart</p>' }
    ]
    const page = await createEntry(admin(), PAGES, { data: { title: 'Alles', slug: 'alles', content: { version: 2, nodes } } })
    try {
      await publishEntry(admin(), PAGES, page.id, {})
    } catch (error) {
      throw new Error(JSON.stringify((error as { issues?: unknown }).issues ?? error))
    }
    const published = await site.read<PublishedPage>('/pages/by-slug', { slug: 'alles' })
    // The page carries every component it uses, the item components its starters hold too.
    expect(Object.keys(published.components).sort()).toEqual([...names, list.name, cards.name, form.name, 'faq-item', 'feature-item'].sort())
  })

  it('places a pasted YouTube, Vimeo or OpenStreetMap address as an embed behind its provider\'s consent (SHADE decision 0018 point 6)', async () => {
    await addStarter(admin(), 'video-or-map', { locale: 'nl' })
    const component = await getComponent(admin(), 'video-or-map')
    const render = (props: Record<string, unknown>) => {
      const tree = { version: 2, nodes: [instance('v', component, props)] } as NodeTree
      return pageHtml(resolvePage({
      tree,
      components: { 'video-or-map': { tree: component.tree, interface: { props: component.props, slots: component.slots }, defaults: component.defaults } },
      locale: 'nl',
      // The site data's words, which an embed's notice says (SHADE batch ES2b).
      words: CONFORMANCE_WORDS,
      consent: EMBED_CONSENT_CATEGORIES.map(category => ({ key: `website.${category.key}`, label: category.key, hosts: category.hosts, privacyUrl: category.privacyUrl }))
      }))
    }
    const youtube = render({ address: { nl: ' https://www.youtube.com/watch?v=abc123 ' }, title: { nl: 'Onze werkplaats' } })
    expect(youtube).toContain('data-shade-embed="website.youtube" data-shade-embed-src="https://www.youtube-nocookie.com/embed/abc123"')
    expect(youtube).toContain('href="https://policies.google.com/privacy"')
    expect(render({ provider: 'youtube', address: { nl: 'https://youtu.be/abc123' }, title: { nl: 'Kort' } })).toContain('data-shade-embed-src="https://www.youtube-nocookie.com/embed/abc123"')
    expect(render({ provider: 'vimeo', address: { nl: 'https://vimeo.com/76979871' }, title: { nl: 'Rondleiding' } })).toContain('data-shade-embed="website.vimeo" data-shade-embed-src="https://player.vimeo.com/video/76979871"')
    const map = render({ provider: 'openstreetmap', address: { nl: 'https://www.openstreetmap.org/export/embed.html?bbox=4.88,52.36,4.90,52.37' }, title: { nl: 'Onze winkel' }, ratio: '4:3' })
    expect(map).toContain('class="shade-embed shade-embed--4x3" data-shade-embed="website.maps"')
    // An address of another provider than the one chosen renders nothing.
    expect(render({ provider: 'vimeo', address: { nl: 'https://www.youtube.com/watch?v=abc123' }, title: { nl: 'Mis' } })).not.toContain('shade-embed')
  })

  it('declares each provider as a consent category with its frame host as a site source (SHADE decision 0018 point 6)', () => {
    expect(website.consent?.categories?.map(category => category.key)).toEqual(['youtube', 'vimeo', 'maps'])
    expect(website.allowedSources?.site?.frame).toEqual(['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.openstreetmap.org'])
    for (const category of website.consent?.categories ?? []) expect(category.privacyUrl).toMatch(/^https:\/\//)
  })

  it('never put back styles saved while a starter is added (W1): the starter waits for the save and adds to what it stored', async () => {
    await saveLatestStyles(admin(), emptyStyleSheet())
    const read = await getStyles(admin())
    // The styles' save has written its sheet and stops before it commits (at its audit entry) while a starter is added.
    const release = await holdLock(site.test.db, sql`lock table audit_log in exclusive mode`)
    const saving = saveStyles(admin(), { ...read, classes: [...read.classes, { id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'color-primary' } } }] }] })
    await untilWaiting(site.test.db, 1, saving)
    const adding = addStarter(admin(), 'hero', { locale: 'nl' })
    await untilWaiting(site.test.db, 2, adding)
    await release()
    expect(await Promise.all([outcomeOf(saving), outcomeOf(adding)])).toEqual(['ok', 'ok'])
    const classes = (await getStyles(admin())).classes.map(item => item.id)
    // Both are kept: the class the save added and the starter's own.
    expect(classes).toContain('note')
    expect(classes.length).toBeGreaterThan(1)
  })
})
