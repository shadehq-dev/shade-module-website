import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'

/*
 * The website editor's canvas in the admin (editor plan C1, decision 0021): opened from a page's form, the page on the
 * site's edit route in an iframe at each breakpoint's width, the part clicked there shown in the bar below with the
 * parts it stands in. A stand-in for the site's edit route plays the canvas here (the site's own tests run the real
 * one): it says it is ready, takes the tree, and answers with a click on the section's first block.
 */

const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/plugins/catalog/website/settings', { data: { values } })

/**
 * The canvas's side of the protocol, enough for the editor: ready, rendered, and, on the first tree, a click on the
 * section's first block. It keeps what it is sent (`received`), for the tests to read.
 */
const STAND_IN = `<!doctype html><html lang="en"><title>Canvas</title><main><p>The page</p></main><script>
const send = message => parent.postMessage({ source: 'shade', v: 2, ...message }, '*')
window.received = []
addEventListener('message', (event) => {
  window.received.push(event.data)
  if (event.data?.type !== 'tree' && event.data?.type !== 'patch') return
  send({ type: 'rendered', revision: event.data.revision })
  if (event.data.type === 'tree' && window.received.filter(message => message.type === 'tree').length === 1) send({ type: 'select', id: event.data.tree.nodes[0].slots?.children?.[0]?.id ?? event.data.tree.nodes[0].id })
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
    const content = [{ id: 'sec', type: 'section', variant: 'default', props: { background: 'surface', backgroundImage: null, padding: 'md', width: 'container', anchor: '' }, children: [
      { id: 'gap', type: 'spacer', variant: 'space', props: { size: 'md' } }
    ] }]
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

    // The stand-in clicked the section's spacer: the bar shows it, in the section.
    const path = page.getByTestId('website-editor-path')
    await expect(path.getByRole('button', { name: 'spacer' })).toHaveAttribute('aria-current', 'location')
    await expect(path.getByRole('button', { name: 'section' })).toBeVisible()

    // The site's breakpoints (desktop-first: tablet 991, mobile 767) set the canvas's width.
    // Wide enough that full width is wider than every breakpoint, beside the structure panel.
    await page.setViewportSize({ width: 1600, height: 900 })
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

test('arranges a page\'s blocks: add, move by keyboard and by dragging, copy and paste, remove, undo, redo, save', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  const site = `http://localhost:${(server.address() as AddressInfo).port}`
  try {
    const stamp = Date.now()
    const spacer = (id: string) => ({ id, type: 'spacer', variant: 'space', props: { size: 'md' } })
    const content = [
      { id: 'sec', type: 'section', variant: 'default', props: { background: 'surface', backgroundImage: null, padding: 'md', width: 'container', anchor: '' }, children: [spacer('gap')] },
      spacer('s1'),
      spacer('s2')
    ]
    const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Blocks ${stamp}`, slug: `blocks-${stamp}`, content } } })
    expect(created.status()).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
    await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)

    await page.goto(`/plugins/website/pages/${id}/edit`)
    const panel = page.getByTestId('website-structure')
    const rows = panel.getByRole('treeitem')
    const order = () => rows.evaluateAll(items => items.map(item => (item as HTMLElement).dataset.id))
    const row = (rowId: string) => panel.locator(`[role="treeitem"][data-id="${rowId}"]`)
    const canvas = () => page.frames().find(frame => frame.url().startsWith(site))!
    const sent = () => canvas().evaluate(() => (window as unknown as { received: { type: string, revision?: number }[] }).received)
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    // Alt+Up moves the selected block up; the canvas gets the move as a patch on the revision it has.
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

    // Copy the section and paste it after itself: the copy and its spacer under new ids.
    await row('sec').click()
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await order()).length).toBe(6)
    const pasted = (await order())[2]!
    expect(pasted).not.toBe('sec')
    await expect(row(pasted)).toHaveAttribute('aria-selected', 'true')

    // Dragged onto the middle of the section, s1 goes inside it, at the end; a spacer can't take another.
    await row('s1').dragTo(row('sec'))
    await expect.poll(order).toEqual(['sec', 'gap', 's1', pasted, expect.any(String), 's2'])
    await expect(row('s1')).toHaveAttribute('aria-level', '2')

    // A block from the picker goes after the selected one.
    await row('s2').click()
    await page.getByRole('button', { name: 'Add block' }).click()
    await page.getByRole('dialog').getByPlaceholder(/search/i).fill('Spacer')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await order()).length).toBe(7)

    // Saved, the page's draft holds the tree as arranged; the canvas gets what the server stored.
    const before = await order()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { id: string, slots?: { children?: { id: string }[] } }[] } } }
    const ids = stored.data.content.nodes.flatMap(node => [node.id, ...(node.slots?.children ?? []).map(child => child.id)])
    expect(ids).toEqual(before)
    await expect(page.getByTestId('website-editor-save')).toBeDisabled()

    // Someone saves the page meanwhile: this editor's next save is refused and says so, losing nothing of theirs.
    const current = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: Record<string, unknown>, meta: { latestVersionId: string } }
    expect((await page.request.put(`/api/collections/website-pages/${id}`, { data: { data: { ...current.data, title: `Blocks ${stamp} (theirs)` }, baseVersionId: current.meta.latestVersionId } })).ok()).toBe(true)
    await row('s2').click()
    await page.keyboard.press('Delete')
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('website-editor-conflict')).toBeVisible()
    expect((await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { title: string } }).data.title).toBe(`Blocks ${stamp} (theirs)`)

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
