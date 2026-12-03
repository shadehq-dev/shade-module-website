import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, resolveDataSource } from '@shadestack/plugin-sdk/testing'
import { deleteEntry, getEntry, saveEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { checkDraftAccessibility } from '../../server/accessibility.ts'
import { getTreeInteractions, saveTreeInteractions } from '../../server/interactions.ts'
import { websiteParts } from '../../server/collections.generated.sql.ts'
import { websitePartStyles } from '../../server/website.sql.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { createStartingParts, makeDefaultPart } from '../../server/parts.ts'
import { emptyStyleSheet } from '@shadestack/styles'
import { createPartCanvasLink } from '../../server/preview.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'
import { resolvePage, toHtml } from '@shadestack/render'

/*
 * The site's headers and footers as trees (Dimitri, 30 October 2026): one default of each kind, others a page picks,
 * or none; what they show of the Navigation and Footer screens through the layout's data sources; the starting ones as
 * the old built-in header and footer looked.
 */
describe('headers and footers', () => {
  let site: WebsiteTest
  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')
  const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
  const text = (id: string, value: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl: value } } })
  const el = (id: string, tag: string, children: unknown[] = []) => ({ id, type: 'element', tag, children })

  async function page(slug: string, layout: Record<string, unknown> = {}) {
    const created = await createEntry(admin(), PAGES, { data: { title: slug || 'Home', slug, content: tree(el('main-title', 'h1', [text('main-text', slug || 'Home')])), layout } })
    await publishEntry(admin(), PAGES, created.id, {})
    return created
  }
  async function part(title: string, kind: 'header' | 'footer', words: string, extra: Record<string, unknown> = {}) {
    const created = await createEntry(admin(), PARTS, { data: { title, kind, content: tree(el(`${kind}-root`, kind, [text(`${kind}-text`, words)])), ...extra } })
    await publishEntry(admin(), PARTS, created.id, {})
    return created
  }

  it('start as the old built-in header and footer, published as the defaults, once', async () => {
    expect(await createStartingParts(admin())).toEqual({ created: true })
    expect(await createStartingParts(admin())).toEqual({ created: false })
    await saveEntry(admin(), 'website-navigation', '1', { data: { items: [{ label: 'Over ons', link: { kind: 'url', url: '/over-ons', newTab: false }, children: [] }], cta: { label: 'Bel ons', link: { kind: 'url', url: 'tel:0101234567', newTab: false } } }, baseVersionId: null })
    await publishEntry(admin(), 'website-navigation', '1', {})
    await saveEntry(admin(), 'website-footer', '1', { data: { columns: [{ title: 'Voorbeeld', links: [{ label: 'Contact', link: { kind: 'url', url: '/contact', newTab: false } }] }], social: [{ platform: 'github', url: 'https://github.com/shadehq-dev' }], copyright: '© {year} Voorbeeld' }, baseVersionId: null })
    await publishEntry(admin(), 'website-footer', '1', {})
    await page('')
    const home = await site.read<PublishedPage>('/pages/by-slug', { slug: '' })
    expect(home.header?.id).toMatch(/^part-/)
    expect(home.header?.localStyles.length).toBeGreaterThan(0)
    // Its loops show the Navigation and Footer screens' content through the layout's data sources (the site test
    // renders them).
    expect(JSON.stringify(home.header!.tree)).toContain('website.navigation')
    expect(JSON.stringify(home.footer!.tree)).toContain('shade:icon')
    const items = async (source: string, page?: string) => (await resolveDataSource(site.token(), source, {}, page ? { page } : {})).map(item => item.data)
    expect(await items('website.navigation')).toEqual([{ label: 'Over ons', url: '/over-ons', newTab: false, current: false, children: [] }])
    // On its own page the item is the current one (the menu binds aria-current to it); on another page, or at a section
    // of it, it isn't.
    expect(await items('website.navigation', '/over-ons')).toEqual([{ label: 'Over ons', url: '/over-ons', newTab: false, current: true, children: [] }])
    expect((await items('website.navigation', '/'))[0]).toMatchObject({ current: false })
    expect(JSON.stringify(home.header!.tree)).toContain('aria-current')
    expect(await items('website.cta')).toEqual([{ label: 'Bel ons', url: 'tel:0101234567', newTab: false }])
    expect(await items('website.footer')).toEqual([{ title: 'Voorbeeld', links: [{ label: 'Contact', url: '/contact', newTab: false }] }])
    expect(await items('website.social')).toEqual([{ platform: 'github', label: 'GitHub', url: 'https://github.com/shadehq-dev', icon: 'github' }])
    expect(await items('website.footer-info')).toEqual([{ copyright: `© ${new Date().getUTCFullYear()} Voorbeeld`, hasYear: true, before: '© ', after: ' Voorbeeld' }])
    expect(JSON.stringify(home.footer!.tree)).toContain('shade:year')
  })

  it('gives the footer\'s closing words as paragraphs, a blank line between them, up to 1,000 characters', async () => {
    const licence = `The code is licensed under the Apache License 2.0. ${'Words about the name. '.repeat(30)}`.trim()
    const words = `© {year} Voorbeeld\n\n${licence}`
    expect(words.length).toBeGreaterThan(200)
    const footer = await saveEntry(admin(), 'website-footer', '1', { data: { columns: [], social: [], copyright: words }, baseVersionId: null })
    await publishEntry(admin(), 'website-footer', footer.id, {})
    const items = (await resolveDataSource(site.token(), 'website.footer-info', {}, {})).map(item => item.data)
    expect(items).toEqual([
      { copyright: `© ${new Date().getUTCFullYear()} Voorbeeld`, hasYear: true, before: '© ', after: ' Voorbeeld' },
      { copyright: licence, hasYear: false, before: licence, after: '' }
    ])
    await expect(saveEntry(admin(), 'website-footer', '1', { data: { copyright: 'x'.repeat(1001) }, baseVersionId: footer.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('writes the closing words as text on the footer, never as HTML', async () => {
    await createStartingParts(admin())
    const footer = await saveEntry(admin(), 'website-footer', '1', { data: { columns: [], social: [], copyright: '<script>alert(1)</script> {year} <b>Bold</b>\n\n<img src=x onerror=alert(1)>' }, baseVersionId: null })
    await publishEntry(admin(), 'website-footer', footer.id, {})
    const home = await createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: tree() } })
    await publishEntry(admin(), PAGES, home.id, {})
    const part = (await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).footer!
    const items = (await resolveDataSource(site.token(), 'website.footer-info', {}, {})).map(item => item.data)
    const written = toHtml(resolvePage({ tree: part.tree, locale: 'nl', sources: source => (source.source === 'website.footer-info' ? items as never : []) }).nodes)
    expect(written).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(written).toContain('&lt;b&gt;Bold&lt;/b&gt;')
    expect(written).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(written).not.toMatch(/<script|<b>|<img/)
  })

  it('mark the page shown in the menu, in each language, its dropdown items too', async () => {
    const about = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: tree() } })
    await saveEntry(admin(), PAGES, about.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: about.meta.latestVersionId, locale: 'en' })
    await publishEntry(admin(), PAGES, about.id, {})
    const team = await page('team')
    const link = (id: string) => ({ kind: 'entry', collection: PAGES, id, newTab: false })
    await saveEntry(admin(), 'website-navigation', '1', { data: { items: [{ label: 'Over ons', link: link(about.id), children: [{ label: 'Team', link: link(team.id) }] }] }, baseVersionId: null })
    await publishEntry(admin(), 'website-navigation', '1', {})
    const menu = async (locale: string, page: string) => (await resolveDataSource(site.token(), 'website.navigation', {}, { locale, page }))[0]!.data as { url: string, current: boolean, children: { url: string, current: boolean }[] }

    expect(await menu('nl', '/over-ons')).toMatchObject({ url: '/over-ons', current: true, children: [{ url: '/team', current: false }] })
    expect(await menu('en', '/en/about-us')).toMatchObject({ url: '/en/about-us', current: true, children: [{ url: '/en/team', current: false }] })
    // The Dutch address on the English page is no match: each language's build asks with its own.
    expect(await menu('en', '/over-ons')).toMatchObject({ current: false })
    expect(await menu('nl', '/team')).toMatchObject({ current: false, children: [{ current: true }] })
  })

  it('show the default on every page, another a page picks, or none', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    const quiet = await part('Quiet', 'header', 'Stil')
    await part('Bottom', 'footer', 'Onderkant', { default: true })
    await page('')
    await page('stil', { header: quiet.id })
    await page('kaal', { noHeader: true, noFooter: true })
    const read = (slug: string) => site.read<PublishedPage>('/pages/by-slug', { slug })
    expect((await read('')).header?.id).toBe(`part-${top.id}`)
    expect((await read('stil')).header?.id).toBe(`part-${quiet.id}`)
    expect((await read('stil')).footer?.tree.nodes).toHaveLength(1)
    expect(await read('kaal')).toMatchObject({ header: null, footer: null })
    // A frontend's own pages get the defaults.
    expect(await site.read<{ header: { id: string } }>('/layout')).toMatchObject({ header: { id: `part-${top.id}` } })
  })

  it('are checked for accessibility when published, alone and on the pages that show them', async () => {
    // A link without a name, in the header: refused when the header is published.
    const bare = await createEntry(admin(), PARTS, { data: { title: 'Bare', kind: 'header', content: tree(el('bare-root', 'header', [{ id: 'bare-link', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [] }])) } })
    await expect(publishEntry(admin(), PARTS, bare.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ message: expect.stringContaining('Accessibility') })] })
    // A header whose element has the id `top` is fine alone, but not on a page with a `top` of its own.
    const withId = (id: string, tag: string, children: unknown[]) => ({ id, type: 'element', tag, attributes: { id: { kind: 'literal', value: 'top' } }, children })
    const top = await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', default: true, content: tree(withId('top-root', 'header', [text('top-text', 'Bovenkant')])) } })
    await publishEntry(admin(), PARTS, top.id, {})
    const data = { title: 'Home', slug: '', content: tree(withId('page-title', 'h1', [text('page-text', 'Home')])) }
    const created = await createEntry(admin(), PAGES, { data })
    await expect(publishEntry(admin(), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ message: expect.stringContaining('Accessibility') })] })
    // A header is no page's footer.
    const latest = async () => (await getEntry(admin(), PAGES, created.id)).meta.latestVersionId
    await expect(saveEntry(admin(), PAGES, created.id, { data: { ...data, layout: { footer: top.id } }, baseVersionId: await latest() })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Without the header, it is.
    await saveEntry(admin(), PAGES, created.id, { data: { ...data, layout: { noHeader: true } }, baseVersionId: (await getEntry(admin(), PAGES, created.id)).meta.latestVersionId })
    await publishEntry(admin(), PAGES, created.id, {})
  })

  it('have motion of their own, which every page showing them carries from their last publish', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    await page('')
    const fade = (id: string, node: string) => ({
      id,
      trigger: { on: 'inView', node, threshold: 0.25 },
      targets: [node],
      animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } }
    })
    const treeId = `part-${top.id}`
    // A designer's, checked against the header's tree.
    await expect(saveTreeInteractions(site.ctx('editor'), treeId, { interactions: [fade('in', 'header-root')] })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(saveTreeInteractions(admin(), treeId, { interactions: [fade('in', 'nowhere')] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(saveTreeInteractions(admin(), 'part-00000000-0000-4000-8000-000000000000', { interactions: [] })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await saveTreeInteractions(admin(), treeId, { interactions: [fade('in', 'header-root')] })
    expect(await getTreeInteractions(admin(), treeId)).toEqual([expect.objectContaining({ id: 'in' })])
    // Not on the site until the header is published again.
    const header = async () => (await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).header
    expect((await header())?.interactions).toBeNull()
    await publishEntry(admin(), PARTS, top.id, {})
    expect(JSON.stringify((await header())?.interactions)).toContain('header-root')
    // Saving the header without the node removes it; publishing that takes it off the site.
    const entry = await getEntry(admin(), PARTS, top.id)
    await saveEntry(admin(), PARTS, top.id, { data: { ...entry.data, content: tree(el('other-root', 'header', [text('other-text', 'Anders')])) }, baseVersionId: entry.meta.latestVersionId })
    // The published version still shows it until then.
    expect(await getTreeInteractions(admin(), treeId)).toHaveLength(1)
    await publishEntry(admin(), PARTS, top.id, {})
    expect((await header())?.interactions).toBeNull()
  })

  it('lose the local styles of nodes they no longer show, so a new node with that id gets none', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    const treeId = `part-${top.id}`
    const stored = async () => (await site.test.owner.select().from(websitePartStyles).where(eq(websitePartStyles.part, top.id))).map(row => row.nodeId).sort()
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), local: { [treeId]: { 'header-root': red, 'header-text': red } } })
    expect(await stored()).toEqual(['header-root', 'header-text'])
    // Saved without the text: it is still in the published version, so its styles stay until that is published without it.
    const entry = await getEntry(admin(), PARTS, top.id)
    const without = await saveEntry(admin(), PARTS, top.id, { data: { ...entry.data, content: tree(el('header-root', 'header')) }, baseVersionId: entry.meta.latestVersionId })
    expect(await stored()).toEqual(['header-root', 'header-text'])
    await publishEntry(admin(), PARTS, top.id, {})
    // Saved again, the node is in neither the working copy nor the published version: its styles go.
    await saveEntry(admin(), PARTS, top.id, { data: { ...without.data, title: 'Top 2' }, baseVersionId: without.meta.latestVersionId })
    expect(await stored()).toEqual(['header-root'])
  })

  it('are checked in the editor as their publish checks them, their own elements named', async () => {
    const bare = await createEntry(admin(), PARTS, { data: { title: 'Bare', kind: 'header', content: tree() } })
    const draft = tree(el('bare-root', 'header', [{ id: 'bare-link', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [] }]))
    const result = await checkDraftAccessibility(admin(), bare.id, draft, PARTS)
    expect(result.status).toBe('done')
    expect(result.errors).toContainEqual(expect.objectContaining({ nodeId: 'bare-link' }))
    // Nothing stored: the saved header is still empty.
    expect((await getEntry(admin(), PARTS, bare.id)).data.content).toEqual(tree())
    await expect(checkDraftAccessibility(admin(), '00000000-0000-4000-8000-000000000000', draft, PARTS)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('show alone on the canvas, on a page that hosts them', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    await page('')
    const link = await createPartCanvasLink(admin(), top.id)
    expect(link.url).toMatch(/\/preview\/canvas\?token=/)
    const canvas = await site.read<PublishedPage>('/canvas', { token: link.token })
    expect(canvas.part).toBe(`part-${top.id}`)
    expect(canvas.tree.nodes[0]).toMatchObject({ id: 'header-root', tag: 'header' })
    expect(canvas).not.toHaveProperty('header')
    await expect(createPartCanvasLink(admin(), '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('have one default of each kind', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    await expect(createEntry(admin(), PARTS, { data: { title: 'Other', kind: 'header', default: true, content: tree() } })).rejects.toMatchObject({ code: 'VALIDATION' })
    // The database holds it too, whatever skips the save check (two saves at once): a partial unique index.
    const second = await part('Second', 'header', 'Tweede')
    await expect(admin().db.update(websiteParts).set({ default: true }).where(eq(websiteParts.id, second.id)))
      .rejects.toMatchObject({ cause: { constraint_name: 'website_parts_kind_when_default_unique' } })
    await admin().db.update(websiteParts).set({ default: false }).where(eq(websiteParts.id, top.id))
    await admin().db.update(websiteParts).set({ default: true }).where(eq(websiteParts.id, second.id))
    await admin().db.update(websiteParts).set({ default: false }).where(eq(websiteParts.id, second.id))
    await admin().db.update(websiteParts).set({ default: true }).where(eq(websiteParts.id, top.id))
    // A footer may be the default beside it.
    await part('Bottom', 'footer', 'Onderkant', { default: true })
    // Another header becomes the default in its place, at once on the pages that pick no other.
    const quiet = await part('Quiet', 'header', 'Stil')
    await page('')
    await makeDefaultPart(admin(), quiet.id)
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).header?.id).toBe(`part-${quiet.id}`)
    // One that pages pick is not removed.
    const picked = await part('Picked', 'footer', 'Gekozen')
    await page('gekozen', { footer: picked.id })
    await expect(deleteEntry(admin(), PARTS, picked.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('keeps a default in the trash the default, and says so to the next one (decision 0008 point 14)', async () => {
    const top = await part('Top', 'header', 'Bovenkant', { default: true })
    await deleteEntry(admin(), PARTS, top.id)
    const next = await part('Next', 'header', 'Nieuw')
    await expect(makeDefaultPart(admin(), next.id)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('"Top" in the trash is the default header') })
    await expect(createEntry(admin(), PARTS, { data: { title: 'Other', kind: 'header', default: true, content: tree() } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.default', message: expect.stringContaining('in the trash') }] })
  })

  it('keeps the old default when the new one cannot be saved', async () => {
    const old = await part('Old', 'header', 'Oud', { default: true })
    const next = await part('Next', 'header', 'Nieuw')
    // The new default's draft is refused (its content is no tree), after the old default was cleared.
    await site.test.owner.update(websiteParts).set({ content: { version: 2, nodes: [{ id: 'x', type: 'bogus' }] } as never }).where(eq(websiteParts.id, next.id))
    await expect(makeDefaultPart(admin(), next.id)).rejects.toMatchObject({ code: 'VALIDATION' })
    const [row] = await site.test.owner.select({ default: websiteParts.default }).from(websiteParts).where(eq(websiteParts.id, old.id))
    expect(row?.default).toBe(true)
  })

  it('starts with both or none: a failure on the footer leaves nothing that blocks a retry', async () => {
    const db = site.test.owner
    await db.execute(sql`create function website_test_no_footer() returns trigger language plpgsql as $$ begin raise exception 'no footer'; end $$`)
    await db.execute(sql`create trigger website_test_no_footer before insert on website_parts for each row when (new.kind = 'footer') execute function website_test_no_footer()`)
    await expect(createStartingParts(admin())).rejects.toThrow()
    expect(await db.select({ id: websiteParts.id }).from(websiteParts)).toEqual([])
    await db.execute(sql`drop trigger website_test_no_footer on website_parts`)
    expect(await createStartingParts(admin())).toEqual({ created: true })
    const parts = await db.select({ kind: websiteParts.kind, published: websiteParts.publishedVersionId }).from(websiteParts)
    expect(parts.map(row => row.kind).sort()).toEqual(['footer', 'header'])
    expect(parts.every(row => row.published)).toBe(true)
  })
})
