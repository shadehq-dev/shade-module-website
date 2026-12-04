import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createEntry, publishEntry, tables } from '@shadestack/module-sdk/testing'
import { getEntry, publishMany, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { PAGES } from '../../shared/collections.ts'
import { accessibilityPrecheck, accessibilityPublishCheck, accessibilityWarnings, checkDraftAccessibility } from '../../server/accessibility.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { websiteAccessibility, websiteLocalStyles } from '../../server/website.sql.ts'
import { websitePagesVersions } from '../../server/collections.generated.sql.ts'

/*
 * The accessibility check on publish (decisions website:0001, 0015): the page, built from elements (editor plan C3), checked
 * by `checkAccessibility` on the server, as the module's thread task with its budget. Errors refuse the publish,
 * whichever way it is asked for; warnings are kept beside the page; a run past the budget or one that failed refuses
 * and goes to the error log.
 */
describe('the accessibility check on publish', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (extra: Partial<ServiceContext> = {}) => site.ctx('admin', extra)
  const text = (id: string, words: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl: words } } })
  const spacer = { id: 'gap', type: 'element', tag: 'hr' }
  /** A heading 4 after the page's heading 1 skips levels: a warning, never an error. */
  const content = (nodes: unknown[] = [spacer]) => ({ version: 2, nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [text('title-text', 'Welkom')] }, ...nodes, { id: 'deep', type: 'element', tag: 'h4', children: [text('deep-text', 'Meer')] }] })
  const page = async () => createEntry(admin(), PAGES, { data: { title: 'Welkom', slug: 'welkom', content: content() } })
  const published = async (id: string) => (await getEntry(admin(), PAGES, id)).meta.status
  const errorLog = async () => (await site.test.owner.select().from(tables.errorLog)).map(row => [row.source, row.scope, row.count])

  const imageWithoutAlt = { id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/media/a.jpg' } } }

  it('publishes a page with warnings only, and keeps the warnings beside it', async () => {
    const created = await page()
    await publishEntry(admin(), PAGES, created.id, {})
    expect(await published(created.id)).toBe('published')
    // The heading 4 after the heading 1 skips levels: a warning, kept.
    const { warnings, checkedAt } = await accessibilityWarnings(site.ctx().db, created.id)
    expect(warnings.map(issue => (issue as { rule: string }).rule)).toContain('heading-order')
    expect(checkedAt).not.toBeNull()
  })

  it('checks the editor\'s draft as a publish would, naming each issue\'s element, and stores nothing (C8)', async () => {
    const created = await page()
    const check = await checkDraftAccessibility(admin(), created.id, content([imageWithoutAlt]))
    expect(check.status).toBe('done')
    expect(check.errors).toEqual([expect.objectContaining({ nodeId: 'pic' })])
    expect(check.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ nodeId: 'deep' })]))
    expect(await site.test.owner.$count(websiteAccessibility)).toBe(0)
    // A draft that isn't a page's tree says what is wrong with it.
    expect(await checkDraftAccessibility(admin(), created.id, { version: 2, nodes: [{ id: 's', type: 'element', tag: 'script' }] })).toMatchObject({ status: 'invalid', errors: [expect.objectContaining({ message: expect.any(String) })] })
    await expect(checkDraftAccessibility(admin(), '00000000-0000-4000-8000-000000000000', content())).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses a page with an accessibility error, with its issues', async () => {
    // An image without alt text.
    const created = await createEntry(admin(), PAGES, { data: { title: 'Foto', slug: 'foto', content: content([imageWithoutAlt]) } })
    await expect(publishEntry(admin(), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ path: 'data.content', message: expect.stringContaining('Accessibility:') })]
    })
    expect(await published(created.id)).toBe('draft')
    expect(await site.test.owner.$count(websiteAccessibility)).toBe(0)
  })

  it('refuses a run past its budget, or one that failed, and writes it to the error log', async () => {
    const created = await page()
    const timeout = { run: async () => ({ status: 'timeout' as const, timeoutMs: 30_000 }) }
    await expect(publishEntry(admin({ threadTasks: timeout }), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('took longer than 30 seconds') })]
    })
    const failed = { run: async () => ({ status: 'failed' as const, error: 'The worker stopped (exit code 1) before it answered' }) }
    await expect(publishEntry(admin({ threadTasks: failed }), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
    // A report that says the check stopped (`internal`) refuses too.
    const internal = { run: async () => ({ status: 'done' as const, result: { errors: [{ rule: 'internal', severity: 'error', message: 'The check stopped' }], warnings: [] } }) }
    await expect(publishEntry(admin({ threadTasks: internal }), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await published(created.id)).toBe('draft')
    // One group in the error log (the same place in the module's code), seen three times.
    expect(await errorLog()).toEqual([['package:website', 'accessibility check', 3]])
  })

  it('holds nothing other publishes need while a page\'s check runs: another page publishes, the styles save', async () => {
    const a = await page()
    const b = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content: content() } })
    let begin!: () => void
    let release!: () => void
    const begun = new Promise<void>((resolve) => {
      begin = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // A's check runs until the test lets it go: a page that takes long to check.
    const slow = { run: async () => {
      begin()
      await gate
      return { status: 'done' as const, result: { errors: [], warnings: [] } }
    } }
    const first = publishEntry(admin({ threadTasks: slow }), PAGES, a.id, {})
    await begun
    const others = Promise.all([publishEntry(admin(), PAGES, b.id, {}), saveLatestStyles(admin(), emptyStyleSheet())]).then(() => 'done')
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
      const slow = { run: async () => {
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
    const publishing = outcomeOf(publishEntry(admin({ threadTasks: first.slow }), PAGES, a.id, {}))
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
    const named = outcomeOf(publishEntry(admin({ threadTasks: second.slow }), PAGES, a.id, { versionId: current.meta.latestVersionId! }))
    await second.begun
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), classes: [{ id: 'note', name: 'Note', rules: [{ declarations: { color: { kind: 'var', name: 'color-primary' } } }] }] } as never)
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
    // A result for another input (other styles, another library).
    await expect(accessibilityPublishCheck(site.ctx().db, { ...entry, prechecked: { input: '{}', result: done } }, admin())).rejects.toMatchObject({ code: 'CONFLICT' })
    // The precheck's own result for this page, as it is: no second run. Each run is the module's thread task
    // `accessibility`, with the 30-second budget (SHADE decision 0013 point 21).
    const ran: unknown[] = []
    const counting = { run: async (run: unknown) => {
      ran.push(run)
      return { status: 'done' as const, result: { errors: [], warnings: [] } }
    } }
    const prechecked = await accessibilityPrecheck({ ...entry, versionId: created.meta.latestVersionId! }, admin({ threadTasks: counting }))
    expect(ran).toEqual([expect.objectContaining({ plugin: 'website', task: 'accessibility', timeoutMs: 30_000, memoryMb: 256 })])
    expect(await accessibilityPublishCheck(site.ctx().db, { ...entry, prechecked }, admin({ threadTasks: counting }))).toEqual([])
    expect(ran).toHaveLength(1)
    // Called on its own, it runs the check itself.
    expect(await accessibilityPublishCheck(site.ctx().db, entry, admin({ threadTasks: counting }))).toEqual([])
    expect(ran).toHaveLength(2)
  })

  it('leaves a version that no longer fits to the content\'s own check at publish, which refuses it before any accessibility run', async () => {
    const created = await page()
    // The stored version holds what its content's check refuses (as a component changed since it was saved would).
    await site.test.owner.update(websitePagesVersions).set({ content: { version: 2, nodes: [{ id: 's', type: 'element', tag: 'script' }] } as never })
      .where(eq(websitePagesVersions.id, created.meta.latestVersionId!))
    const ran: unknown[] = []
    const counting = { run: async (run: unknown) => {
      ran.push(run)
      return { status: 'done' as const, result: { errors: [], warnings: [] } }
    } }
    await expect(publishEntry(admin({ threadTasks: counting }), PAGES, created.id, {})).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(ran).toEqual([])
    expect(await published(created.id)).toBe('draft')
  })

  it('compares only the styles a page reads: another page\'s local styles going (as in a release with both) leave its precheck good, its own don\'t', async () => {
    // As a release does: every item is prechecked first, then in its transaction an earlier page's publish removes that
    // page's orphan local styles before a later page's check compares what it checked.
    const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    const other = await createEntry(admin(), PAGES, { data: { title: 'Ander', slug: 'ander', content: content([{ ...spacer, id: 'x' }, { ...spacer, id: 'n' }]) } })
    const created = await page()
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), local: { [other.id]: { x: red, n: red }, [created.id]: { gap: red } } } as never)
    const entry = { id: created.id, data: created.data }
    const prechecked = await accessibilityPrecheck({ ...entry, versionId: created.meta.latestVersionId! }, admin())
    await site.test.owner.delete(websiteLocalStyles).where(and(eq(websiteLocalStyles.treeId, other.id), eq(websiteLocalStyles.nodeId, 'n')))
    expect(await accessibilityPublishCheck(site.ctx().db, { ...entry, prechecked }, admin())).toEqual([])
    // The page's own local styles changed: what was checked is no longer what is published.
    await site.test.owner.delete(websiteLocalStyles).where(eq(websiteLocalStyles.treeId, created.id))
    await expect(accessibilityPublishCheck(site.ctx().db, { ...entry, prechecked }, admin())).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('publishes two pages together when the first one dropped a styled node (publishMany, as a release does)', async () => {
    // Each page's check runs before the one transaction; in it, the first page's publish removes its orphan local
    // style, which must not count as a change of what the second page's check checked.
    const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
    const first = await createEntry(admin(), PAGES, { data: { title: 'Eerste', slug: 'eerste', content: content([{ ...spacer, id: 'x' }, { ...spacer, id: 'n' }]) } })
    await publishEntry(admin(), PAGES, first.id, {})
    await saveLatestStyles(admin(), { ...emptyStyleSheet(), local: { [first.id]: { x: red, n: red } } } as never)
    // Saving the styles makes the version that carries them: the draft builds on that one.
    const styled = await getEntry(admin(), PAGES, first.id)
    await saveEntry(admin(), PAGES, first.id, { data: { ...styled.data, content: content([{ ...spacer, id: 'x' }]) }, baseVersionId: styled.meta.latestVersionId })
    const second = await createEntry(admin(), PAGES, { data: { title: 'Tweede', slug: 'tweede', content: content() } })
    await publishMany(admin(), [first, second].map(entry => ({ key: entry.id, collection: PAGES, id: entry.id, action: 'publish' as const })))
    expect([await published(first.id), await published(second.id)]).toEqual(['published', 'published'])
    const kept = await site.test.owner.select({ nodeId: websiteLocalStyles.nodeId }).from(websiteLocalStyles).where(eq(websiteLocalStyles.treeId, first.id))
    expect(kept.map(row => row.nodeId)).toEqual(['x'])
  })

  it('refuses with VALIDATION and writes the error log when core\'s own route publishes, not only the plugin\'s code', async () => {
    // The entry routes and other modules' publishes (publishMany) run with core's context, never one made for the module.
    const created = await page()
    const timeout = { run: async () => ({ status: 'timeout' as const, timeoutMs: 30_000 }) }
    await expect(publishEntry(site.core('editor', { threadTasks: timeout }), PAGES, created.id, {})).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('took longer than 30 seconds') })]
    })
    expect(await published(created.id)).toBe('draft')
    expect(await errorLog()).toEqual([['package:website', 'accessibility check', 1]])
  })
})
