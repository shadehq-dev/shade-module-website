import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, setCustomRoles, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { getEntry, getPublicEntry, publishEntry, saveEntry, SYSTEM_ACTOR_ID, type ServiceContext, type ShadeError } from '@shadestack/plugin-sdk/server'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { createComponent } from '../../server/components.ts'
import type { ComponentInput } from '../../shared/components.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * The content check (`website:tree`, server/trees.ts; moved from core's tree field on 7 November 2026): what a page's
 * or a header's or footer's tree may hold, checked with the site's languages, the component library, the published
 * forms, the visitor routes and the data sources, at every save and publish; who may add embeds; what builders and
 * content editors may change against the stored page; and the media types each place takes. The site is Dutch, with
 * English and German.
 */
describe.skipIf(!TEST_DATABASE_URL)('the content check', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    setCustomRoles([])
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')
  const text = (id: string, value: Record<string, string>) => ({ id, type: 'text', value: { kind: 'literal', value } })
  const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
  const section = tree({
    id: 'intro',
    type: 'element',
    tag: 'section',
    classes: ['intro'],
    children: [
      { id: 'heading', type: 'element', tag: 'h2', children: [text('heading-text', { nl: 'Welkom', en: 'Welcome' })] },
      { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/contact' } }, children: [text('more-text', { nl: 'Contact' })] }
    ]
  })
  let pages = 0
  const page = (ctx: ServiceContext, content: unknown) => createEntry(ctx, PAGES, { data: { title: 'Pagina', slug: `pagina-${++pages}`, content } })

  /** The issues of a refused write, as `{ path, message }`. */
  const refused = async (write: Promise<unknown>) => {
    try {
      await write
    } catch (error) {
      return (error as ShadeError).issues ?? []
    }
    throw new Error('saved')
  }
  const messages = async (write: Promise<unknown>) => (await refused(write).catch(() => [])).map(issue => issue.message)

  /** A card: a required title. */
  const card: ComponentInput = {
    label: 'Card',
    tree: tree({ id: 'root', type: 'element', tag: 'article', children: [{ id: 'title', type: 'element', tag: 'h3', children: [{ id: 'title-text', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'props', keys: ['title'] } } }] }] }) as never,
    props: { title: { type: 'text', label: 'Title', required: true } },
    slots: {},
    variants: {},
    defaults: {}
  }
  const instance = (id: string, props: Record<string, unknown> = { title: { kind: 'literal', value: { nl: id } } }) => ({ id, type: 'component', component: 'card', props })

  it('saves elements and text in the site\'s languages, and publishes the tree as it was checked', async () => {
    const created = await page(admin(), section)
    expect((await getEntry(admin(), PAGES, created.id)).data.content).toEqual(section)
    const changed = tree({ id: 'quote', type: 'element', tag: 'blockquote', children: [text('quote-text', { nl: 'Goed gedaan' })] })
    await saveEntry(admin(), PAGES, created.id, { data: { ...created.data, content: changed }, baseVersionId: created.meta.latestVersionId })
    await publishEntry(admin(), PAGES, created.id, {})
    expect((await getPublicEntry(admin(), PAGES, created.id)).data.content).toEqual(changed)
  })

  it('starts empty, and migrates a tree of an older schema version', async () => {
    expect((await createEntry(admin(), PAGES, { data: { title: 'Leeg', slug: 'leeg' } })).data.content).toEqual(tree())
    const old = await page(admin(), { version: 1, nodes: [{ id: 'p', type: 'element', tag: 'p', children: [text('p-text', { nl: 'Oud' })] }] })
    expect(old.data.content).toMatchObject({ version: 2, nodes: [{ id: 'p' }] })
  })

  it('refuses text without the default language, or in a language the site doesn\'t have', async () => {
    expect(await refused(page(admin(), tree(text('t', { en: 'Welcome' }))))).toEqual([expect.objectContaining({ path: expect.stringMatching(/^data\.content\.nodes\.0/) })])
    expect((await refused(page(admin(), tree(text('t', { nl: 'Welkom', fr: 'Bienvenue' })))))[0]!.path).toMatch(/^data\.content\.nodes\.0/)
  })

  it('refuses scripts, components the library doesn\'t have, and bindings to what isn\'t there', async () => {
    const script = tree({ id: 's', type: 'element', tag: 'script', children: [] })
    const binding = tree({ id: 'b', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['price'] } } })
    for (const content of [script, tree(instance('hero')), binding]) expect((await refused(page(admin(), content))).length).toBeGreaterThan(0)
  })

  it('takes component instances from the library, checked against it', async () => {
    expect((await refused(page(admin(), tree(instance('one'))))).length).toBeGreaterThan(0)
    await createComponent(admin(), 'card', card)
    expect((await page(admin(), tree(instance('one')))).data.content).toEqual(tree(instance('one')))
    // A property the component doesn't have, a required one missing.
    expect(await refused(page(admin(), tree(instance('one', { title: { kind: 'literal', value: { nl: 'Touw' } }, price: { kind: 'literal', value: 3 } }))))).not.toEqual([])
    expect(await refused(page(admin(), tree(instance('one', {}))))).not.toEqual([])
  })

  it('takes embeds only from whoever may manage them; others keep them as they are, and a publish keeps them', async () => {
    setCustomRoles([{ key: 'writer', actions: [`collections.${PAGES}.read`, `collections.${PAGES}.update`, `collections.${PAGES}.create`, 'website.pages.design'] }])
    const writer = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Writer', customRole: 'writer' } })
    const paragraph = (words: string) => ({ id: 'p', type: 'element', tag: 'p', children: [text('p-text', { nl: words })] })
    const content = (html: string, words = 'Kaart') => tree({ id: 'e', type: 'embed', html }, paragraph(words))
    expect(await messages(page(writer, content('<b>Hier</b>')))).toEqual(['Only someone who may embed HTML adds or changes an embed'])
    const created = await page(admin(), content('<b>Hier</b>'))
    const kept = await saveEntry(writer, PAGES, created.id, { data: { ...created.data, content: content('<b>Hier</b>', 'Plattegrond') }, baseVersionId: created.meta.latestVersionId })
    expect(kept.data.content).toEqual(content('<b>Hier</b>', 'Plattegrond'))
    expect(await refused(saveEntry(writer, PAGES, created.id, { data: { ...kept.data, content: content('<b>Daar</b>') }, baseVersionId: kept.meta.latestVersionId })))
      .toEqual([{ path: 'data.content', message: 'Only someone who may embed HTML adds or changes an embed' }])
    await publishEntry(admin(), PAGES, created.id, {})
    expect((await getPublicEntry(admin(), PAGES, created.id)).data.content).toEqual(content('<b>Hier</b>', 'Plattegrond'))
  })

  it('holds builders and content editors to their role and the locks, against what is stored, on headers and footers too', async () => {
    await createComponent(admin(), 'card', card)
    setCustomRoles([
      { key: 'builder', actions: [`collections.${PAGES}.read`, `collections.${PAGES}.update`, `collections.${PARTS}.read`, `collections.${PARTS}.update`, 'website.pages.build'] },
      { key: 'writer', actions: [`collections.${PAGES}.read`, `collections.${PAGES}.update`] }
    ])
    const as = (customRole: string) => site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: customRole, customRole } })
    const locked = { ...(section.nodes[0] as { children: Record<string, unknown>[] }), locks: { structure: true, styles: true } }
    const created = await page(admin(), tree(locked, instance('one')))
    const save = (ctx: ServiceContext, content: unknown) => saveEntry(ctx, PAGES, created.id, { data: { ...created.data, content }, baseVersionId: created.meta.latestVersionId })
    // A content editor changes texts, not what is on the page.
    const reworded = { ...locked, children: [locked.children[0], { ...locked.children[1], attributes: { href: { kind: 'literal', value: '/over' } } }] }
    expect(await messages(save(as('writer'), tree(reworded, instance('one'))))).toEqual([])
    expect(await messages(save(as('writer'), tree(locked, instance('one'), instance('two'))))).toEqual(['Only a builder or a designer adds to a page'])
    // A builder places components, but not elements, and not past a lock.
    expect(await messages(save(as('builder'), tree(locked, instance('one'), instance('two'))))).toEqual([])
    expect(await messages(save(as('builder'), tree(instance('one'))))).toEqual(['A builder removes components, not elements'])
    expect(await messages(save(as('builder'), tree({ ...locked, locks: undefined }, instance('one'))))).toEqual(['Only a designer sets or lifts locks'])
    // A designer (an admin holds every action) changes anything.
    expect(await messages(save(admin(), tree(instance('one'))))).toEqual([])

    const part = await createEntry(admin(), PARTS, { data: { title: 'Kop', kind: 'header', content: tree(locked) } })
    expect(await messages(saveEntry(as('builder'), PARTS, part.id, { data: { ...part.data, content: tree() }, baseVersionId: part.meta.latestVersionId }))).toEqual(['A builder removes components, not elements'])
  })

  it('sends a client island\'s form to a published form with its fields, and reads the page in each language', async () => {
    const contact = await createEntry(admin(), 'forms', { data: { title: 'Contact', fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'Vraag', type: 'textarea', required: false }], submitLabel: 'Verstuur', successMessage: 'Dank je' } })
    const draft = await createEntry(admin(), 'forms', { data: { title: 'Concept', fields: [{ label: 'Naam', type: 'text', required: true }], submitLabel: 'Verstuur', successMessage: 'Dank je' } })
    await publishEntry(admin(), 'forms', contact.id, {})
    const control = (id: string, name: string) => ({ id, type: 'element', tag: 'input', attributes: { name: { kind: 'literal', value: name } } })
    const island = (to: string, controls = [control('naam', 'f0'), control('vraag', 'f1')]) => tree({
      id: 'i',
      type: 'island',
      render: 'client',
      state: { status: { type: 'text', initial: { kind: 'literal', value: '' } } },
      children: [{
        id: 'f',
        type: 'element',
        tag: 'form',
        events: [{ on: 'submit', actions: [{ action: 'sendForm', to, status: 'status' }] }],
        children: [...controls, { id: 'b', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'submit' } }, children: [text('b-text', { nl: 'Verstuur' })] }]
      }]
    })
    expect((await page(admin(), island(contact.id))).data.content).toEqual(island(contact.id))
    // A form that isn't published, and a required field left out.
    expect(await refused(page(admin(), island(draft.id)))).toEqual([{ path: 'data.content.nodes.0.children.0.events.0.actions.0.to', message: 'There is no published form with this id' }])
    expect(await refused(page(admin(), island(contact.id, [control('vraag', 'f1')])))).toEqual([{ path: 'data.content.nodes.0.children.0.events.0.actions.0.to', message: 'The form needs its field f0' }])
    // The page in each language, for a language switcher.
    const languages = tree({ id: 'n', type: 'element', tag: 'nav', children: [{
      id: 'e',
      type: 'each',
      source: { kind: 'binding', expression: { type: 'path', root: 'page', keys: ['languages'] } },
      item: 'language',
      key: { type: 'path', root: 'language', keys: ['code'] },
      children: [{ id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['url'] } }, hreflang: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['code'] } } }, children: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'language', keys: ['name'] } } }] }]
    }] })
    await expect(page(admin(), languages)).resolves.toBeTruthy()
  })

  it('checks the data sources an Each names, and an item template\'s bindings read its item', async () => {
    const each = (source: string, parameters: Record<string, unknown> = {}) => ({ id: 'e', type: 'each', source: { kind: 'literal', value: { source, parameters } }, item: 'post', key: { type: 'path', root: 'post', keys: ['id'] }, children: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'post', keys: ['title'] } } }] })
    await page(admin(), tree({ id: 'list', type: 'element', tag: 'div', children: [each('collection:website-posts', { limit: 3 })] }))
    // Settings the source refuses (`eachSourceIssues`), and a source that doesn't exist (its items can't be read).
    expect(await refused(page(admin(), tree({ id: 'list', type: 'element', tag: 'div', children: [each('collection:website-posts', { limit: 500 })] }))))
      .toEqual([{ path: 'data.content.nodes.0.children.0.source.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
    expect((await refused(page(admin(), tree({ id: 'list', type: 'element', tag: 'div', children: [each('collection:nope')] })))).length).toBeGreaterThan(0)
    // A posts' template binds to the post it shows (its excerpt), which a normal page doesn't have.
    const excerpt = tree({ id: 'x', type: 'element', tag: 'p', children: [{ id: 'x-text', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['excerpt'] } } }] })
    expect((await refused(page(admin(), excerpt))).length).toBeGreaterThan(0)
    await expect(createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'bericht', templateFor: 'website-posts', itemPath: 'nieuws', content: excerpt } })).resolves.toBeTruthy()
  })

  it('takes media of the type each place takes, and refuses an image that isn\'t in the media library', async () => {
    const [pdf, photo, video, captions] = await site.test.db.insert(tables.media).values([
      { filename: 'menu.pdf', storageKey: 'menu.pdf', mime: 'application/pdf', size: 1, width: 0, height: 0 },
      { filename: 'team.jpg', storageKey: 'team.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'Team' },
      { filename: 'intro.mp4', storageKey: 'intro.mp4', mime: 'video/mp4', size: 1, width: 0, height: 0 },
      { filename: 'intro.vtt', storageKey: 'intro.vtt', mime: 'text/vtt', size: 1, width: 0, height: 0 }
    ]).returning()
    const file = (mediaId: string) => ({ kind: 'literal', value: { mediaId } })
    const picture = (mediaId: string) => tree({ id: 'img', type: 'element', tag: 'img', attributes: { src: file(mediaId), alt: { kind: 'literal', value: { nl: 'Een foto' } } } })
    await page(admin(), picture(photo!.id))
    expect(await refused(page(admin(), picture(pdf!.id)))).toEqual([{ path: 'data.content.nodes.0.attributes.src.value', message: 'This file is not an image' }])
    // Gone from the library: core's reference check.
    expect((await refused(page(admin(), picture('7d2f9a2e-1c4b-4c8e-9a51-3f0f1b2c3d4e')))).map(issue => issue.path)).toEqual([expect.stringMatching(/^data\.content\.nodes\.0\.attributes\.src/)])

    const player = (src: string, poster: string, track: string) => tree({
      id: 'v',
      type: 'element',
      tag: 'video',
      attributes: { src: file(src), poster: file(poster), controls: { kind: 'literal', value: true } },
      children: [{ id: 't', type: 'element', tag: 'track', attributes: { src: file(track), kind: { kind: 'literal', value: 'captions' } } }]
    })
    await page(admin(), player(video!.id, photo!.id, captions!.id))
    expect(await refused(page(admin(), player(captions!.id, video!.id, photo!.id)))).toEqual([
      { path: 'data.content.nodes.0.attributes.src.value', message: 'This type of file is not allowed here' },
      { path: 'data.content.nodes.0.attributes.poster.value', message: 'This file is not an image' },
      { path: 'data.content.nodes.0.children.0.attributes.src.value', message: 'This type of file is not allowed here' }
    ])
  })
})
