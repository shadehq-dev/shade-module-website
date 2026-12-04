import { expect, test, type Page } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, openEditor, standIn } from './editor-helpers.ts'

/*
 * The editor's Data tab (editor plan C4, C4b, decision website:0001): formulas bound to a page's data, parts per visitor and
 * interactive parts, and an item template.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('binds a page to data: a text to its title, a list of posts, a condition, checked as typed (C4)', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    // A published post, for the live values.
    const stamp = Date.now()
    const post = await page.request.post('/api/collections/website-posts', { data: { data: { title: `Bericht ${stamp}`, slug: `bericht-${stamp}` } } })
    expect(post.status()).toBe(201)
    expect((await page.request.post(`/api/collections/website-posts/${(await post.json() as { id: string }).id}/publish`, { data: {} })).ok()).toBe(true)

    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }
      ] }
    ] }
    const title = `Data ${stamp}`
    const { id, row, sent } = await openEditor(page, site, title, content)
    const updates = async () => (await sent()).filter(message => message.type === 'patch').flatMap(message => message.operations ?? [])
    const panel = page.getByTestId('website-data-panel')

    // The heading's text from the page's title: checked as typed, with what it shows now.
    await row('title-text').click()
    await page.getByRole('tab', { name: 'Data' }).click()
    await panel.getByRole('radio', { name: 'From data' }).check()
    const formula = panel.getByRole('combobox', { name: 'Formula' })
    await formula.fill('entry.price')
    await expect(panel.getByTestId('website-formula-problem')).toBeVisible()
    await formula.fill('entry.ti')
    // The suggestion puts the name in.
    await page.getByRole('option', { name: /entry\.title/ }).click()
    await expect(formula).toHaveValue('entry.title')
    await expect(panel.getByTestId('website-formula-value')).toContainText(title)
    await formula.press('Enter')
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title-text', patch: { value: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['title'] } } } })
    // The settings show it, with the way back to the Data tab.
    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect(page.getByTestId('website-element-settings')).toContainText('= entry.title')

    // A list of the posts, from the picker's Data group, inside the section.
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Repeat for each' }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    await expect(page.getByTestId('website-structure')).toContainText('For each item')
    await expect(page.getByTestId('website-structure')).toContainText('When there are none')
    await page.getByTestId('website-data-source').click()
    await page.getByRole('option', { name: 'Posts' }).click()
    // The picker shows the item, with the newest post's title.
    await expect(page.getByTestId('website-data-picker')).toContainText('item')
    await expect(page.getByTestId('website-data-picker')).toContainText(`Bericht ${stamp}`)
    await panel.getByRole('switch', { name: 'Show something when there are no items' }).click()
    await expect(page.locator('[role="treeitem"][data-id$=":empty"] + [role="treeitem"]')).toContainText('Paragraph')

    // A condition on the item, inside the list: refused while it reads what isn't there.
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Show if' }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    const condition = panel.getByRole('combobox', { name: 'Condition' })
    await condition.fill('item.price > 3')
    await expect(panel.getByTestId('website-formula-problem')).toBeVisible()
    await condition.fill('item.title != ""')
    await expect(panel.getByTestId('website-formula-value')).toContainText('true')
    await condition.press('Enter')

    await expectAccessible(page)

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: Record<string, unknown>[] }[] } } }
    const [heading, each] = stored.data.content.nodes[0]!.children
    expect(heading).toMatchObject({ children: [{ value: { kind: 'binding' } }] })
    expect(each).toMatchObject({ type: 'each', source: { kind: 'literal', value: { source: 'collection:website-posts' } }, empty: [{ tag: 'p' }] })
    expect((each as { children: Record<string, unknown>[] }).children.find(node => node.type === 'if')).toMatchObject({ condition: { kind: 'binding', expression: { type: 'binary', operator: '!=' } } })
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('adds parts per visitor and interactive parts, with the values they keep and what their buttons do (C4b)', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] }
    const { id, row } = await openEditor(page, site, `Islands ${Date.now()}`, content)
    const structure = page.getByTestId('website-structure')
    const panel = page.getByTestId('website-data-panel')

    // An interactive part: a button that shows and hides a paragraph, keeping whether it is open.
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Interactive part' }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    await expect(structure.getByRole('treeitem', { name: /Interactive part/ })).toBeVisible()
    await expect(panel.getByTestId('website-state-open')).toBeVisible()
    // A text value it keeps too.
    await panel.getByTestId('website-state-new-name').fill('label')
    await panel.getByRole('combobox', { name: 'Type of the new value' }).click()
    await page.getByRole('option', { name: 'Text' }).click()
    await panel.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(panel.getByTestId('website-state-label')).toBeVisible()
    // Kept in the browser, across pages: shared by every interactive part with a kept label.
    await panel.getByTestId('website-state-kept-label').click()
    await expect(panel.getByTestId('website-state-kept-label')).toHaveAttribute('aria-checked', 'true')

    // The button switches it, and sets the label from the page's title.
    await structure.getByRole('treeitem', { name: /Button/ }).click()
    await page.getByRole('tab', { name: 'Data' }).click()
    const click = panel.getByTestId('website-event-click')
    await expect(click.getByTestId('website-action-click-0')).toContainText('Switch a value on or off')
    await click.getByTestId('website-add-action-click').click()
    await page.getByRole('option', { name: 'Set a value' }).click()
    const set = click.getByTestId('website-action-click-1')
    await set.getByRole('combobox', { name: 'Which value' }).click()
    await page.getByRole('option', { name: 'state.label' }).click()
    const value = set.getByRole('combobox', { name: 'New value' })
    await value.fill('upper(entry.title)')
    await expect(set.getByTestId('website-formula-value')).toContainText('ISLANDS')
    // After an action's formula, the data picker offers the island's values and the element's event, and fills it.
    await expect(page.getByTestId('website-data-picker')).toContainText('state')
    await expect(page.getByTestId('website-data-picker')).toContainText('event')
    await value.fill('upper(')
    await page.getByTestId('website-data-picker').getByRole('button', { name: /^title/ }).first().click()
    await expect(value).toHaveValue('upper(entry.title')
    await value.fill('upper(entry.title)')
    await value.press('Enter')

    // A part per visitor: a greeting by name, for those signed in.
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('button', { name: 'Part per visitor' }).click()
    await expect(page.getByTestId('website-element-picker')).toBeHidden()
    await expect(panel).toContainText('visitor.signedIn')

    await expectAccessible(page)

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: Record<string, unknown>[] }[] } } }
    const [client, serverIsland] = stored.data.content.nodes[0]!.children
    expect(client).toMatchObject({ type: 'island', render: 'client', state: { open: { type: 'boolean' }, label: { type: 'text', kept: true } } })
    const button = (client as { children: { tag?: string, events?: unknown }[] }).children.find(node => node.tag === 'button')
    expect(button?.events).toEqual([{ on: 'click', actions: [{ action: 'toggleState', state: 'open' }, { action: 'setState', state: 'label', value: expect.objectContaining({ type: 'call' }) }] }])
    expect(serverIsland).toMatchObject({ type: 'island', render: 'server' })
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('binds an item template to the item it is shown for, with the newest item as live values (decision website:0001)', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const stamp = Date.now()
    const post = await page.request.post('/api/collections/website-posts', { data: { data: { title: `Template post ${stamp}`, slug: `template-post-${stamp}` } } })
    expect((await page.request.post(`/api/collections/website-posts/${(await post.json() as { id: string }).id}/publish`, { data: {} })).ok()).toBe(true)
    // The posts' template (one per collection): a page made one in its form, here through the API.
    const content = { version: 2, nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: 'Bericht' } } }] }] }
    const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Template ${stamp}`, slug: `template-${stamp}`, templateFor: 'website-posts', itemPath: `items-${stamp}`, content } } })
    expect(created.status()).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
    await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)
    await page.goto(`/modules/website/pages/${id}/edit`)

    await page.getByTestId('website-structure').locator('[role="treeitem"][data-id="title-text"]').click()
    await page.getByRole('tab', { name: 'Data' }).click()
    const panel = page.getByTestId('website-data-panel')
    await expect(panel.getByTestId('website-data-template')).toContainText('Posts')
    await panel.getByRole('radio', { name: 'From data' }).check()
    const formula = panel.getByRole('combobox', { name: 'Formula' })
    // `entry` is the post: its fields, not the page's.
    await formula.fill('entry.itemPath')
    await expect(panel.getByTestId('website-formula-problem')).toBeVisible()
    await formula.fill('entry.title')
    await expect(panel.getByTestId('website-formula-value')).toContainText(`Template post ${stamp}`)
    await formula.press('Enter')
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('lists only what comes from data, adds a value from data from its menu, and takes it away again', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/over-ons' } }, children: [{ id: 'more-text', type: 'text', value: { kind: 'literal', value: { nl: 'Meer' } } }] }] }] }
    const { row } = await openEditor(page, site, `Bindings ${Date.now()}`, content)
    await row('more').click()
    await page.getByRole('tab', { name: 'Data' }).click()
    const panel = page.getByTestId('website-data-panel')
    // Nothing comes from data yet: no fields, only the menu that adds one.
    await expect(panel).toContainText('Nothing here comes from data yet.')
    await expect(panel.getByTestId(/^website-data-attribute-/)).toHaveCount(0)
    await panel.getByTestId('website-data-add').click()
    await page.getByRole('menuitem', { name: 'Tooltip' }).click()
    await expect(panel.getByTestId('website-data-attribute-title')).toBeVisible()
    await expect(panel.getByRole('combobox', { name: 'Formula for Tooltip' })).toBeVisible()
    // Taken away again: the attribute is fixed, in the settings.
    await panel.getByRole('button', { name: 'Stop taking Tooltip from data' }).click()
    await expect(panel.getByTestId(/^website-data-attribute-/)).toHaveCount(0)
    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
