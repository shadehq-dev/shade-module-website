# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: e2e\editor.spec.ts >> opens a page on the canvas from its form, at each breakpoint, and shows where the part clicked stands
- Location: e2e\editor.spec.ts:36:1

# Error details

```
TypeError: apiRequestContext.put: Invalid URL
```

# Test source

```ts
  1   | import { createServer } from 'node:http'
  2   | import type { AddressInfo } from 'node:net'
  3   | import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
  4   | import { expectAccessible } from '@shadestack/e2e/a11y'
  5   | 
  6   | /*
  7   |  * The website editor's canvas in the admin (editor plan C1, decision 0021): opened from a page's form, the page on the
  8   |  * site's edit route in an iframe at each breakpoint's width, the part clicked there shown in the bar below with the
  9   |  * parts it stands in; and building it from elements (C2, C3). A stand-in for the site's edit route plays the canvas
  10  |  * here (the site's own tests run the real one): it says it is ready, takes the tree, and answers with a click on the
  11  |  * section's first element.
  12  |  */
  13  | 
  14  | const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/plugins/catalog/website/settings', { data: { values } })
  15  | 
  16  | /**
  17  |  * The canvas's side of the protocol, enough for the editor: ready, rendered, and, on the first tree, a click on the
  18  |  * section's first element. It keeps what it is sent (`received`), for the tests to read.
  19  |  */
  20  | const STAND_IN = `<!doctype html><html lang="en"><title>Canvas</title><main><p>The page</p></main><script>
  21  | const send = message => parent.postMessage({ source: 'shade', v: 2, ...message }, '*')
  22  | window.received = []
  23  | addEventListener('message', (event) => {
  24  |   window.received.push(event.data)
  25  |   if (event.data?.type !== 'tree' && event.data?.type !== 'patch') return
  26  |   send({ type: 'rendered', revision: event.data.revision })
  27  |   if (event.data.type === 'tree' && window.received.filter(message => message.type === 'tree').length === 1) send({ type: 'select', id: event.data.tree.nodes[0].children?.[0]?.id ?? event.data.tree.nodes[0].id })
  28  | })
  29  | send({ type: 'ready' })
  30  | </script>`
  31  | 
  32  | test.beforeAll(async ({ request }) => {
> 33  |   expect((await request.put('/api/plugins/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
      |                         ^ TypeError: apiRequestContext.put: Invalid URL
  34  | })
  35  | 
  36  | test('opens a page on the canvas from its form, at each breakpoint, and shows where the part clicked stands', async ({ page }) => {
  37  |   const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  38  |   await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  39  |   const site = `http://localhost:${(server.address() as AddressInfo).port}`
  40  |   try {
  41  |     const stamp = Date.now()
  42  |     const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] }] }
  43  |     const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Canvas ${stamp}`, slug: `canvas-${stamp}`, content } } })
  44  |     expect(created.status()).toBe(201)
  45  |     const { id } = await created.json() as { id: string }
  46  | 
  47  |     // Without a Preview address there is no canvas, and the editor says so.
  48  |     expect((await settings(page.request, { previewUrl: null })).ok()).toBe(true)
  49  |     await page.goto(`/plugins/website/pages/${id}/edit`)
  50  |     await expect(page.getByText('The page can\'t be shown here')).toBeVisible()
  51  | 
  52  |     expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
  53  |     await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)
  54  | 
  55  |     await page.goto(`/collections/website-pages/${id}`)
  56  |     await page.getByRole('link', { name: 'Open in the visual editor' }).click()
  57  |     await expect(page).toHaveURL(new RegExp(`/plugins/website/pages/${id}/edit$`))
  58  |     const canvas = page.getByTestId('website-canvas')
  59  |     await expect(canvas).toHaveAttribute('src', new RegExp(`^${site}/preview/canvas\\?token=`))
  60  | 
  61  |     // The stand-in clicked the section's line: the bar shows it, in the section.
  62  |     const path = page.getByTestId('website-editor-path')
  63  |     await expect(path.getByRole('button', { name: '<hr>' })).toHaveAttribute('aria-current', 'location')
  64  |     await expect(path.getByRole('button', { name: 'Section' })).toBeVisible()
  65  | 
  66  |     // The site's breakpoints (desktop-first: tablet 991, mobile 767) set the canvas's width.
  67  |     // Wide enough that full width is wider than every breakpoint, beside the structure and settings panels.
  68  |     await page.setViewportSize({ width: 1920, height: 1000 })
  69  |     await page.getByRole('button', { name: 'Mobile · 767px' }).click()
  70  |     await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBe(767)
  71  |     await page.getByRole('button', { name: 'Full width' }).click()
  72  |     await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBeGreaterThan(767)
  73  | 
  74  |     await expectAccessible(page)
  75  |   } finally {
  76  |     await settings(page.request, { previewUrl: 'http://localhost:4321' })
  77  |     server.close()
  78  |   }
  79  | })
  80  | 
  81  | /** A tree of elements for the tests below: a section holding a line, then two more lines. */
  82  | const linesTree = () => ({ version: 2, nodes: [
  83  |   { id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] },
  84  |   { id: 's1', type: 'element', tag: 'hr' },
  85  |   { id: 's2', type: 'element', tag: 'hr' }
  86  | ] })
  87  | 
  88  | /** Opens a new page with `content` in the editor, the stand-in as its canvas. */
  89  | async function openEditor(page: Page, site: string, title: string, content: unknown) {
  90  |   const created = await page.request.post('/api/collections/website-pages', { data: { data: { title, slug: `${title.toLowerCase().replace(/\W+/g, '-')}`, content } } })
  91  |   expect(created.status()).toBe(201)
  92  |   const { id } = await created.json() as { id: string }
  93  |   expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
  94  |   await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)
  95  |   await page.goto(`/plugins/website/pages/${id}/edit`)
  96  |   const panel = page.getByTestId('website-structure')
  97  |   return {
  98  |     id,
  99  |     order: () => panel.getByRole('treeitem').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.id)),
  100 |     row: (rowId: string) => panel.locator(`[role="treeitem"][data-id="${rowId}"]`),
  101 |     sent: () => page.frames().find(frame => frame.url().startsWith(site))!.evaluate(() => (window as unknown as { received: { type: string, revision?: number, operations?: unknown[] }[] }).received)
  102 |   }
  103 | }
  104 | 
  105 | /** The stand-in canvas on a port of its own, for one test. */
  106 | async function standIn() {
  107 |   const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  108 |   await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  109 |   return { site: `http://localhost:${(server.address() as AddressInfo).port}`, server }
  110 | }
  111 | 
  112 | test('arranges a page\'s elements: add, move by keyboard and by dragging, copy and paste, remove, undo, redo, save', async ({ page, context }) => {
  113 |   await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  114 |   const { site, server } = await standIn()
  115 |   try {
  116 |     const { id, order, row, sent } = await openEditor(page, site, `Lines ${Date.now()}`, linesTree())
  117 |     await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])
  118 | 
  119 |     // Alt+Up moves the selected element up; the canvas gets the move as a patch on the revision it has.
  120 |     await row('s2').click()
  121 |     await page.keyboard.press('Alt+ArrowUp')
  122 |     await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
  123 |     await expect.poll(async () => (await sent()).filter(message => message.type === 'patch')).toEqual([expect.objectContaining({ base: 0, revision: 1, operations: [{ op: 'move', id: 's2', position: { parentId: null, list: 'children', index: 1 } }] })])
  124 | 
  125 |     // Delete removes it; undo brings it back; redo removes it again; undo once more.
  126 |     await page.keyboard.press('Delete')
  127 |     await expect.poll(order).toEqual(['sec', 'gap', 's1'])
  128 |     await page.keyboard.press('Control+z')
  129 |     await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
  130 |     await page.keyboard.press('Control+Shift+z')
  131 |     await expect.poll(order).toEqual(['sec', 'gap', 's1'])
  132 |     await page.keyboard.press('Control+z')
  133 |     await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
```