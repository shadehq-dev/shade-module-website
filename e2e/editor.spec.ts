import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'

/*
 * The website editor's canvas in the admin (editor plan C1, decision 0021): opened from a page's form, the page on the
 * site's edit route in an iframe at each breakpoint's width, the part clicked there shown in the bar below with the
 * parts it stands in; and building it from elements (C2, C3). A stand-in for the site's edit route plays the canvas
 * here (the site's own tests run the real one): it says it is ready, takes the tree, and answers with a click on the
 * section's first element.
 */

const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/plugins/catalog/website/settings', { data: { values } })

/**
 * The canvas's side of the protocol, enough for the editor: ready, rendered, and, on the first tree, a click on the
 * section's first element. It keeps what it is sent (`received`), for the tests to read.
 */
const STAND_IN = `<!doctype html><html lang="en"><title>Canvas</title><main><p>The page</p></main><script>
const send = message => parent.postMessage({ source: 'shade', v: 2, ...message }, '*')
window.received = []
addEventListener('message', (event) => {
  window.received.push(event.data)
  if (event.data?.type !== 'tree' && event.data?.type !== 'patch') return
  send({ type: 'rendered', revision: event.data.revision })
  if (event.data.type === 'tree' && window.received.filter(message => message.type === 'tree').length === 1) send({ type: 'select', id: event.data.tree.nodes[0].children?.[0]?.id ?? event.data.tree.nodes[0].id })
})
send({ type: 'ready' })
</script>`

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/plugins/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('opens a page on the canvas from its form, at each breakpoint, and shows where the part clicked stands', async ({ page }) => {
  const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  const site = `http://localhost:${(server.address() as AddressInfo).port}`
  try {
    const stamp = Date.now()
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] }] }
    const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Canvas ${stamp}`, slug: `canvas-${stamp}`, content } } })
    expect(created.status()).toBe(201)
    const { id } = await created.json() as { id: string }

    // Without a Preview address there is no canvas, and the editor says so.
    expect((await settings(page.request, { previewUrl: null })).ok()).toBe(true)
    await page.goto(`/plugins/website/pages/${id}/edit`)
    await expect(page.getByText('The page can\'t be shown here')).toBeVisible()

    expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
    await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)

    await page.goto(`/collections/website-pages/${id}`)
    await page.getByRole('link', { name: 'Open in the visual editor' }).click()
    await expect(page).toHaveURL(new RegExp(`/plugins/website/pages/${id}/edit$`))
    const canvas = page.getByTestId('website-canvas')
    await expect(canvas).toHaveAttribute('src', new RegExp(`^${site}/preview/canvas\\?token=`))

    // The stand-in clicked the section's line: the bar shows it, in the section.
    const path = page.getByTestId('website-editor-path')
    await expect(path.getByRole('button', { name: '<hr>' })).toHaveAttribute('aria-current', 'location')
    await expect(path.getByRole('button', { name: 'Section' })).toBeVisible()

    // The site's breakpoints (desktop-first: tablet 991, mobile 767) set the canvas's width.
    // Wide enough that full width is wider than every breakpoint, beside the structure and settings panels.
    await page.setViewportSize({ width: 1920, height: 1000 })
    await page.getByRole('button', { name: 'Mobile · 767px' }).click()
    await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBe(767)
    await page.getByRole('button', { name: 'Full width' }).click()
    await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBeGreaterThan(767)

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

/** A tree of elements for the tests below: a section holding a line, then two more lines. */
const linesTree = () => ({ version: 2, nodes: [
  { id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] },
  { id: 's1', type: 'element', tag: 'hr' },
  { id: 's2', type: 'element', tag: 'hr' }
] })

/** Opens a new page with `content` in the editor, the stand-in as its canvas. */
async function openEditor(page: Page, site: string, title: string, content: unknown) {
  const created = await page.request.post('/api/collections/website-pages', { data: { data: { title, slug: `${title.toLowerCase().replace(/\W+/g, '-')}`, content } } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
  await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)
  await page.goto(`/plugins/website/pages/${id}/edit`)
  const panel = page.getByTestId('website-structure')
  return {
    id,
    order: () => panel.getByRole('treeitem').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.id)),
    row: (rowId: string) => panel.locator(`[role="treeitem"][data-id="${rowId}"]`),
    sent: () => page.frames().find(frame => frame.url().startsWith(site))!.evaluate(() => (window as unknown as { received: { type: string, revision?: number, operations?: unknown[] }[] }).received)
  }
}

/** The stand-in canvas on a port of its own, for one test. */
async function standIn() {
  const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  return { site: `http://localhost:${(server.address() as AddressInfo).port}`, server }
}

test('arranges a page\'s elements: add, move by keyboard and by dragging, copy and paste, remove, undo, redo, save', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { site, server } = await standIn()
  try {
    const { id, order, row, sent } = await openEditor(page, site, `Lines ${Date.now()}`, linesTree())
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    // Alt+Up moves the selected element up; the canvas gets the move as a patch on the revision it has.
    await row('s2').click()
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
    await expect.poll(async () => (await sent()).filter(message => message.type === 'patch')).toEqual([expect.objectContaining({ base: 0, revision: 1, operations: [{ op: 'move', id: 's2', position: { parentId: null, list: 'children', index: 1 } }] })])

    // Delete removes it; undo brings it back; redo removes it again; undo once more.
    await page.keyboard.press('Delete')
    await expect.poll(order).toEqual(['sec', 'gap', 's1'])
    await page.keyboard.press('Control+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's1'])
    await page.keyboard.press('Control+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])

    // Copy the section and paste it: it goes where an added element would, inside the selected section at its end,
    // with its line, under new ids.
    await row('sec').click()
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await order()).length).toBe(6)
    const ids = await order()
    const [pasted, pastedLine] = [ids[2]!, ids[3]!]
    expect(ids).toEqual(['sec', 'gap', pasted, pastedLine, 's2', 's1'])
    expect([pasted, pastedLine].filter(rowId => ['sec', 'gap'].includes(rowId))).toEqual([])
    await expect(row(pasted)).toHaveAttribute('aria-selected', 'true')
    await expect(row(pasted)).toHaveAttribute('aria-level', '2')

    // Dragged onto the middle of the section, s1 goes inside it, at the end; a line can't take another.
    await row('s1').dragTo(row('sec'))
    await expect.poll(order).toEqual(['sec', 'gap', pasted, pastedLine, 's1', 's2'])
    await expect(row('s1')).toHaveAttribute('aria-level', '2')

    // The picker adds a paragraph inside the selected section, at its end, its text in the site's language.
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('dialog').getByPlaceholder(/search/i).fill('Paragraph')
    await page.keyboard.press('Enter')
    await expect(row('sec').getByText('Text')).toBeVisible()
    await expect.poll(async () => (await order()).length).toBe(8)

    // Saved, the page's draft holds the tree as arranged; the canvas gets what the server stored.
    const before = await order()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    type Stored = { id: string, children?: Stored[] }
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: Stored[] } } }
    const flat = (nodes: Stored[]): string[] => nodes.flatMap(node => [node.id, ...flat(node.children ?? [])])
    expect(flat(stored.data.content.nodes)).toEqual(before)
    await expect(page.getByTestId('website-editor-save')).toBeDisabled()

    // Someone saves the page meanwhile: this editor's next save is refused and says so, losing nothing of theirs.
    const current = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: Record<string, unknown>, meta: { latestVersionId: string } }
    expect((await page.request.put(`/api/collections/website-pages/${id}`, { data: { data: { ...current.data, title: 'Theirs' }, baseVersionId: current.meta.latestVersionId } })).ok()).toBe(true)
    await row('s2').click()
    await page.keyboard.press('Delete')
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('website-editor-conflict')).toBeVisible()
    expect((await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { title: string } }).data.title).toBe('Theirs')

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('changes the selected element\'s settings: its tag, a link\'s address or page, a text in each language', async ({ page }) => {
  const { site, server } = await standIn()
  // English beside Dutch, for the language the text is written in.
  const { languages } = await (await page.request.get('/api/settings')).json() as { languages: unknown }
  expect((await page.request.patch('/api/settings', { data: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })).ok()).toBe(true)
  try {
    const text = (id: string, value: Record<string, string>) => ({ id, type: 'text', value: { kind: 'literal', value } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', { nl: 'Welkom' })] },
        { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [text('more-text', { nl: 'Lees meer' })] }
      ] }
    ] }
    const title = `Settings ${Date.now()}`
    const { id, row, sent } = await openEditor(page, site, title, content)
    const settingsPanel = page.getByTestId('website-element-settings')
    const updates = async () => (await sent()).filter(message => message.type === 'patch').flatMap(message => message.operations ?? [])

    // The heading becomes the page's h1: the canvas gets the update.
    await row('title').click()
    await settingsPanel.getByRole('combobox', { name: 'Element' }).click()
    await page.getByRole('option', { name: '<h1>' }).click()
    await expect(row('title')).toContainText('Heading 1')
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ tag: 'h1' }) })

    // The link's address, from the link picker.
    await row('more').click()
    const link = page.getByTestId('website-link-href')
    await link.getByRole('button', { name: '/', exact: true }).click()
    await page.getByPlaceholder('https://… or /path').fill('/contact')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'more', patch: expect.objectContaining({ attributes: { href: { kind: 'literal', value: '/contact' } } }) })
    // Then a page, by id, opening in a new tab: the renderer gives its address in each language.
    await link.getByRole('button', { name: '/contact', exact: true }).click()
    const picker = page.getByRole('dialog', { name: '/contact' })
    await picker.getByRole('tab', { name: 'On the site' }).click()
    await picker.getByRole('button', { name: 'Search…' }).click()
    await page.getByRole('option', { name: new RegExp(title) }).click()
    await picker.getByRole('switch').click()
    await picker.getByRole('button', { name: 'Apply' }).click()
    const toPage = { href: { kind: 'literal', value: { kind: 'entry', collection: 'website-pages', id } }, target: { kind: 'literal', value: '_blank' } }
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'more', patch: expect.objectContaining({ attributes: toPage }) })
    await expect(link.getByRole('button', { name: title, exact: true })).toBeVisible()

    // The text in Dutch, then in English: each language keeps its own.
    await row('title-text').click()
    const words = settingsPanel.getByRole('textbox')
    await words.fill('Welkom bij Voorbeeld')
    await words.press('Tab')
    await page.getByRole('combobox', { name: 'Language of the text' }).click()
    await page.getByRole('option', { name: /English|Engels/ }).click()
    await expect(words).toHaveValue('')
    await words.fill('Welcome to Example')
    await words.press('Tab')
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title-text', patch: { value: { kind: 'literal', value: { nl: 'Welkom bij Voorbeeld', en: 'Welcome to Example' } } } })

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: { tag: string, attributes?: Record<string, unknown> }[] }[] } } }
    expect(stored.data.content.nodes[0]!.children.map(node => node.tag)).toEqual(['h1', 'a'])
    expect(stored.data.content.nodes[0]!.children[1]!.attributes).toEqual({ href: { kind: 'literal', value: { kind: 'entry', collection: 'website-pages', id } }, target: { kind: 'literal', value: '_blank' } })

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    await page.request.patch('/api/settings', { data: { languages } })
    server.close()
  }
})

test('styles the selected element: its own styles and a class, at a breakpoint, with where each value comes from (C3)', async ({ page }) => {
  const { site, server } = await standIn()
  // The site's styles are shared by every page: put back as they were.
  const before = await (await page.request.get('/api/plugins/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }
      ] }
    ] }
    const { id, row, sent } = await openEditor(page, site, `Styles ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')

    // The editor has the whole window: no admin sidebar, its own header with the way back to the pages.
    await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveCount(0)
    await expect(page.getByTestId('website-editor-back')).toHaveAttribute('href', '/collections/website-pages')

    await row('title').click()
    await page.getByRole('tab', { name: 'Style' }).click()
    await expect(page.getByTestId('website-style-own')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('website-style-where')).toContainText('All screens')

    // A property nothing sets says so; picking a kind of value sets it.
    const colourRow = panel.getByTestId('website-style-color')
    await colourRow.getByRole('combobox', { name: 'Colour: Kind of value' }).click()
    await page.getByRole('option', { name: 'Colour', exact: true }).click()
    // The heading's own colour: the canvas gets the CSS at once, under the node's own key.
    const colour = colourRow.getByRole('textbox', { name: 'Colour' })
    await colour.fill('#ff0000')
    await colour.press('Tab')
    await expect.poll(css).toContain(`[data-shade-style="${id}:title"]{color:#ff0000}`)
    // Undone and done again, with the canvas following (the shortcuts work outside the panel's fields).
    await row('title').click()
    await page.keyboard.press('Control+z')
    await expect.poll(css).not.toContain('#ff0000')
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(css).toContain('color:#ff0000')

    // A new class, made by typing its name: the element gets it, and changes go to it.
    await page.getByRole('button', { name: 'Add a class, or type a new name' }).click()
    await page.getByPlaceholder('Find a class, or type a new name').fill('Big title')
    await page.getByRole('option', { name: /Big title/ }).click()
    await expect(page.getByTestId('website-style-class-big-title')).toHaveAttribute('aria-pressed', 'true')
    const sizes = (await sent()).filter(message => message.type === 'patch').flatMap(message => message.operations ?? [])
    expect(sizes).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ classes: ['big-title'] }) })
    const sizeRow = panel.getByTestId('website-style-font-size')
    await sizeRow.getByRole('combobox', { name: 'Size: Kind of value' }).click()
    await page.getByRole('option', { name: 'Size', exact: true }).click()
    const size = sizeRow.getByRole('spinbutton', { name: 'Size' })
    await size.fill('40')
    await size.press('Tab')
    await expect.poll(css).toContain('.big-title{font-size:40px}')

    // At the tablet's width the class's colour would lose to the element's own: the indicator says so.
    await page.getByRole('button', { name: /Tablet/ }).click()
    await expect(page.getByTestId('website-style-where')).toContainText('Tablet')
    await expect(panel.getByTestId('website-style-origin-color')).toContainText('this element')

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get('/api/plugins/website/styles')).json() as { classes: { id: string, rules: unknown[] }[], local?: Record<string, Record<string, unknown>> }
    expect(stored.classes.find(item => item.id === 'big-title')?.rules).toEqual([{ declarations: { 'font-size': { kind: 'length', value: 40, unit: 'px' } } }])
    expect(stored.local?.[id]?.title).toEqual({ rules: [{ declarations: { color: { kind: 'color', hex: '#ff0000' } } }] })

    await expectAccessible(page)
  } finally {
    await page.request.put('/api/plugins/website/styles', { data: before })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('styles a checked state with a radial gradient and a width that subtracts a size (roadmap item 9)', async ({ page }) => {
  const { site, server } = await standIn()
  const before = await (await page.request.get('/api/plugins/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] }
    const { id, row, sent } = await openEditor(page, site, `Checked ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')
    await row('sec').click()
    await page.getByRole('tab', { name: 'Style' }).click()

    // The width: the full width less a margin, in mixed units. Searching opens the closed sections.
    const find = panel.getByRole('textbox', { name: 'Find a property' })
    await find.fill('Width')
    const widthRow = panel.getByTestId('website-style-width')
    await widthRow.getByRole('combobox', { name: 'Width: Kind of value' }).click()
    await page.getByRole('option', { name: 'Size plus or minus a size' }).click()
    const second = widthRow.getByRole('spinbutton', { name: 'Width: second size' })
    await second.fill('96')
    await second.press('Tab')
    await expect.poll(css).toContain(`[data-shade-style="${id}:sec"]{width:calc(100% - 96px)}`)

    // When checked (or holding a checked one): a radial gradient, a dot one pixel wide.
    await page.getByTestId('website-style-state').click()
    await page.getByRole('option', { name: 'Checked, or holding a checked one' }).click()
    await find.fill('gradient')
    const imageRow = panel.getByTestId('website-style-background-image')
    await imageRow.getByRole('combobox', { name: 'Image or gradient: Kind of value' }).click()
    await page.getByRole('option', { name: 'Radial gradient' }).click()
    await expect.poll(css).toContain(`[data-shade-style="${id}:sec"]:where(:checked,:has(:checked)){background-image:radial-gradient(circle,#ffffff,#000000)}`)
    const at = imageRow.getByRole('spinbutton', { name: 'Colour 1 at' })
    await at.fill('1')
    await at.press('Tab')
    await imageRow.getByRole('combobox', { name: 'Colour 1: unit' }).click()
    await page.getByRole('option', { name: 'px', exact: true }).click()
    await imageRow.getByRole('checkbox', { name: 'Repeat the colours' }).click()
    await expect.poll(css).toContain('repeating-radial-gradient(circle,#ffffff 1px,#000000)')
    await expectAccessible(page)
  } finally {
    await page.request.put('/api/plugins/website/styles', { data: before })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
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

test('binds an item template to the item it is shown for, with the newest item as live values (decision 0013)', async ({ page }) => {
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
    await page.goto(`/plugins/website/pages/${id}/edit`)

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
    await row('intro').click()
    await page.getByTestId('website-make-component').click()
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

test('locks parts of a page as a designer, and holds a content editor to texts and to the locks (C6)', async ({ page, browser }) => {
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', 'Welkom')] },
        { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [text('more-text', 'Lees meer')] }
      ] }
    ] }
    const { id, row } = await openEditor(page, site, `Locks ${stamp}`, content)
    // The stand-in canvas selects the section's first element once it has the tree: after that, clicks are the test's.
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Heading 2' })).toHaveAttribute('aria-current', 'location')

    // The admin, a designer, keeps the section in place and the link's address as it is.
    const locks = page.getByTestId('website-lock-settings')
    await row('sec').click()
    await locks.getByRole('switch', { name: 'Keep in place' }).click()
    await row('more').click()
    await locks.getByTestId('website-lock-properties').click()
    await page.getByRole('option', { name: /^Attribute: Link/ }).click()
    await page.keyboard.press('Escape')
    await expect(row('sec').getByLabel('Locked')).toBeVisible()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = async () => (await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { locks?: unknown, children: { locks?: unknown, children: { value: unknown }[] }[] }[] } } }).data.content
    expect((await stored()).nodes[0]!.locks).toEqual({ structure: true })
    expect((await stored()).nodes[0]!.children[1]!.locks).toEqual({ properties: ['attributes.href'] })

    // A content editor: a custom role that may change pages, without the designer's or the builder's action.
    const email = `writer-${stamp}@example.test`
    const password = `a-long-enough-password-${stamp}`
    expect((await page.request.post('/api/roles', { data: { key: `texts-${stamp}`, name: `Texts ${stamp}`, actions: ['content.read', 'media.read', 'collections.website-pages.read', 'collections.website-pages.update', 'website.styles.read', 'website.components.read'] } })).ok()).toBe(true)
    expect((await page.request.post('/api/team', { data: { email, name: 'Tess Texts', role: 'editor', password, customRole: `texts-${stamp}` } })).ok()).toBe(true)
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.61' } })
    const tess = await context.newPage()
    await tess.goto('/login')
    await tess.getByLabel('Email').fill(email)
    await tess.getByLabel('Password').fill(password)
    await tess.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(tess).not.toHaveURL(/\/login/)

    // She sees her role, can't add, and finds the locked address read-only.
    await tess.goto(`/plugins/website/pages/${id}/edit`)
    await expect(tess.getByTestId('website-editor-role')).toHaveText('Content editor: texts, media and properties')
    await expect(tess.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0)
    const rowOf = (rowId: string) => tess.getByTestId('website-structure').locator(`[role="treeitem"][data-id="${rowId}"]`)
    const settingsPanel = tess.getByTestId('website-element-settings')
    await rowOf('more').click()
    await expect(settingsPanel.getByRole('textbox', { name: /Link/ })).toBeDisabled()
    await expect(tess.getByTestId('website-lock-settings')).toHaveCount(0)

    // Removing the section is refused as she tries; changing the heading's words is hers.
    await rowOf('sec').click()
    await tess.keyboard.press('Delete')
    await expect(tess.getByText('Only a builder or a designer removes parts of a page.').first()).toBeVisible()
    await expect(rowOf('sec')).toBeVisible()
    await rowOf('title-text').click()
    const words = settingsPanel.getByRole('textbox')
    await words.fill('Welkom bij Voorbeeld')
    await words.press('Tab')
    await tess.getByTestId('website-editor-save').click()
    await expect(tess.getByText('Page saved as a new draft').first()).toBeVisible()
    expect((await stored()).nodes[0]!.children[0]!.children[0]!.value).toEqual({ kind: 'literal', value: { nl: 'Welkom bij Voorbeeld' } })

    // The API holds her to the same rules: the locked address can't change.
    const entry = await (await tess.request.get(`/api/collections/website-pages/${id}`)).json() as { data: Record<string, unknown> & { content: { nodes: { children: { attributes?: unknown }[] }[] } }, meta: { latestVersionId: string } }
    entry.data.content.nodes[0]!.children[1]!.attributes = { href: { kind: 'literal', value: '/elders' } }
    const refused = await tess.request.put(`/api/collections/website-pages/${id}`, { data: { data: entry.data, baseVersionId: entry.meta.latestVersionId } })
    expect(refused.status()).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain('attributes.href is locked')
    await context.close()
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('animates an element in the Motion tab: a preset, its timing and targets, previewed on the canvas, saved (C7)', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', 'Welkom')] },
        { id: 'intro', type: 'element', tag: 'p', children: [text('intro-text', 'Fijn dat je er bent')] }
      ] }
    ] }
    const { id, row, sent } = await openEditor(page, site, `Motion ${Date.now()}`, content)

    // The heading slides up as it comes into view.
    await row('title').click()
    await page.getByRole('tab', { name: 'Motion' }).click()
    const motion = page.getByTestId('website-motion')
    await expect(motion).toContainText('No animations yet.')
    await motion.getByTestId('website-motion-add').click()
    await page.getByRole('option', { name: 'Slide up' }).click()
    const card = motion.getByTestId('website-motion-slideUp')
    await expect(card.getByRole('combobox').first()).toContainText('When it comes into view')
    const duration = card.getByTestId('website-motion-duration')
    await duration.fill('800')
    await duration.press('Tab')
    const from = card.getByTestId('website-motion-translateY-0')
    await expect(from).toHaveValue('24')
    await from.fill('40')
    await from.press('Tab')

    // The paragraph moves with it: picked in the structure panel.
    await card.getByTestId('website-motion-pick').click()
    await row('intro').click()
    await card.getByTestId('website-motion-pick').click()
    await expect(card).toContainText('Paragraph')

    // Previewed on the canvas: that one animation, starting at once.
    await card.getByTestId('website-motion-preview').click()
    await expect.poll(async () => (await sent()).filter(message => message.type === 'play').length).toBe(1)
    const played = (await sent()).find(message => message.type === 'play') as unknown as { interactions: { interactions: { trigger: unknown, targets: string[] }[] } }
    expect(played.interactions.interactions[0]).toMatchObject({ trigger: { on: 'load' }, targets: ['title', 'intro'] })

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/plugins/website/interactions/${id}`)).json() as { id: string, trigger: unknown, targets: string[], animation: { keyframes: unknown[], timing: unknown } }[]
    expect(stored).toEqual([expect.objectContaining({
      id: 'slideUp',
      trigger: { on: 'inView', node: 'title', threshold: 0.25, once: true },
      targets: ['title', 'intro'],
      animation: expect.objectContaining({ keyframes: [expect.objectContaining({ translateY: { kind: 'length', value: 40, unit: 'px' } }), expect.anything()], timing: expect.objectContaining({ duration: { kind: 'time', value: 800, unit: 'ms' } }) })
    })])

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('compares, shows and restores versions in History, and publishes from the editor with its accessibility check (C8)', async ({ page }) => {
  // Two pages, a version restored and two publishes with their accessibility checks.
  test.setTimeout(60_000)
  const { site, server } = await standIn()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const stamp = Date.now()
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'title', type: 'element', tag: 'h1', children: [text('title-text', 'Welkom')] }] }] }
    const { id, row, sent } = await openEditor(page, site, `History ${stamp}`, content)
    // The stand-in canvas selects the section's first element once it has the tree: after that, clicks are the test's.
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Heading 1' })).toHaveAttribute('aria-current', 'location')
    const stored = async () => (await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: { children: { value: { value: { nl: string } } }[] }[] }[] } }, meta: { status: string } })

    // A second version: the heading's words changed.
    await row('title-text').click()
    const words = page.getByTestId('website-element-settings').getByRole('textbox')
    await words.fill('Welkom thuis')
    await words.press('Tab')
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()

    // History: the first version, what changed since, outlined on the canvas.
    await page.getByTestId('website-editor-history').click()
    const history = page.getByTestId('website-history')
    await expect(history.getByRole('button', { name: /Saved|Created/ })).toHaveCount(2)
    await history.getByRole('button', { name: /Created/ }).click()
    const changes = page.getByTestId('website-history-changes')
    await expect(changes).toContainText('Changed')
    await expect(changes).toContainText('Welkom thuis')
    await expect.poll(async () => (await sent()).filter(message => message.type === 'marks').at(-1)).toMatchObject({ ids: ['title-text'] })

    // Shown on the canvas instead of the draft, nothing editable meanwhile; then the draft again.
    await page.getByTestId('website-history-show').click()
    await expect(page.getByTestId('website-editor-showing')).toBeVisible()
    await expect.poll(async () => JSON.stringify((await sent()).filter(message => message.type === 'tree').at(-1))).toContain('"Welkom"')
    await expect(page.getByTestId('website-editor-save')).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to the draft' }).first().click()
    await expect(page.getByTestId('website-editor-showing')).toHaveCount(0)

    // Restored: the first version is the draft again.
    await page.getByTestId('website-history-restore').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click()
    await expect(page.getByText('Version restored as the draft').first()).toBeVisible()
    expect((await stored()).data.content.nodes[0]!.children[0]!.children[0]!.value.value.nl).toBe('Welkom')

    // Published from the editor.
    await page.getByTestId('website-editor-publish').click()
    await expect(page.getByText('Page published').first()).toBeVisible()
    expect((await stored()).meta.status).toBe('published')
    // Its form's panel says when it was checked.
    await page.goto(`/collections/website-pages/${id}`)
    await expect(page.getByTestId('website-accessibility')).toContainText('Checked')

    // A page with an image without alt text: the publish is refused, Accessibility opens with what it said and the
    // check's errors, and one selects its image.
    const broken = { version: 2, nodes: [{ id: 'title2', type: 'element', tag: 'h1', children: [text('title2-text', 'Foto')] }, { id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/favicon.svg' } } }] }
    const other = await openEditor(page, site, `Photo ${stamp}`, broken)
    await page.getByTestId('website-editor-publish').click()
    const a11y = page.getByTestId('website-draft-accessibility')
    await expect(a11y).toContainText('The page wasn\'t published')
    await a11y.getByTestId('website-a11y-errors-0').click()
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Image' })).toHaveAttribute('aria-current', 'location')
    expect(((await (await page.request.get(`/api/collections/website-pages/${other.id}`)).json()) as { meta: { status: string } }).meta.status).toBe('draft')

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('keeps the site\'s headers and footers on their own screen: SHADE\'s to start from, a new one built in the editor, the default switched', async ({ page }) => {
  test.setTimeout(90_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    // A page first: a header is shown on one on the canvas.
    await openEditor(page, site, `Parts ${stamp}`, { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] })
    await page.goto('/plugins/website/parts')
    await expect(page.getByRole('heading', { name: 'Header and footer' }).first()).toBeVisible()
    // Switching the plugin on made SHADE's own; a site without any starts from them here.
    if (await page.getByTestId('website-parts-empty').isVisible()) await page.getByRole('button', { name: 'Start from SHADE\'s header and footer' }).click()
    const headers = page.getByTestId('website-parts-header')
    await expect(headers.getByText('Default', { exact: true })).toHaveCount(1)
    await expectAccessible(page)

    // A new header, opened in the visual editor on its own canvas.
    await page.getByTestId('website-parts-new-header').click()
    await page.getByTestId('website-part-title').fill(`Quiet ${stamp}`)
    await page.getByRole('button', { name: 'Make it' }).click()
    await expect(page).toHaveURL(/\/plugins\/website\/parts\/[0-9a-f-]{36}\/edit$/)
    await expect(page.getByTestId('website-canvas')).toHaveAttribute('src', new RegExp(`^${site}/preview/canvas\\?token=`))
    await expect(page.getByTestId('website-structure').locator('[role="treeitem"][data-id="header-root"]')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab', { name: 'Style' })).toBeVisible()
    // It fades in as it comes into view: its Motion tab, saved with it.
    await page.getByRole('tab', { name: 'Motion' }).click()
    const motion = page.getByTestId('website-motion')
    await motion.getByTestId('website-motion-add').click()
    await page.getByRole('option', { name: 'Fade in' }).click()
    await expect(motion.getByTestId('website-motion-fadeIn')).toBeVisible()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByTestId('website-editor-save')).toBeDisabled()
    // Its accessibility checked alone, as its publish checks it.
    await page.getByTestId('website-editor-a11y').click()
    await expect(page.getByTestId('website-draft-accessibility')).toContainText('on this header or footer as it is now')
    await page.getByTestId('website-a11y-check').click()
    await expect(page.getByTestId('website-draft-accessibility').getByText(/No problems found|warning/).first()).toBeVisible()
    await page.getByRole('button', { name: 'Publish' }).click()
    await expect(page.getByText('Published', { exact: true }).first()).toBeVisible()
    const partId = /parts\/([0-9a-f-]{36})\/edit/.exec(page.url())![1]
    expect(JSON.stringify(await (await page.request.get(`/api/plugins/website/interactions/part-${partId}`)).json())).toContain('header-root')

    // Back on the screen, it becomes the default header in place of the other.
    await page.getByTestId('website-editor-back').click()
    await expect(page).toHaveURL(/\/plugins\/website\/parts$/)
    const quiet = headers.locator('li', { hasText: `Quiet ${stamp}` })
    await quiet.getByRole('button', { name: 'Make default' }).click()
    await expect(quiet.getByText('Default', { exact: true })).toBeVisible()
    await expect(headers.getByText('Default', { exact: true })).toHaveCount(1)
    // The default isn't removed; the other is.
    await expect(quiet.getByRole('button', { name: 'Remove' })).toHaveCount(0)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
