import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, type APIRequestContext, type Page } from '@playwright/test'

/*
 * What the editor's specs share: a stand-in for the site's edit route that plays the canvas, and the helpers that open a
 * page in the editor against it.
 */

export const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/packages/catalog/website/settings', { data: { values } })

/**
 * The canvas's side of the protocol, enough for the editor: ready, rendered, and, on the first tree, a click on the
 * section's first element (its id in `clicked`, null on an empty page). It keeps what it is sent (`received`), for the
 * tests to read.
 */
export const STAND_IN = `<!doctype html><html lang="en"><title>Canvas</title><main><p>The page</p></main><script>
const send = message => parent.postMessage({ source: 'shade', v: 2, ...message }, '*')
window.send = send
window.received = []
addEventListener('message', (event) => {
  window.received.push(event.data)
  if (event.data?.type !== 'tree' && event.data?.type !== 'patch') return
  send({ type: 'rendered', revision: event.data.revision })
  if (event.data.type === 'tree' && window.received.filter(message => message.type === 'tree').length === 1) {
    const first = event.data.tree.nodes[0]
    window.clicked = first ? first.children?.[0]?.id ?? first.id : null
    if (first) send({ type: 'select', id: window.clicked })
  }
})
send({ type: 'ready' })
</script>`

/** A tree of elements for the tests below: a section holding a line, then two more lines. */
export const linesTree = () => ({ version: 2, nodes: [
  { id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] },
  { id: 's1', type: 'element', tag: 'hr' },
  { id: 's2', type: 'element', tag: 'hr' }
] })

/**
 * Opens a new page with `content` in the editor, the stand-in as its canvas. It returns once the stand-in's first
 * click is selected: arriving later, that click would take the selection from the test's own.
 */
export async function openEditor(page: Page, site: string, title: string, content: unknown) {
  const created = await page.request.post('/api/collections/website-pages', { data: { data: { title, slug: `${title.toLowerCase().replace(/\W+/g, '-')}`, content } } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  expect((await settings(page.request, { previewUrl: site })).ok()).toBe(true)
  await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] }).toContain(site)
  await page.goto(`/modules/website/pages/${id}/edit`)
  const panel = page.getByTestId('website-structure')
  const canvas = () => page.frames().find(frame => frame.url().startsWith(site))
  let clicked: string | null | undefined
  await expect.poll(async () => (clicked = await canvas()?.evaluate(() => (window as unknown as { clicked?: string | null }).clicked))).not.toBeUndefined()
  if (clicked) await expect(panel.locator(`[role="treeitem"][data-id="${clicked}"]`)).toHaveAttribute('aria-selected', 'true')
  return {
    id,
    order: () => panel.getByRole('treeitem').evaluateAll(items => items.map(item => (item as HTMLElement).dataset.id)),
    row: (rowId: string) => panel.locator(`[role="treeitem"][data-id="${rowId}"]`),
    sent: () => canvas()!.evaluate(() => (window as unknown as { received: { type: string, revision?: number, operations?: unknown[] }[] }).received)
  }
}

/** The stand-in canvas on a port of its own, for one test. */
export async function standIn() {
  const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  return { site: `http://localhost:${(server.address() as AddressInfo).port}`, server }
}
