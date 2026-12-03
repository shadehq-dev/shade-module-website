import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/plugin-sdk/testing'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../../shared/collections.ts'
import type { LibraryEntry } from '../../shared/components.ts'
import { createComponent, getComponent, updateComponent } from '../../server/components.ts'
import { getTreeInteractions } from '../../server/interactions.ts'
import { addStarter, listStarters } from '../../server/starters/index.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { compileStyles, emptyStyleSheet, type LengthValue } from '@shadestack/styles'
import { sql } from 'drizzle-orm'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'
import type { NodeTree } from '@shadestack/tree'
import { resolvePage } from '@shadestack/render'
import { pageHtml } from '@shadestack/render/testing'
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
    expect(listed.map(starter => starter.name)).toEqual(['section', 'spacer', 'columns', 'grid', 'text', 'hero', 'call-to-action', 'feature-item', 'features', 'faq-item', 'faq', 'download', 'video-or-map', 'list', 'cards', 'pinned-scene', 'account', 'sign-in', 'sign-up', 'reset-password', 'my-account', 'search', 'language-switcher'])
    expect(listed.find(starter => starter.name === 'hero')).toEqual({ name: 'hero', label: 'Opening', added: false })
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

  it('all go on one page, with an embed, that saves, publishes and passes the accessibility check', async () => {
    const names = ['section', 'spacer', 'columns', 'grid', 'text', 'hero', 'call-to-action', 'features', 'faq', 'download', 'video-or-map', 'pinned-scene', 'account', 'sign-in', 'sign-up', 'reset-password', 'my-account', 'search', 'language-switcher']
    for (const name of names) await addStarter(admin(), name, { locale: 'nl' })
    const list = await addStarter(admin(), 'list', { locale: 'nl', source: POSTS_SOURCE })
    const cards = await addStarter(admin(), 'cards', { locale: 'nl', source: POSTS_SOURCE })
    const post = await createEntry(admin(), POSTS, { data: { title: 'Nieuwe werkplaats', slug: 'nieuwe-werkplaats', excerpt: 'De voorbeeld groeit.' } })
    await publishEntry(admin(), POSTS, post.id, {})

    const library = Object.fromEntries(await Promise.all([...names, list.name, cards.name].map(async name => [name, await getComponent(admin(), name)] as const)))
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
      { ...instance('scene', library['pinned-scene']!), variant: 'five' },
      instance('account', library.account!),
      // The account's parts (layout plan step 2): forms with password fields, which only the account action sends.
      instance('sign-in', library['sign-in']!),
      instance('sign-up', library['sign-up']!),
      instance('reset-password', library['reset-password']!),
      instance('my-account', library['my-account']!),
      instance('search', library.search!),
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
    expect(Object.keys(published.components).sort()).toEqual([...names, list.name, cards.name, 'faq-item', 'feature-item'].sort())
  })

  it('give a pinned scene: N screens tall with a sticky frame, a scroll timeline over the pinned stretch, in order on a phone', async () => {
    const scene = await addStarter(admin(), 'pinned-scene', { locale: 'en' })
    expect(scene).toMatchObject({ label: 'Pinned scene', defaultVariant: 'three', variants: { two: { classes: ['pinned-scene-2'] }, five: { classes: ['pinned-scene-5'] } } })
    expect(Object.keys(scene.slots).sort()).toEqual(['layer1', 'layer2', 'layer3', 'text'])
    // The marker the timeline follows: hidden from screen readers, empty, nothing in it to focus.
    const root = scene.tree.nodes[0] as { children: { id: string, tag?: string, attributes?: unknown, children?: unknown[] }[] }
    expect(root.children[0]).toMatchObject({ id: 'pinned-scene-track', tag: 'div', attributes: { 'aria-hidden': { kind: 'literal', value: 'true' } }, children: [] })

    // Its animation, stored as the editor stores one: checked, with its defaults filled in.
    const [timeline, ...more] = await getTreeInteractions(admin(), 'component-pinned-scene')
    expect(more).toEqual([])
    expect(timeline).toMatchObject({
      id: 'scene',
      trigger: { on: 'scrollProgress', node: 'pinned-scene-track', start: 0, end: 1 },
      // Never on a phone: the site starts mobile-first, so its base band.
      scope: { base: false, breakpoints: ['tablet', 'desktop'] },
      reducedMotion: 'end',
      animation: { kind: 'timeline', steps: [
        { targets: ['pinned-scene-stack'], keyframes: [{ rotateX: { kind: 'angle', value: 0, unit: 'deg' } }, { rotateX: { kind: 'angle', value: 50, unit: 'deg' } }] },
        { targets: ['pinned-scene-layer-1'], keyframes: [{ translateZ: { kind: 'length', value: 0, unit: 'px' } }, { translateZ: { kind: 'length', value: 160, unit: 'px' } }] },
        { targets: ['pinned-scene-layer-3'], keyframes: [{ translateZ: { kind: 'length', value: 0, unit: 'px' } }, { translateZ: { kind: 'length', value: -160, unit: 'px' } }] }
      ] }
    })

    // The CSS: pinned, tall and in 3D from the first breakpoint up; on a phone the parts in order, the marker gone.
    const { revision: _revision, ...styles } = await getStyles(admin())
    const compiled = compileStyles(styles)
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues))
    const css = compiled.css.replace(/\[data-s="[^:"]+:([^"]+)"\]/g, '#$1')
    const [phone, wide] = css.split('@media (min-width:768px){')
    expect(phone).toContain('#pinned-scene-track{display:none}')
    expect(phone).toContain('#pinned-scene-stage{display:grid;justify-items:center;perspective:1200px}')
    expect(phone).toContain('transform-style:preserve-3d}')
    expect(phone).toContain('backface-visibility:hidden}')
    expect(phone).not.toMatch(/sticky|vh/)
    expect(wide).toContain('.pinned-scene-2{height:200vh}')
    expect(wide).toContain('.pinned-scene-5{height:500vh}')
    expect(wide).toContain('height:100vh;position:sticky;top:0px}')
    expect(wide).toContain('#pinned-scene-track{display:block;visibility:hidden;position:absolute;top:100vh;right:0px;bottom:100vh;left:0px;pointer-events:none}')
    expect(wide).toContain('#pinned-scene-layer-1{grid-column:1;grid-row:1}')
    // Under reduced motion, laid out as on a phone at every width: nothing pinned, tall or in one cell.
    const calm = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce){'))
    expect(calm).toContain('.pinned-scene-5{height:auto}')
    expect(calm).toContain('#pinned-scene-track{display:none}')
    expect(calm).toMatch(/#pinned-scene-frame\{[^}]*position:static/)
    expect(calm).toMatch(/#pinned-scene-frame\{[^}]*height:auto/)
    expect(calm).toMatch(/#pinned-scene-frame\{[^}]*grid-template-columns:none/)
    expect(calm).toContain('#pinned-scene-layer-1{grid-column:auto;grid-row:auto}')

    // The marker spans the pinned stretch at every length: the runtime's progress through it (0 as its top enters at
    // the bottom of the screen, 1 as its bottom leaves at the top) is 0 when the section's top reaches the top of the
    // screen and 1 when its bottom reaches the bottom.
    const screen = 900
    const atTablet = (rules: { breakpoint?: string, declarations: Record<string, unknown> }[], property: string) =>
      rules.find(rule => rule.breakpoint === 'tablet')!.declarations[property] as LengthValue
    const track = styles.local!['component-pinned-scene']!['pinned-scene-track']!.rules
    for (const n of [2, 5]) {
      const height = atTablet(styles.classes.find(item => item.id === `pinned-scene-${n}`)!.rules, 'height')
      expect(height).toEqual({ kind: 'length', value: n * 100, unit: 'vh' })
      const section = height.value / 100 * screen
      const top = atTablet(track, 'top').value / 100 * screen
      const bottom = atTablet(track, 'bottom').value / 100 * screen
      const marker = section - top - bottom
      expect(marker).toBe((n - 2) * screen)
      /** The runtime's progress (`scrollProgress` on an element) with the section's top `at` pixels from the screen's. */
      const progress = (at: number) => (screen - (at + top)) / (screen + marker)
      expect(progress(0)).toBe(0)
      expect(progress(screen - section)).toBe(1)
    }
  })

  it('places a pasted YouTube, Vimeo or OpenStreetMap address as an embed behind its provider\'s consent (SHADE decision 0017 point 6)', async () => {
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

  it('declares each provider as a consent category with its frame host as a site source (SHADE decision 0017 point 6)', () => {
    expect(website.consent?.categories?.map(category => category.key)).toEqual(['youtube', 'vimeo', 'maps'])
    expect(website.allowedSources?.site?.frame).toEqual(['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.openstreetmap.org'])
    for (const category of website.consent?.categories ?? []) expect(category.privacyUrl).toMatch(/^https:\/\//)
  })

  it('never put back styles saved while a starter is added (W1): the starter waits for the save and adds to what it stored', async () => {
    await saveLatestStyles(admin(), emptyStyleSheet())
    const read = await getStyles(admin())
    // The styles' save has written its sheet and stops before it commits (at its audit entry) while a starter is added.
    const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
    const saving = saveStyles(admin(), { ...read, classes: [...read.classes, { id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'color-primary' } } }] }] })
    await untilWaiting(site.test.owner, 1, saving)
    const adding = addStarter(admin(), 'hero', { locale: 'nl' })
    await untilWaiting(site.test.owner, 2, adding)
    await release()
    expect(await Promise.all([outcomeOf(saving), outcomeOf(adding)])).toEqual(['ok', 'ok'])
    const classes = (await getStyles(admin())).classes.map(item => item.id)
    // Both are kept: the class the save added and the starter's own.
    expect(classes).toContain('note')
    expect(classes.length).toBeGreaterThan(1)
  })
})
