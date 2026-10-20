import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createEntry, publishEntry, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { blockTreeRules, getEntry, saveEntry, type BlockNode, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import { PAGES } from '../shared/collections'
import { accessibilityPrecheck, accessibilityPublishCheck, accessibilityWarnings } from './accessibility'
import { saveStyles } from './styles'
import { websiteTest, type WebsiteTest } from './test-support'
import { websiteAccessibility, websiteComponents, websiteLocalStyles } from './website.sql'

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

  it('checks a page before its publish locks anything: it saves meanwhile, and a publish of what is no longer what was checked refuses with CONFLICT', async () => {
    /** A check that runs until the test lets it go. */
    const slowCheck = () => {
      let begin!: () => void
      let release!: () => void
      const begun = new Promise<void>((resolve) => {
        begin = resolve
      })
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const slow = { accessibility: async () => {
        begin()
        await gate
        return { status: 'done' as const, result: { errors: [], warnings: [] } }
      } }
      return { slow, begun, release }
    }
    const outcomeOf = (publishing: Promise<unknown>) => publishing.then(() => 'published', (error: { code?: string }) => error.code)
    const a = await page()

    // The page saves while its check runs: the publish holds no lock on it (nor a connection) yet.
    const first = slowCheck()
    const publishing = outcomeOf(publishEntry(admin({ checks: first.slow }), PAGES, a.id, {}))
    await first.begun
    const saving = saveEntry(admin(), PAGES, a.id, { data: { ...a.data, title: 'Welkom!' }, baseVersionId: a.meta.latestVersionId }).then(() => 'saved')
    const outcome = await Promise.race([saving, new Promise(resolve => setTimeout(() => resolve('waiting'), 5000))])
    first.release()
    expect(outcome).toBe('saved')
    // The latest version is no longer the one checked.
    expect(await publishing).toBe('CONFLICT')
    expect(await published(a.id)).toBe('draft')

    // A version named by its id, whose styles changed while it was checked: the check saw other styles.
    const current = await getEntry(admin(), PAGES, a.id)
    const second = slowCheck()
    const named = outcomeOf(publishEntry(admin({ checks: second.slow }), PAGES, a.id, { versionId: current.meta.latestVersionId! }))
    await second.begun
    await saveStyles(admin(), { ...emptyStyleSheet(), classes: [{ id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'color-primary' } } }] }] } as never)
    second.release()
    expect(await named).toBe('CONFLICT')
    expect(await published(a.id)).toBe('draft')

    // Checked again as it is now, it publishes.
    await publishEntry(admin(), PAGES, a.id, { versionId: current.meta.latestVersionId! })
    expect(await published(a.id)).toBe('published')
  })

  it('uses a precheck\'s result only for what it checked, and checks by itself when called without one', async () => {
    const created = await page()
    const entry = { id: created.id, data: created.data }
    const done = { status: 'done' as const, report: { errors: [], warnings: [] } }
    // The precheck found the page didn't fit its components; now it does: they changed meanwhile.
    await expect(accessibilityPublishCheck(site.test.db, { ...entry, prechecked: null }, admin())).rejects.toMatchObject({ code: 'CONFLICT' })
    // A result for another input (other styles, another library).
    await expect(accessibilityPublishCheck(site.test.db, { ...entry, prechecked: { input: '{}', result: done } }, admin())).rejects.toMatchObject({ code: 'CONFLICT' })
    // The precheck's own result for this page, as it is: no second run.
    const ran: unknown[] = []
    const counting = { accessibility: async (input: unknown) => {
      ran.push(input)
      return { status: 'done' as const, result: { errors: [], warnings: [] } }
    } }
    const prechecked = await accessibilityPrecheck({ ...entry, versionId: created.meta.latestVersionId! }, admin({ checks: counting }))
    expect(ran).toHaveLength(1)
    expect(await accessibilityPublishCheck(site.test.db, { ...entry, prechecked }, admin({ checks: counting }))).toEqual([])
    expect(ran).toHaveLength(1)
    // Called on its own, it runs the check itself.
    expect(await accessibilityPublishCheck(site.test.db, entry, admin({ checks: counting }))).toEqual([])
    expect(ran).toHaveLength(2)
  })

  it('compares only the styles a page reads: another page\'s local styles going (as in a release with both) leave its precheck good, its own don\'t', async () => {
    // As a release does: every item is prechecked first, then in its transaction an earlier page's publish removes that
    // page's orphan local styles before a later page's check compares what it checked.
    const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    const other = await createEntry(admin(), PAGES, { data: { title: 'Ander', slug: 'ander', content: [{ ...spacer, id: 'x' }, { ...spacer, id: 'n' }] } })
    const created = await page()
    await saveStyles(admin(), { ...emptyStyleSheet(), local: { [other.id]: { x: red, n: red }, [created.id]: { gap: red } } } as never)
    const entry = { id: created.id, data: created.data }
    const prechecked = await accessibilityPrecheck({ ...entry, versionId: created.meta.latestVersionId! }, admin())
    await site.test.db.delete(websiteLocalStyles).where(and(eq(websiteLocalStyles.treeId, other.id), eq(websiteLocalStyles.nodeId, 'n')))
    expect(await accessibilityPublishCheck(site.test.db, { ...entry, prechecked }, admin())).toEqual([])
    // The page's own local styles changed: what was checked is no longer what is published.
    await site.test.db.delete(websiteLocalStyles).where(eq(websiteLocalStyles.treeId, created.id))
    await expect(accessibilityPublishCheck(site.test.db, { ...entry, prechecked }, admin())).rejects.toMatchObject({ code: 'CONFLICT' })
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
