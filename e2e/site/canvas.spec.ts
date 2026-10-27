import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'

/*
 * The website editor's canvas on SHADE's built site (editor plan C1, decision 0021): the home page's draft on
 * /preview/canvas, framed by a page on the admin's origin that plays the editor (it sends the protocol's messages and
 * keeps what the canvas sends back). The page renders on `@shadestack/render` with the old blocks as code components,
 * every node marked; a tree and patches from the editor are rendered by the site's server and swapped in.
 */

const { api, canvas } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, canvas: string }
const siteOrigin = new URL(canvas).origin
const envelope = { source: 'shade', v: 2 }

// The stand-in editor page is served by Playwright, so Chromium can't place it on the local network and would refuse
// its frame of the site (Local Network Access); the real admin is a local server like the site.
test.use({ launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] } })

/** A page on the admin's origin with the canvas in an iframe, keeping the canvas's messages. */
async function editor(page: Page) {
  // A blank page of its own on the admin's origin (the API's own pages frame nothing).
  await page.route(`${api}/canvas-host`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Editor</title><body></body>' }))
  await page.goto(`${api}/canvas-host`)
  await page.evaluate(({ url, origin }) => {
    const messages: unknown[] = []
    Object.assign(window, { canvasMessages: messages })
    window.addEventListener('message', (event) => {
      if (event.origin === origin) messages.push(event.data)
    })
    const frame = document.createElement('iframe')
    frame.src = url
    frame.style.cssText = 'width:1200px;height:900px'
    document.body.append(frame)
  }, { url: canvas, origin: siteOrigin })
  const send = (message: Record<string, unknown>) => page.evaluate(({ message, origin }) => document.querySelector('iframe')!.contentWindow!.postMessage(message, origin), { message: { ...envelope, ...message }, origin: siteOrigin })
  const received = (type: string, extra: Record<string, unknown> = {}) => expect.poll(() => page.evaluate(() => (window as unknown as { canvasMessages: unknown[] }).canvasMessages)).toContainEqual({ ...envelope, type, ...extra })
  return { frame: page.frameLocator('iframe'), send, received }
}

/** A tree of one Hero, as the editor would send it. */
const heroTree = (headline: string) => ({
  version: 2,
  nodes: [{ id: 'hero', type: 'component', component: 'hero', variant: 'split', props: { eyebrow: { kind: 'literal', value: '' }, headline: { kind: 'literal', value: headline }, subheadline: { kind: 'literal', value: '' } } }]
})

test('shows the page on the new renderer with every block marked as its node', async ({ page }) => {
  const { frame, received } = await editor(page)
  await received('ready')
  await expect(frame.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  await expect(frame.locator('shade-code[data-shade-node="hero"]')).toHaveCount(1)
  await expect(frame.locator('[data-shade-node="text"]')).toHaveCount(1)
  await expect(frame.locator('[data-block-id]')).toHaveCount(0)
})

test('renders the editor\'s tree and its patches, and asks for the tree when a patch is for another revision', async ({ page }) => {
  const { frame, send, received } = await editor(page)
  await received('ready')
  await send({ type: 'tree', tree: heroTree('Nieuwe kop'), revision: 1 })
  await received('rendered', { revision: 1 })
  await expect(frame.getByRole('heading', { level: 1, name: 'Nieuwe kop' })).toBeVisible()
  await expect(frame.getByText('Ons verhaal')).toHaveCount(0)

  await send({ type: 'patch', base: 1, revision: 2, operations: [{ op: 'update', id: 'hero', patch: { props: { headline: { kind: 'literal', value: 'Nog een kop' } } } }] })
  await received('rendered', { revision: 2 })
  await expect(frame.getByRole('heading', { level: 1, name: 'Nog een kop' })).toBeVisible()

  await send({ type: 'patch', base: 7, revision: 8, operations: [{ op: 'remove', id: 'hero' }] })
  await received('resync', { have: 2 })
})

test('outlines the node the editor selects, shows its colour mode, and selects on click without following links', async ({ page }) => {
  const { frame, send, received } = await editor(page)
  await received('ready')
  await send({ type: 'select', id: 'hero', label: 'hero' })
  await expect(frame.locator('.shade-canvas-overlay--selected')).toBeVisible()
  await expect(frame.locator('.shade-canvas-overlay--selected')).toContainText('hero')

  await send({ type: 'mode', mode: 'dark' })
  await expect(frame.locator('html')).toHaveAttribute('data-shade-mode', 'dark')
  await send({ type: 'mode', mode: null })
  await expect(frame.locator('html')).not.toHaveAttribute('data-shade-mode', /./)

  // The Hero's link to the about page selects the Hero; the canvas stays on the page.
  await frame.locator('shade-code[data-shade-node="hero"]').getByRole('link', { name: 'Over ons' }).click()
  await received('select', { id: 'hero' })
  await expect(frame.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
})

test('is framed only by the admin, never cached, and renders only for its own page', async ({ page, request }) => {
  const response = await request.get(canvas)
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()['content-security-policy']).toContain(`frame-ancestors 'self' ${new URL(api).origin}`)
  expect((await request.post(`${siteOrigin}/preview/canvas/render`, { headers: { origin: 'https://evil.example' }, data: { token: 'x', tree: heroTree('x') } })).status()).toBe(403)
  expect((await request.post(`${siteOrigin}/preview/canvas/render`, { data: { token: 'not-a-token', tree: heroTree('x') } })).status()).toBe(401)
  // Opened outside the editor's frame it is the page alone: no outlines, nothing listening.
  await page.goto(canvas)
  await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  await expect(page.locator('.shade-canvas-overlay')).toHaveCount(0)
})
