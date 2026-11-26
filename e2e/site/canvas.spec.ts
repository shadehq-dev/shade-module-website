import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'
import { rgbOf } from './colours.ts'

/*
 * The website editor's canvas on SHADE's built site (editor plan C1, decision website:0002): the home page's draft on
 * /preview/canvas, framed by a page on the admin's origin that plays the editor (it sends the protocol's messages and
 * keeps what the canvas sends back). The page, built from elements (editor plan C3), renders on `@shadestack/render`,
 * every element marked; a tree and patches from the editor are rendered by the site's server and swapped in.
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

/** A tree of one heading, as the editor would send it. */
const heroTree = (headline: string) => ({
  version: 2,
  nodes: [{ id: 'hero', type: 'element', tag: 'h1', children: [{ id: 'hero-text', type: 'text', value: { kind: 'literal', value: { nl: headline } } }] }]
})

test('shows the page on the new renderer with every element marked as its node', async ({ page }) => {
  const { frame, received } = await editor(page)
  await received('ready')
  await expect(frame.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  await expect(frame.locator('section[data-shade-node="hero"]')).toHaveCount(1)
  await expect(frame.locator('h1[data-shade-node="hero-title"]')).toHaveCount(1)
  await expect(frame.locator('shade-code, [data-block-id]')).toHaveCount(0)
})

test('renders the editor\'s tree and its patches, and asks for the tree when a patch is for another revision', async ({ page }) => {
  const { frame, send, received } = await editor(page)
  await received('ready')
  await send({ type: 'tree', tree: heroTree('Nieuwe kop'), revision: 1 })
  await received('rendered', { revision: 1 })
  await expect(frame.getByRole('heading', { level: 1, name: 'Nieuwe kop' })).toBeVisible()
  await expect(frame.getByText('Ons verhaal')).toHaveCount(0)

  await send({ type: 'patch', base: 1, revision: 2, operations: [{ op: 'update', id: 'hero-text', patch: { value: { kind: 'literal', value: { nl: 'Nog een kop' } } } }] })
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
  // Its name shows only while the pointer is on it (it would cover what sits next to it).
  await expect(frame.locator('.shade-canvas-overlay--selected .shade-canvas-overlay__label')).toBeHidden()
  await frame.locator('[data-shade-node="hero"]').first().hover()
  await expect(frame.locator('.shade-canvas-overlay--selected')).toContainText('hero')

  await send({ type: 'mode', mode: 'dark' })
  await expect(frame.locator('html')).toHaveAttribute('data-shade-mode', 'dark')
  await send({ type: 'mode', mode: null })
  await expect(frame.locator('html')).not.toHaveAttribute('data-shade-mode', /./)

  // The link to the about page selects the link; the canvas stays on the page.
  await frame.getByRole('link', { name: 'Neem contact op' }).click()
  await received('select', { id: 'contact' })
  await expect(frame.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
})

test('plays the animation the editor previews on its elements, and stops it when the editor sends none (editor plan C7)', async ({ page }) => {
  const { frame, send, received } = await editor(page)
  await received('ready')
  const title = frame.locator('h1[data-shade-node="hero-title"]')
  // Edit mode marks every element for animations, by the page's tree id.
  const key = await title.getAttribute('data-shade-interaction')
  expect(key).toMatch(/:hero-title$/)
  const [tree] = key!.split(':')
  const step = { targets: ['hero-title'], at: 0, duration: 4000, delay: 0, easing: 'linear', iterations: 1, direction: 'normal', keyframes: [{ offset: 0, opacity: 0 }, { offset: 1, opacity: 1 }] }
  await send({ type: 'play', interactions: { version: 1, interactions: [{ tree, id: 'preview', trigger: { on: 'load' }, targets: ['hero-title'], steps: [step], reducedMotion: 'opacity' }] } })
  await expect.poll(() => title.evaluate(element => element.getAnimations().length)).toBe(1)
  await send({ type: 'play', interactions: null })
  await expect.poll(() => title.evaluate(element => element.getAnimations().length)).toBe(0)
})

test('outlines what a version changed, beside the selection, until the editor clears them (editor plan C8)', async ({ page }) => {
  const { frame, send, received } = await editor(page)
  await received('ready')
  await send({ type: 'marks', ids: ['hero-title', 'contact'] })
  await expect(frame.locator('.shade-canvas-overlay--marked:visible')).toHaveCount(2)
  await send({ type: 'marks', ids: [] })
  await expect(frame.locator('.shade-canvas-overlay--marked:visible')).toHaveCount(0)
})

test('shows the styles the editor and the theme screen send, in place of what the last publish compiled, without inline styles or eval', async ({ page }) => {
  // The styles and scripts the canvas's policy refuses, in every frame (zod's `new Function` probe among them).
  await page.addInitScript(() => {
    const refused: string[] = []
    Object.assign(window, { refused })
    document.addEventListener('securitypolicyviolation', (event) => {
      if (/^(style|script)-src/.test(event.effectiveDirective)) refused.push(`${event.effectiveDirective}: ${event.sample || event.blockedURI}`)
    })
  })
  const { frame, send, received } = await editor(page)
  await received('ready')
  await expect(frame.locator('style[data-shade-styles]')).toHaveCount(1)
  // The theme screen's tokens arrive as custom properties, the site's styles as rules: both take effect.
  await send({ type: 'styles', css: ':root{--color-primary:#dc2626}body{outline:3px solid rgb(1, 2, 3)}' })
  await expect.poll(() => frame.locator('html').evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())).toBe(rgbOf('#dc2626'))
  expect(await frame.locator('body').evaluate(element => getComputedStyle(element).outlineColor)).toBe('rgb(1, 2, 3)')
  // In a constructed style sheet beside the outlines' (no 'unsafe-inline' needed), in place of the page's own copy.
  await expect(frame.locator('style[data-shade-styles]')).toHaveCount(0)
  expect(await frame.locator('html').evaluate(() => document.adoptedStyleSheets.length)).toBe(2)
  await send({ type: 'styles', css: 'body{outline:3px solid rgb(4, 5, 6)}' })
  await expect.poll(() => frame.locator('body').evaluate(element => getComputedStyle(element).outlineColor)).toBe('rgb(4, 5, 6)')
  expect(await frame.locator('html').evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())).not.toBe(rgbOf('#dc2626'))
  expect(await frame.locator('html').evaluate(() => (window as unknown as { refused: string[] }).refused)).toEqual([])
})

test('is framed only by the admin, never cached, and renders only for its own page', async ({ page, request }) => {
  const response = await request.get(canvas)
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()['content-security-policy']).toContain(`frame-ancestors 'self' ${new URL(api).origin}`)
  // Styles by hash only: the canvas writes the editor's into constructed style sheets.
  expect(response.headers()['content-security-policy']).toMatch(/style-src 'self'( 'sha256-[^']+')+;/)
  expect(response.headers()['content-security-policy']).not.toContain('unsafe-inline')
  expect((await request.post(`${siteOrigin}/preview/canvas/render`, { headers: { origin: 'https://evil.example' }, data: { token: 'x', tree: heroTree('x') } })).status()).toBe(403)
  expect((await request.post(`${siteOrigin}/preview/canvas/render`, { data: { token: 'not-a-token', tree: heroTree('x') } })).status()).toBe(401)
  // Opened outside the editor's frame it is the page alone: no outlines, nothing listening.
  await page.goto(canvas)
  await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  await expect(page.locator('.shade-canvas-overlay')).toHaveCount(0)
})
