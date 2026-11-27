import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry } from '@shadestack/plugin-sdk/testing'
import { saveEntry } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { createComponent } from '../../server/components.ts'
import { getStyles } from '../../server/styles.ts'
import { saveLatestStyles } from '../testing/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * A navigation's `foldAt` names one of the site's breakpoints, or `none` (server/navigation-folds.ts): saving a page,
 * header or component that names another is refused, a styles save can't take away a breakpoint a navigation folds
 * at, and the compiled styles hold the fold rules of the breakpoints navigations use, and of no others.
 */
describe('where navigations fold', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const nav = (foldAt: string) => ({ id: 'menu', type: 'component', component: 'shade:navigation', props: { foldAt: { kind: 'literal', value: foldAt } }, slots: { items: [] } })
  const content = (foldAt: string) => ({ version: 2, nodes: [nav(foldAt)] })
  /** The site's sheet with a breakpoint `wide` at 1100px beside the usual ones. */
  const withWide = async () => saveLatestStyles(admin(), { ...emptyStyleSheet(), breakpoints: [...emptyStyleSheet().breakpoints, { id: 'wide', width: 1100 }] })
  const css = async () => (await site.read<Response>('/styles.css')).text()

  it('refuses a page or a header whose navigation folds at a breakpoint the site doesn\'t have, and takes one it has or none', async () => {
    await withWide()
    await expect(createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: content('huge') } })).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [expect.objectContaining({ message: expect.stringContaining('The navigation menu folds at the breakpoint huge') })]
    })
    await expect(createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: content('huge') } })).rejects.toMatchObject({ code: 'VALIDATION' })
    const page = await createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: content('wide') } })
    await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, content: content('none') }, baseVersionId: page.meta.latestVersionId })
    await createEntry(admin(), PARTS, { data: { title: 'Top', kind: 'header', content: content('tablet') } })
  })

  it('refuses a component whose navigation folds at a breakpoint the site doesn\'t have', async () => {
    const menu = (foldAt: string) => ({ label: 'Menu', tree: content(foldAt), props: {}, slots: {}, variants: {} })
    await expect(createComponent(admin(), 'menu', menu('huge'))).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'tree' })] })
    await createComponent(admin(), 'menu', menu('desktop'))
  })

  it('refuses a styles save that takes away a breakpoint a navigation folds at, naming where', async () => {
    await withWide()
    await createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: content('wide') } })
    await expect(saveLatestStyles(admin(), emptyStyleSheet())).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [{ path: 'breakpoints', message: 'The breakpoint wide is where the navigation folds on Home' }]
    })
    expect((await getStyles(admin())).breakpoints.map(breakpoint => breakpoint.id)).toContain('wide')
  })

  it('compiles the fold rules of the breakpoints navigations use, and only those', async () => {
    await withWide()
    const plain = await createEntry(admin(), PAGES, { data: { title: 'Plain', slug: 'plain', content: { version: 2, nodes: [] } } })
    await publishEntry(admin(), PAGES, plain.id, {})
    expect(await css()).not.toContain('data-shade-fold')

    const home = await createEntry(admin(), PAGES, { data: { title: 'Home', slug: '', content: content('wide') } })
    await publishEntry(admin(), PAGES, home.id, {})
    expect(await css()).toContain('@media (min-width:1100px){.shade-navigation[data-shade-fold="wide"]')
    expect(await css()).not.toContain('[data-shade-fold="tablet"]')
    // Never folding needs no rule of its own: render.css keeps such a navigation in a row.
    await saveEntry(admin(), PAGES, home.id, { data: { ...home.data, content: content('none') }, baseVersionId: home.meta.latestVersionId })
    await publishEntry(admin(), PAGES, home.id, {})
    expect(await css()).not.toContain('data-shade-fold')
  })
})
