import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/module-sdk/testing'
import { deleteEntry, getEntry, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { PAGES, PARTS } from '../../shared/collections.ts'
import type { ComponentInput } from '../../shared/components.ts'
import { componentUses, createComponent, deleteComponent, getComponent, listComponents, updateComponent } from '../../server/components.ts'
import { createComponentCanvasLink } from '../../server/preview.ts'
import { getStyles, saveStyles } from '../../server/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { updateLatestComponent } from '../testing/components.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/module-sdk/testing'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * The component library (editor plan C5): components made, changed and removed by admins only; pages holding their
 * instances, checked against them when saved; a change refused while pages use what it removes, naming them; the
 * components a page uses given with it to the site, with their own local styles; a component alone on the canvas.
 */
describe('the component library', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')
  const text = (id: string, value: unknown) => ({ id, type: 'text', value })
  const literal = (nl: string) => ({ kind: 'literal', value: { nl } })

  /** A card: a title (a property), a body (a slot), a raised variant. */
  const card = (extra: Partial<ComponentInput> = {}): ComponentInput => ({
    label: 'Card',
    tree: { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [
      { id: 'heading', type: 'element', tag: 'h2', children: [text('heading-text', { kind: 'binding', expression: { type: 'path', root: 'props', keys: ['title'] } })] },
      { id: 'body', type: 'slot', name: 'body', fallback: [text('body-empty', literal('Nog niets'))] }
    ] }] } as never,
    props: { title: { type: 'text', label: 'Title', required: true }, note: { type: 'text', label: 'Note' } },
    slots: { body: { label: 'Body' } },
    variants: { raised: { label: 'Raised', classes: ['raised'] } },
    defaults: {},
    ...extra
  })
  const instance = (props: Record<string, unknown> = { title: literal('Touw') }, extra: Record<string, unknown> = {}) => ({ id: 'card', type: 'component', component: 'card', props, ...extra })

  async function pageWith(nodes: unknown[], slug = 'kaarten') {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Kaarten', slug, content: { version: 2, nodes } } })
    try {
      await publishEntry(admin(), PAGES, page.id, {})
    } catch (error) {
      throw new Error(JSON.stringify((error as { issues?: unknown }).issues))
    }
    return page
  }

  it('is made and changed by admins only, and read by editors', async () => {
    await expect(createComponent(site.ctx('editor'), 'card', card())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const made = await createComponent(admin(), 'card', card())
    expect(made).toMatchObject({ name: 'card', label: 'Card', props: { title: { type: 'text', label: 'Title', required: true } }, slots: { body: { label: 'Body' } }, variants: { raised: { label: 'Raised', classes: ['raised'] } } })
    expect((await listComponents(site.ctx('editor'))).map(component => component.name)).toEqual(['card'])
    await expect(createComponent(admin(), 'card', card())).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(updateComponent(site.ctx('editor'), 'card', card())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getComponent(admin(), 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('checks its tree as a component\'s: its own properties, its slots placed, never itself', async () => {
    const issues = async (input: ComponentInput) => {
      const error = await createComponent(admin(), 'card', input).then(() => null, (caught: unknown) => caught) as { code?: string, issues?: { path: string }[] } | null
      expect(error?.code).toBe('VALIDATION')
      return error!.issues!.map(issue => issue.path)
    }
    expect(await issues(card({ props: {} }))).toEqual([expect.stringMatching(/^tree\.nodes\.0\.children\.0\.children\.0\.value/)])
    expect(await issues(card({ slots: { body: { label: 'Body' }, footer: { label: 'Footer' } } }))).toEqual(['slots.footer'])
    expect(await issues(card({ slots: {} }))).toEqual(['tree'])
    expect(await issues(card({ defaults: { title: 3 } }))).toEqual(['defaults.title'])
    expect(await issues(card({ tree: { version: 2, nodes: [instance()] } as never, slots: {} }))).not.toEqual([])
  })

  it('takes instances on pages, checked against it, and gives a page the components it uses with their own styles', async () => {
    await createComponent(admin(), 'card', card())
    const page = await pageWith([instance({ title: literal('Touw') }, { slots: { body: [text('rope', literal('Sterk'))] }, variant: 'raised' })])
    // Its own local styles, under its tree id.
    const sheet = await getStyles(admin())
    await saveStyles(admin(), { ...sheet, local: { 'component-card': { heading: { rules: [{ declarations: { color: { kind: 'color', hex: '#0b6e4f' } } }] } } } })
    const published = await site.read<PublishedPage>('/pages/by-slug', { slug: 'kaarten' })
    expect(Object.keys(published.components)).toEqual(['card'])
    expect(published.components.card).toMatchObject({ variants: { raised: { classes: ['raised'] } }, localStyles: ['heading'], interface: { root: 'article' } })
    // A property it doesn't have, a required one missing, a component the library doesn't have.
    for (const nodes of [[instance({ title: literal('Touw'), price: { kind: 'literal', value: 3 } })], [instance({})], [{ ...instance(), component: 'hero' }]]) {
      const error = await saveEntry(admin(), PAGES, page.id, { data: { content: { version: 2, nodes } }, baseVersionId: page.meta.latestVersionId }).then(() => null, (caught: unknown) => caught) as { code?: string } | null
      expect(error?.code).toBe('VALIDATION')
    }
  })

  it('refuses a change that removes what pages use, naming them; and its removal while it is used', async () => {
    await createComponent(admin(), 'card', card())
    const page = await pageWith([instance({ title: literal('Touw') }, { slots: { body: [text('rope', literal('Sterk'))] }, variant: 'raised' })])
    expect(await componentUses(site.ctx().db, 'card')).toEqual([{ kind: 'page', id: page.id, label: 'Kaarten', props: ['title'], slots: ['body'], variants: ['raised'] }])

    const refused = async (input: ComponentInput) => {
      const error = await updateLatestComponent(admin(), 'card', input).then(() => null, (caught: unknown) => caught) as { code?: string, message?: string } | null
      expect(error?.code).toBe('CONFLICT')
      return error!.message
    }
    // A property set on the page: removed, or its type changed.
    const { title: _title, ...withoutTitle } = card().props
    expect(await refused(card({ props: withoutTitle, tree: { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [{ id: 'body', type: 'slot', name: 'body' }] }] } as never }))).toContain('the page Kaarten')
    expect(await refused(card({ props: { ...card().props, title: { type: 'choice', label: 'Title', choices: ['a'] } } }))).toContain('Kaarten')
    expect(await refused(card({ variants: {} }))).toContain('Kaarten')
    // A property no page sets goes; a new one comes; the labels change freely.
    const changed = await updateLatestComponent(admin(), 'card', card({ label: 'Kaart', props: { title: { type: 'text', label: 'Titel', required: true }, tone: { type: 'choice', label: 'Toon', choices: ['plain', 'loud'] } } }))
    expect(Object.keys(changed.props)).toEqual(['title', 'tone'])
    expect(changed.props.title!.label).toBe('Titel')

    await expect(deleteComponent(admin(), 'card')).rejects.toMatchObject({ code: 'CONFLICT' })
    await saveEntry(admin(), PAGES, page.id, { data: { title: 'Kaarten', slug: 'kaarten', content: { version: 2, nodes: [] } }, baseVersionId: page.meta.latestVersionId })
    await publishEntry(admin(), PAGES, page.id, {})
    await deleteComponent(admin(), 'card')
    expect(await listComponents(admin())).toEqual([])
  })

  it('shows a component alone on the canvas, on a page that hosts it, with sample values', async () => {
    await createComponent(admin(), 'card', card({ defaults: { note: { nl: 'Let op' } } }))
    await pageWith([], '')
    const link = await createComponentCanvasLink(admin(), 'card')
    expect(link.url).toMatch(/^https:\/\/preview\.example\.org\/preview\/canvas\?token=/)
    const canvas = await site.read<PublishedPage>('/canvas', { token: link.token })
    expect(canvas.component).toEqual({ name: 'card', props: { title: 'Title', note: 'Let op' } })
    expect(canvas.tree.nodes[0]).toMatchObject({ id: 'root', tag: 'article' })
    expect(Object.keys(canvas.components)).toEqual(['card'])
    await expect(createComponentCanvasLink(admin(), 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('hosts the canvas on a page outside the trash (decision 0008 point 14)', async () => {
    await createComponent(admin(), 'card', card())
    const home = await pageWith([], '')
    await pageWith([], 'over')
    // The home page went to the trash: the canvas is hosted by the page left.
    await deleteEntry(admin(), PAGES, home.id)
    const link = await createComponentCanvasLink(admin(), 'card')
    expect((await site.read<PublishedPage>('/canvas', { token: link.token })).component).toMatchObject({ name: 'card' })
  })

  it('gives a page the components of its own tree and of its header together, reading the library once', async () => {
    const badge = card({ label: 'Badge', tree: { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'span', children: [text('badge-text', literal('Nieuw'))] }] } as never, props: {}, slots: {}, variants: {} })
    await createComponent(admin(), 'badge', badge)
    await createComponent(admin(), 'card', card())
    const header = await createEntry(admin(), PARTS, { data: { title: 'Kop', kind: 'header', default: true, content: { version: 2, nodes: [{ id: 'badge', type: 'component', component: 'badge', props: {} }] } } })
    await publishEntry(admin(), PARTS, header.id, {})
    await pageWith([instance()])
    const client = (site.test.db as unknown as { $client: { options: { debug?: unknown } } }).$client
    let libraryReads = 0
    client.options.debug = (_connection: number, query: string) => {
      if (/from "website_components"(?! where)/.test(query)) libraryReads++
    }
    const published = await site.read<PublishedPage>('/pages/by-slug', { slug: 'kaarten' })
    client.options.debug = undefined
    expect(Object.keys(published.components).sort()).toEqual(['badge', 'card'])
    expect(libraryReads).toBe(1)
  })

  it('counts headers and footers as accounts, their live version too', async () => {
    await createComponent(admin(), 'card', card())
    const header = await createEntry(admin(), PARTS, { data: { title: 'Kop', kind: 'header', content: { version: 2, nodes: [instance()] } } })
    const published = await publishEntry(admin(), PARTS, header.id, {})
    expect(await componentUses(site.ctx().db, 'card')).toEqual([expect.objectContaining({ kind: 'part', id: header.id, label: 'Kop', props: ['title'] })])
    await expect(deleteComponent(admin(), 'card')).rejects.toMatchObject({ code: 'CONFLICT' })
    // Only the live version has it once the draft drops it: still used.
    await saveEntry(admin(), PARTS, header.id, { data: { ...header.data, content: { version: 2, nodes: [] } }, baseVersionId: published.meta.latestVersionId })
    expect(await componentUses(site.ctx().db, 'card')).toEqual([expect.objectContaining({ kind: 'part', id: header.id })])
    await expect(deleteComponent(admin(), 'card')).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('is changed against the revision it was read at: an editor opened before another admin saved gets a CONFLICT (W2)', async () => {
    const read = await createComponent(admin(), 'card', card())
    await updateComponent(admin(), 'card', { ...card({ label: 'Kaart' }), revision: read.updatedAt })
    // The second editor, opened before that save, changes the note's label: refused, and the first change stays.
    await expect(updateComponent(admin(), 'card', { ...card({ props: { ...card().props, note: { type: 'text', label: 'Opmerking' } } }), revision: read.updatedAt }))
      .rejects.toMatchObject({ code: 'CONFLICT', key: 'website.errors.componentChanged' })
    expect((await getComponent(admin(), 'card')).label).toBe('Kaart')
    // Without a revision it is refused as well.
    await expect(updateComponent(admin(), 'card', card())).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('is never removed, or changed out from under a page, while a save of that page places it (W4)', async () => {
    const read = await createComponent(admin(), 'card', card())
    const page = await createEntry(admin(), PAGES, { data: { title: 'Kaarten', slug: 'kaarten', content: { version: 2, nodes: [] } } })
    /** Saves the page placing the card, while `change` has written and stops before it commits (at its audit entry). */
    const placeWhile = async (change: () => Promise<unknown>, props: Record<string, unknown>) => {
      const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
      const changing = change()
      await untilWaiting(site.test.owner, 1, changing)
      const latest = (await getEntry(admin(), PAGES, page.id)).meta.latestVersionId
      const saving = saveEntry(admin(), PAGES, page.id, { data: { title: 'Kaarten', slug: 'kaarten', content: { version: 2, nodes: [instance(props)] } }, baseVersionId: latest })
      await untilWaiting(site.test.owner, 2, saving)
      await release()
      return Promise.all([outcomeOf(changing), outcomeOf(saving)])
    }
    // The note is removed while the page sets it: the save waits for the change, and is refused.
    const { note: _note, ...withoutNote } = card().props
    expect(await placeWhile(() => updateComponent(admin(), 'card', { ...card({ props: withoutNote }), revision: read.updatedAt }), { title: literal('Touw'), note: literal('Let op') })).toEqual(['ok', 'VALIDATION'])
    // Removed while the page places it: the same.
    expect(await placeWhile(() => deleteComponent(admin(), 'card'), { title: literal('Touw') })).toEqual(['ok', 'VALIDATION'])
    expect((await getEntry(admin(), PAGES, page.id)).data.content).toEqual({ version: 2, nodes: [] })
  })
})
