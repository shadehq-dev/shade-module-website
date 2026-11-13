import { expect, test, type Page } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, openEditor, standIn } from './editor-helpers.ts'

/*
 * Components in the editor (editor plan C5, C5b, C5c): made on the Components screen or from a selection, starters
 * and their embeds, the Form and Search starters.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/plugins/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('builds components: made on the Components screen, used on a page with its property filled, made from a selection, kept while used (C5)', async ({ page }) => {
  test.setTimeout(90_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    // A page first: the component canvas shows the component on one, and the page uses it below.
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'intro', type: 'element', tag: 'p', children: [{ id: 'intro-text', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }] }] }
    const { id, row } = await openEditor(page, site, `Components ${stamp}`, content)

    // A new component, opened in the visual editor.
    await page.goto('/plugins/website/components')
    await page.getByTestId('website-components-new').click()
    await page.getByTestId('website-component-label').fill(`Price card ${stamp}`)
    await page.getByRole('button', { name: 'Make it' }).click()
    await expect(page).toHaveURL(new RegExp(`/plugins/website/components/price-card-${stamp}/edit$`))
    // Its own settings: shown while nothing is selected, and from the header's button (the stand-in canvas selects its
    // first element once it has the tree).
    const structure = page.getByTestId('website-structure')
    await expect(structure.locator('[role="treeitem"][data-id="root"]')).toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('website-component-settings').click()
    const panel = page.getByTestId('website-component-panel')
    await expect(panel).toBeVisible()
    // A property, then a heading inside its box that shows it.
    await panel.getByTestId('website-prop-new-name').fill('title')
    await panel.getByRole('button', { name: 'Add', exact: true }).first().click()
    await expect(panel.getByTestId('website-prop-title')).toBeVisible()
    await structure.locator('[role="treeitem"][data-id="root"]').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Heading', exact: true }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    await structure.getByRole('treeitem', { name: /^Text/ }).click()
    await page.getByRole('tab', { name: 'Data' }).click()
    const data = page.getByTestId('website-data-panel')
    await data.getByRole('radio', { name: 'From data' }).check()
    const formula = data.getByRole('combobox', { name: 'Formula' })
    await formula.fill('props.title')
    await expect(data.getByTestId('website-formula-value')).toContainText('title')
    await formula.press('Enter')
    await expectAccessible(page)
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Component saved').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/plugins/website/components/price-card-${stamp}`)).json() as { props: Record<string, unknown>, tree: { nodes: { children: { tag: string }[] }[] } }
    expect(Object.keys(stored.props)).toEqual(['title'])
    expect(stored.tree.nodes[0]!.children.map(node => node.tag)).toEqual(['h2'])

    // On the page: from the picker's Components group, its property filled in Settings.
    await page.goto(`/plugins/website/pages/${id}/edit`)
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: `Price card ${stamp}` }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    const settingsPanel = page.getByTestId('website-instance-settings')
    await expect(settingsPanel).toBeVisible()
    await settingsPanel.getByTestId('website-instance-prop-title').fill('Touw')
    await settingsPanel.getByTestId('website-instance-prop-title').press('Tab')

    // The intro paragraph becomes a component of its own, used in its place.
    // From the element menu: a right-click on its row.
    await row('intro').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Make a component' }).click()
    await page.getByTestId('website-make-label').fill(`Intro ${stamp}`)
    await page.getByRole('dialog').getByRole('button', { name: 'Make a component' }).click()
    await expect(page.getByText(`Made the component Intro ${stamp}`).first()).toBeVisible()
    await expect(row('intro')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toBeHidden()
    await expectAccessible(page)
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const saved = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: Record<string, unknown>[] }[] } } }
    expect(saved.data.content.nodes[0]!.children).toEqual([
      expect.objectContaining({ type: 'component', component: `intro-${stamp}` }),
      expect.objectContaining({ type: 'component', component: `price-card-${stamp}`, props: { title: { kind: 'literal', value: { nl: 'Touw' } } } })
    ])

    // Still used: not removed, and the screen says where.
    await page.goto('/plugins/website/components')
    await expect(page.getByTestId(`website-component-price-card-${stamp}`)).toBeVisible()
    await expectAccessible(page)
    await page.getByTestId(`website-component-price-card-${stamp}`).getByRole('button', { name: 'Remove' }).click()
    await expect(page.getByTestId('website-component-uses')).toContainText(`Components ${stamp}`)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('adds starter components from the Components screen, uses one on a page, and embeds HTML (C5b)', async ({ page }) => {
  test.setTimeout(90_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'intro', type: 'element', tag: 'p', children: [{ id: 'intro-text', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }] }] }
    const { id, row } = await openEditor(page, site, `Starters ${stamp}`, content)

    // The Components screen: a starter added to the library, once.
    await page.goto('/plugins/website/components')
    const hero = page.getByTestId('website-starter-hero')
    await hero.getByRole('button', { name: 'Add Hero' }).click()
    await expect(hero.getByText('In the library')).toBeVisible()
    await expect(page.getByTestId('website-component-hero')).toBeVisible()
    // List asks which data it shows.
    await page.getByTestId('website-starter-list').getByRole('button', { name: 'Add List' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('website-starter-source').click()
    await page.getByRole('option', { name: 'Posts', exact: true }).click()
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('website-component-list-website-posts')).toBeVisible()
    await expectAccessible(page)

    // On the page: the hero from the picker, its headline filled in; then an embed.
    await page.goto(`/plugins/website/pages/${id}/edit`)
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Hero', exact: true }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    const settingsPanel = page.getByTestId('website-instance-settings')
    await settingsPanel.getByTestId('website-instance-prop-headline').fill('Welkom in de werkplaats')
    await settingsPanel.getByTestId('website-instance-prop-headline').press('Tab')
    await row('intro').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Embedded HTML', exact: true }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    await page.getByTestId('website-embed-html').fill('<p>Onze kaart</p>')
    await page.getByTestId('website-embed-html').press('Tab')
    await expectAccessible(page)
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const saved = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: Record<string, unknown>[] }[] } } }
    expect(saved.data.content.nodes[0]!.children).toEqual([
      expect.objectContaining({ id: 'intro' }),
      expect.objectContaining({ type: 'embed', html: '<p>Onze kaart</p>' }),
      expect.objectContaining({ type: 'component', component: 'hero', props: expect.objectContaining({ headline: { kind: 'literal', value: expect.objectContaining({ nl: 'Welkom in de werkplaats' }) } }) })
    ])
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('adds the Form starter for a published form and the Search starter, and offers sending and searching in the Data tab (C5c)', async ({ page }) => {
  test.setTimeout(90_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
    // A page, which a component is shown on in its editor, and a published form of the form builder.
    expect((await page.request.post('/api/collections/website-pages', { data: { data: { title: `Formulier ${stamp}`, slug: `formulier-${stamp}`, content: { version: 2, nodes: [] } } } })).status()).toBe(201)
    const created = await page.request.post('/api/collections/forms', { data: { data: { title: `Vragen ${stamp}`, fields: [{ label: 'Naam', type: 'text', required: true }], submitLabel: 'Verstuur', successMessage: 'Dank je' } } })
    expect(created.status()).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await page.request.post(`/api/collections/forms/${id}/publish`, { data: {} })).ok()).toBe(true)

    await page.goto('/plugins/website/components')
    await page.getByTestId('website-starter-form').getByRole('button', { name: 'Add Form' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('website-starter-source').click()
    await page.getByRole('option', { name: `Vragen ${stamp}` }).click()
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByTestId(`website-component-form-vragen-${stamp}`)).toBeVisible()
    const search = page.getByTestId('website-starter-search')
    await search.getByRole('button', { name: 'Add Search' }).click()
    await expect(search.getByText('In the library')).toBeVisible()
    await expectAccessible(page)

    // The search's form, in its own editor: its submit searches into a list of search results.
    await page.goto('/plugins/website/components/search/edit')
    const formRow = page.getByTestId('website-structure').locator('[role="treeitem"][data-id="search-form"]')
    await expect(async () => {
      await formRow.click()
      await expect(formRow).toHaveAttribute('aria-selected', 'true', { timeout: 1000 })
    }).toPass()
    await page.getByRole('tab', { name: 'Data' }).click()
    const submit = page.getByTestId('website-event-submit')
    await expect(submit.getByText('Search the site')).toBeVisible()
    await expect(submit.getByText('Put the results in')).toBeVisible()
    await expect(page.getByTestId('website-add-action-submit')).toBeVisible()
    await page.getByTestId('website-add-action-submit').click()
    await expect(page.getByRole('option', { name: 'Search the site' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Send to a form from Forms' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('says a component was changed by someone else meanwhile, stores nothing over it, and reads it again (W2)', async ({ page }) => {
  const { site, server } = await standIn()
  const stamp = Date.now()
  const name = `note-${stamp}`
  const api = `/api/plugins/website/components/${name}`
  try {
    // A page first: the component canvas shows the component on one.
    await openEditor(page, site, `Component conflict ${stamp}`, { version: 2, nodes: [] })
    expect((await page.request.post(api, { data: { label: `Note ${stamp}`, tree: { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'section', children: [] }] } } })).ok()).toBe(true)
    await page.goto(`/plugins/website/components/${name}/edit`)
    const structure = page.getByTestId('website-structure')
    await expect(structure.locator('[role="treeitem"][data-id="root"]')).toHaveAttribute('aria-selected', 'true')

    // Someone else changes it meanwhile, against the revision they read.
    const { name: _name, updatedAt, ...theirs } = await (await page.request.get(api)).json() as Record<string, unknown>
    expect((await page.request.put(api, { data: { ...theirs, label: 'Theirs', revision: updatedAt } })).ok()).toBe(true)

    // This editor adds a heading and saves: refused, said so, and theirs is kept.
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Heading', exact: true }).click()
    await expect.poll(() => structure.getByRole('treeitem').count()).toBeGreaterThan(1)
    await page.getByTestId('website-editor-save').click()
    const conflict = page.getByTestId('website-editor-conflict')
    await expect(conflict).toBeVisible()
    await expect(conflict).toContainText('Someone else saved this component')
    const stored = await (await page.request.get(api)).json() as { label: string, tree: { nodes: { children?: unknown[] }[] } }
    expect(stored.label).toBe('Theirs')
    expect(stored.tree.nodes[0]!.children ?? []).toEqual([])
    await expectAccessible(page)

    // Reading it again drops the heading and saves again from what is stored.
    await conflict.getByRole('button', { name: 'Reload the component' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Reload and lose my changes' }).click()
    await expect(conflict).toBeHidden()
    await expect(structure.getByRole('treeitem')).toHaveCount(1)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
