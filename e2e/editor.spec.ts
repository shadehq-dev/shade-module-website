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

/** The canvas's side of the protocol, enough for the editor: ready, rendered, and a click on a node. */
const STAND_IN = `<!doctype html><html lang="en"><title>Canvas</title><main><p>The page</p></main><script>
const send = message => parent.postMessage({ source: 'shade', v: 2, ...message }, '*')
addEventListener('message', (event) => {
  if (event.data?.type !== 'tree') return
  send({ type: 'rendered', revision: event.data.revision })
  send({ type: 'select', id: event.data.tree.nodes[0].slots.children[0].id })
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
