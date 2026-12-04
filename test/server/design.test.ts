import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/module-sdk/testing'
import { getEntry } from '@shadestack/module-sdk/server'
import type { StyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { designCheck } from '../../server/design.ts'
import { saveTreeInteractions } from '../../server/interactions.ts'
import { getStyles } from '../../server/styles.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * A page's or a header's or footer's own styles and animations go live with that page or part, and only then (WS-AI
 * U1, server/design.ts): another page's publish compiles them as the page last published them, a change of them is a
 * new version of the page (its unpublished changes), and an older version published (as a release, a schedule or
 * `publishMany` publishes one, through the same publish checks) keeps those the page had live.
 */
describe('own styles and animations', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const spacer = (id: string) => ({ id, type: 'element', tag: 'hr' })
  const colour = (hex: string) => ({ rules: [{ declarations: { color: { kind: 'color', hex } } }] })
  const css = async () => (await site.read<Response>('/styles.css')).text()
  /** The current sheet with `nodes`' own styles on the tree `treeId`, the others' as they are. */
  const withOwn = async (treeId: string, nodes: Record<string, unknown>): Promise<StyleSheet> => {
    const sheet = await getStyles(admin())
    return { ...sheet, local: { ...sheet.local, [treeId]: nodes } } as StyleSheet
  }
  const fade = (node: string) => ({
    id: 'in',
    trigger: { on: 'inView', node, threshold: 0.25 },
    targets: [node],
    animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 400, unit: 'ms' } } }
  })

  async function publishedPages() {
    const a = await createEntry(admin(), PAGES, { data: { title: 'A', slug: '', content: { version: 2, nodes: [spacer('x')] } } })
    const b = await createEntry(admin(), PAGES, { data: { title: 'B', slug: 'b', content: { version: 2, nodes: [spacer('y')] } } })
    await saveLatestStyles(admin(), await withOwn(a.id, { x: colour('#0b6e4f') }))
    await publishEntry(admin(), PAGES, a.id, {})
    await publishEntry(admin(), PAGES, b.id, {})
    return { a, b }
  }

  it('a style change on page A stays off the live site when page B is published, and goes live with A', async () => {
    const { a, b } = await publishedPages()
    expect(await css()).toContain('#0b6e4f')
    expect((await getEntry(admin(), PAGES, a.id)).meta.hasUnpublishedChanges).toBe(false)

    // A's element is hidden, as the AI did in the review: a new version of A, shown as its unpublished changes.
    await saveLatestStyles(admin(), await withOwn(a.id, { x: { rules: [{ declarations: { display: { kind: 'keyword', value: 'none' } } }] } }))
    const changed = await getEntry(admin(), PAGES, a.id)
    expect(changed.meta.hasUnpublishedChanges).toBe(true)
    expect(changed.data.design).toEqual({ mark: expect.stringMatching(/^[0-9a-f]{64}$/) })

    // B's publish compiles the sheet: A's live styles are as A last published them.
    await publishEntry(admin(), PAGES, b.id, {})
    expect(await css()).toContain('#0b6e4f')
    expect(await css()).not.toContain(':x"]{display:none}')
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).localStyles).toEqual(['x'])

    // A's publish puts them live.
    await publishEntry(admin(), PAGES, a.id, {})
    expect(await css()).toContain(':x"]{display:none}')
    expect(await css()).not.toContain('#0b6e4f')
  })

  it('an older version published (a release, a schedule) keeps the own styles and animations the page had live', async () => {
    const { a } = await publishedPages()
    const before = await getEntry(admin(), PAGES, a.id)
    await saveTreeInteractions(admin(), a.id, { interactions: [fade('x')] })
    await saveLatestStyles(admin(), await withOwn(a.id, { x: colour('#b91c1c') }))
    // Two changes, two versions; the one published below carries neither.
    expect((await getEntry(admin(), PAGES, a.id)).meta.latestVersionId).not.toBe(before.meta.latestVersionId)

    await publishEntry(admin(), PAGES, a.id, { versionId: before.meta.latestVersionId! })
    expect(await css()).toContain('#0b6e4f')
    expect(await css()).not.toContain('#b91c1c')
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).interactions).toBeNull()

    // The latest version carries both.
    await publishEntry(admin(), PAGES, a.id, {})
    expect(await css()).toContain('#b91c1c')
    expect((await site.read<PublishedPage>('/pages/by-slug', { slug: '' })).interactions).toMatchObject({ interactions: [{ tree: a.id, id: 'in' }] })
  })

  it('an unchanged sheet makes no version, and a header\'s own styles wait for the header\'s publish', async () => {
    const { a, b } = await publishedPages()
    const latest = (await getEntry(admin(), PAGES, a.id)).meta.latestVersionId
    await saveLatestStyles(admin(), await getStyles(admin()))
    expect((await getEntry(admin(), PAGES, a.id)).meta.latestVersionId).toBe(latest)

    const top = await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: { version: 2, nodes: [spacer('bar')] } } })
    await publishEntry(admin(), PARTS, top.id, {})
    await saveLatestStyles(admin(), await withOwn(`part-${top.id}`, { bar: colour('#123456') }))
    expect((await getEntry(admin(), PARTS, top.id)).meta.hasUnpublishedChanges).toBe(true)
    await publishEntry(admin(), PAGES, b.id, {})
    expect(await css()).not.toContain('#123456')
    await publishEntry(admin(), PARTS, top.id, {})
    expect(await css()).toContain('#123456')
  })

  it('keeps the mark a mark: null or a digest, nothing else', async () => {
    const ctx = {} as never
    const stored = async () => null
    expect(await designCheck.check(null, ctx, stored)).toEqual({ value: null, issues: [] })
    expect(await designCheck.check({ mark: 'a'.repeat(64) }, ctx, stored)).toEqual({ value: { mark: 'a'.repeat(64) }, issues: [] })
    expect((await designCheck.check({ mark: 'nope' }, ctx, stored)).issues).toHaveLength(1)
    expect((await designCheck.check({ mark: 'a'.repeat(64), extra: 1 }, ctx, stored)).issues).toHaveLength(1)
    expect(designCheck.empty()).toBeNull()
  })

  it('makes the AI\'s change of a page\'s own styles a draft of the page, never live', async () => {
    const { a } = await publishedPages()
    const ai = site.ctx('ai', { via: 'mcp' })
    await saveLatestStyles(ai, await withOwn(a.id, { x: colour('#222222') }))
    const entry = await getEntry(admin(), PAGES, a.id)
    expect(entry.meta.hasUnpublishedChanges).toBe(true)
    expect(await css()).not.toContain('#222222')
  })
})
