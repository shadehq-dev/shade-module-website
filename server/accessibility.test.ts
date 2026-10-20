import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { blockTreeRules, getEntry, type BlockNode, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import { PAGES } from '../shared/collections'
import { accessibilityWarnings } from './accessibility'
import { saveStyles } from './styles'
import { websiteTest, type WebsiteTest } from './test-support'
import { websiteAccessibility, websiteComponents } from './website.sql'

/*
 * The accessibility check on publish (decisions 0065, 0072, 0059): the page against the library as it is now, then
 * `checkAccessibility` on the server with its budget. Errors refuse the publish, whichever way it is asked for;
 * warnings are kept beside the page; a run past the budget or one that failed refuses and goes to the error log.
 */
describe.skipIf(!TEST_DATABASE_URL)('the accessibility check on publish', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (extra: Partial<ServiceContext> = {}) => site.ctx('admin', extra)
  const spacer: BlockNode = { id: 'gap', type: 'spacer', variant: 'space', props: { size: 'md' } }
  const page = async () => createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: 'welkom', content: [spacer] } })
  const published = async (id: string) => (await getEntry(admin(), PAGES, id)).meta.status
  const errorLog = async () => (await site.test.db.select().from(tables.errorLog)).map(row => [row.source, row.scope, row.count])

  /** The block's interface as the registry gives it, so a library component of the same name fits the page. */
  const spacerInterface = () => {
    const { props, slots, variants } = blockTreeRules().components!('spacer')!
    return { props, slots, variants }
  }
  const imageWithoutAlt: NodeTree = { version: SCHEMA_VERSION, nodes: [{ id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/media/a.jpg' } } }] } as NodeTree

  it('publishes a page with warnings only, and keeps the warnings beside it', async () => {
    const created = await page()
    await publishEntry(admin(), PAGES, created.id, {})
    expect(await published(created.id)).toBe('published')
    // The blocks are code components: the checker says it can't see into them, as a warning.
    const { warnings, checkedAt } = await accessibilityWarnings(site.test.db, created.id)
    expect(warnings.map(issue => (issue as { rule: string }).rule)).toContain('code-component-unchecked')
    expect(checkedAt).not.toBeNull()
  })

  it('refuses a page with an accessibility error, with its issues', async () => {
    // The library's own spacer: an image without alt text.
    await site.test.db.insert(websiteComponents).values({ name: 'spacer', tree: imageWithoutAlt, interface: spacerInterface() as never })
    const created = await page()
    await expect(publishEntry(admin(), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ path: 'data.content', message: expect.stringContaining('Accessibility:') })]
    })
    expect(await published(created.id)).toBe('draft')
    expect(await site.test.db.$count(websiteAccessibility)).toBe(0)
  })

  it('refuses a page whose component changed in the library since it was saved', async () => {
    const created = await page()
    // The spacer lost its `size` since: the page's instance sets a property that is gone.
    await site.test.db.insert(websiteComponents).values({ name: 'spacer', tree: { version: SCHEMA_VERSION, nodes: [] } as never, interface: { ...spacerInterface(), props: {} } as never })
    await expect(publishEntry(admin(), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('The page doesn\'t fit its components as they are now') })]
    })
    expect(await published(created.id)).toBe('draft')
  })

  it('refuses a run past its budget, or one that failed, and writes it to the error log', async () => {
    const created = await page()
    const timeout = { accessibility: async () => ({ status: 'timeout' as const, timeoutMs: 30_000 }) }
    await expect(publishEntry(admin({ checks: timeout }), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('took longer than 30 seconds') })]
    })
    const failed = { accessibility: async () => ({ status: 'failed' as const, error: 'The worker stopped (exit code 1) before it answered' }) }
    await expect(publishEntry(admin({ checks: failed }), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
    // A report that says the check stopped (`internal`) refuses too.
    const internal = { accessibility: async () => ({ status: 'done' as const, result: { errors: [{ rule: 'internal', severity: 'error', message: 'The check stopped' }], warnings: [] } }) }
    await expect(publishEntry(admin({ checks: internal }), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await published(created.id)).toBe('draft')
    // One group in the error log (the same place in the plugin's code), seen three times.
    expect(await errorLog()).toEqual([['plugin:website', 'accessibility check', 3]])
  })

  it('holds nothing other publishes need while a page\'s check runs: another page publishes, the styles save', async () => {
    const a = await page()
    const b = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: [spacer] } })
    let begin!: () => void
    let release!: () => void
    const begun = new Promise<void>((resolve) => {
      begin = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // A's check runs until the test lets it go: a page that takes long to check.
    const slow = { accessibility: async () => {
      begin()
      await gate
      return { status: 'done' as const, result: { errors: [], warnings: [] } }
    } }
    const first = publishEntry(admin({ checks: slow }), PAGES, a.id, {})
    await begun
    const others = Promise.all([publishEntry(admin(), PAGES, b.id, {}), saveStyles(admin(), emptyStyleSheet())]).then(() => 'done')
    const waited = new Promise(resolve => setTimeout(() => resolve('waiting'), 5000))
    const outcome = await Promise.race([others, waited])
    release()
    await first
    await others
    expect(outcome).toBe('done')
    expect([await published(a.id), await published(b.id)]).toEqual(['published', 'published'])
  })

  it('refuses with VALIDATION and writes the error log when core\'s own route publishes, not only the plugin\'s code', async () => {
    // The entry routes, releases, schedules and reviews publish with core's context, never one made for the plugin.
    const created = await page()
    const timeout = { accessibility: async () => ({ status: 'timeout' as const, timeoutMs: 30_000 }) }
    await expect(publishEntry(site.core('editor', { checks: timeout }), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('took longer than 30 seconds') })]
    })
    expect(await published(created.id)).toBe('draft')
    expect(await errorLog()).toEqual([['plugin:website', 'accessibility check', 1]])
  })
})
