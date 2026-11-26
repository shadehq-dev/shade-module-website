import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { DEFAULT_DARK_COLORS, DEFAULT_THEME } from '../../shared/theme.ts'
import { rgbOf } from './colours.ts'

/*
 * SHADE's built site on this plugin's content (e2e/site-seed.ts): its pages, built from elements, at their paths in
 * both languages, the navigation and footer around them, its redirects in the site's rules, and the theme and styles. SHADE's site repository has the full tests of the site itself.
 */

test('builds the pages, navigation and footer it keeps', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  // The header and footer SHADE starts a site with (trees, around every page), showing the Navigation and Footer screens' content.
  await expect(page.getByRole('banner').getByRole('navigation', { name: 'Hoofdmenu' })).toContainText('Over ons')
  await expect(page.getByRole('contentinfo')).toContainText('Voorbeeld')
  await page.goto('/en')
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Example' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'A blue sky' })).toBeVisible()
})

test('opens the header\'s menu on a phone with its button, and closes it with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/')
  const menu = page.getByRole('banner').getByRole('navigation', { name: 'Hoofdmenu' })
  const toggle = page.getByRole('banner').getByRole('button', { name: 'Menu' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(menu.getByRole('link', { name: 'Over ons' })).toBeHidden()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getByRole('link', { name: 'Over ons' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle).toBeFocused()
})

test('builds a page using a library component: its property, its slot, its variant (editor plan C5)', async ({ page }) => {
  await page.goto('/over-ons')
  const feature = page.locator('main article').filter({ hasText: 'Onze werkplaatsen' })
  await expect(feature.getByRole('heading', { level: 2, name: 'Onze werkplaatsen' })).toBeVisible()
  await expect(feature).toContainText('Drie werkplaatsen, één voorbeeld.')
  await expect(feature).toHaveClass(/\blead\b/)
  await page.goto('/en/about-us')
  await expect(page.getByRole('heading', { level: 2, name: 'Our workshops' })).toBeVisible()
})

test('writes a page\'s structured data presets as JSON-LD beside the site\'s own', async ({ page }) => {
  await page.goto('/over-ons')
  const written = await page.locator('script[type="application/ld+json"]').evaluateAll(scripts => scripts.map(script => JSON.parse(script.textContent ?? '{}') as Record<string, unknown>))
  expect(written.map(item => item['@type'])).toEqual(['WebSite', 'Organization', 'Article', 'FAQPage'])
  expect(written[2]).toMatchObject({ headline: 'Over ons', inLanguage: 'nl', author: { '@type': 'Person', name: 'Sanne de Vries' }, mainEntityOfPage: { '@id': expect.stringMatching(/\/over-ons$/) } })
  expect(written[3]).toMatchObject({ mainEntity: [{ '@type': 'Question', name: 'Waar zitten jullie?', acceptedAnswer: { text: 'In drie werkplaatsen.' } }] })
  // A page without presets carries the two of the site only.
  await page.goto('/')
  expect(await page.locator('script[type="application/ld+json"]').count()).toBe(2)
})

test('builds a page with a starter component and embedded HTML (editor plan C5b)', async ({ page }) => {
  await page.goto('/over-ons')
  // The Call to action starter as a banner: its headline and button from the page, its look from its own styles and class.
  const cta = page.locator('main section').filter({ has: page.getByRole('heading', { level: 2, name: 'Kom langs' }) })
  await expect(cta).toHaveClass(/\bcta-banner\b/)
  await expect(cta.getByRole('link', { name: 'Plan een bezoek' })).toHaveAttribute('href', '/contact')
  // The embed, cleaned: its paragraph and link kept.
  await expect(page.locator('main').getByText('Onze kaart')).toBeVisible()
  await expect(page.locator('main').getByRole('link', { name: 'vind je hier' })).toHaveAttribute('href', '/contact')
  await page.goto('/en/about-us')
  await expect(page.getByRole('heading', { level: 2, name: 'Come by' })).toBeVisible()
})

test('links the page in its other language (editor plan C5c)', async ({ page }) => {
  await page.goto('/over-ons')
  // The language switcher: this page in English by its code, named in English on hover; Dutch, the page's own, as text.
  const languages = page.getByRole('navigation', { name: 'Taal' })
  const english = languages.getByRole('link', { name: 'EN', exact: true })
  await expect(english).toHaveAttribute('href', '/en/about-us')
  await expect(english).toHaveAttribute('hreflang', 'en')
  await expect(english).toHaveAttribute('title', 'English')
  await expect(languages.getByText('NL', { exact: true })).toHaveAttribute('title', 'Nederlands')
  await expect(languages.getByRole('link', { name: 'NL', exact: true })).toHaveCount(0)
  await expectAccessible(page)

  await page.goto('/en/about-us')
  await expect(page.getByRole('navigation', { name: 'Language' }).getByRole('link', { name: 'NL', exact: true })).toHaveAttribute('href', '/over-ons')
})

test('searches the built site from a search box built from elements (editor plan C5c)', async ({ page }) => {
  await page.goto('/zoeken')
  await page.getByRole('searchbox', { name: 'Zoek op deze site' }).fill('fietsenrekken')
  await page.getByRole('button', { name: 'Zoeken' }).click()
  await expect(page.getByRole('link', { name: 'Nieuwe fietsenrekken' })).toBeVisible()
  await expect(page.locator('main output')).toContainText('gevonden')
  // With its results, the search page meets WCAG 2.1 AA.
  await expectAccessible(page)
  await page.getByRole('searchbox', { name: 'Zoek op deze site' }).fill('xyzzy')
  await page.getByRole('button', { name: 'Zoeken' }).click()
  await expect(page.getByText('Niets gevonden.')).toBeVisible()
})

test('builds a page bound to data: its own title, the site\'s name and the newest posts (editor plan C4)', async ({ page }) => {
  await page.goto('/nieuws')
  await expect(page.getByRole('heading', { level: 1, name: 'Nieuws' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Wat er speelt in Voorbeeld')
  // Newest first, one article each; the list's "none" text is left out of the page.
  await expect(page.locator('main').getByRole('heading', { level: 2 })).toHaveText(['Nieuwe fietsenrekken', 'De werkplaats is open'])
  await expect(page.locator('main')).not.toContainText('Nog geen nieuws')
})

test('builds each post\'s own page from the posts\' template, linked from the news list (decision website:0001)', async ({ page }) => {
  await page.goto('/nieuws')
  await page.getByRole('article').filter({ hasText: 'De werkplaats is open' }).getByRole('link', { name: 'Lees verder' }).click()
  await expect(page).toHaveURL(/\/berichten\/de-werkplaats-is-open\/?$/)
  await expect(page.getByRole('heading', { level: 1, name: 'De werkplaats is open' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Adres: /berichten/de-werkplaats-is-open')
})

test('builds parts per visitor and parts that respond in the browser (editor plan C4b)', async ({ page }) => {
  await page.goto('/nieuws')
  // Rendered per request, for nobody signed in here.
  await expect(page.getByRole('link', { name: 'Log in voor je eigen overzicht' })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Welkom terug')
  // The button shows and hides more, in the browser.
  const more = page.getByRole('button', { name: 'Toon meer' })
  await expect(page.locator('main')).not.toContainText('Elke maand een nieuw fietsenrek.')
  await more.click()
  await expect(page.getByText('Elke maand een nieuw fietsenrek.')).toBeVisible()
  // Its icon, written by the browser from the server's SVG, as SVG (UI review 6b).
  const icon = page.locator('p', { hasText: 'Elke maand een nieuw fietsenrek.' }).locator('shade-icon svg')
  await expect(icon).toHaveCount(1)
  expect(await icon.evaluate(svg => [svg.namespaceURI, svg.querySelectorAll('path, circle').length > 0, svg.getAttribute('aria-hidden')])).toEqual(['http://www.w3.org/2000/svg', true, 'true'])
  await more.click()
  await expect(page.getByText('Elke maand een nieuw fietsenrek.')).toBeHidden()
})

test('starts at night as the theme says, switches with a button that says which mode shows, and remembers the choice (UI review 6b, TS5)', async ({ page }) => {
  // The theme's default mode is dark (the seed): the page starts there even on a light device.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/nieuws')
  await expect(page.locator('html')).toHaveAttribute('data-shade-mode', 'dark')
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const night = await background()
  const dark = page.getByRole('button', { name: 'Kleurmodus: Donker' })
  await expect(dark).toBeVisible()
  await expect(dark).toHaveText('Donker', { useInnerText: true })
  await expect(dark).not.toHaveAttribute('aria-pressed')
  await dark.click()
  await expect(page.locator('html')).toHaveAttribute('data-shade-mode', 'light')
  await expect(page.getByRole('button', { name: 'Kleurmodus: Licht' })).toHaveText('Licht', { useInnerText: true })
  expect(await background()).not.toBe(night)
  // Remembered on this device: the next page starts in day.
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-shade-mode', 'light')
  await expect(page.getByRole('button', { name: 'Kleurmodus: Licht' })).toBeVisible()
  await page.getByRole('button', { name: 'Kleurmodus: Licht' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-shade-mode', 'dark')
})

test('plays a page\'s animations: one as it opens, one an island\'s button asks for, and its footer\'s (editor plan C7)', async ({ page }) => {
  await page.goto('/nieuws')
  const title = page.getByRole('heading', { level: 1, name: 'Nieuws' })
  await expect(title).toHaveAttribute('data-shade-interaction', /:news-title$/)
  // The title fades in once the runtime started; it ends as its styles say.
  await expect.poll(() => title.evaluate(element => Number(getComputedStyle(element).opacity))).toBe(1)
  // Its footer's line too: the page's and the footer's in one script.
  const line = page.getByText('Voorbeeld, rustig aan de rand van de stad')
  await expect(line).toHaveAttribute('data-shade-interaction', /^part-.+:quiet-line$/)
  const script = page.locator('script#shade-interactions')
  await expect(script).toHaveCount(1)
  expect(await script.textContent()).toContain('quiet-line')
  expect(await script.textContent()).toContain('news-title')
  await expect.poll(() => line.evaluate(element => Number(getComputedStyle(element).opacity))).toBe(1)
  // The button's click plays the wave from its island, while the more text shows.
  const more = page.getByRole('button', { name: 'Toon meer' })
  await more.click()
  await expect(page.getByText('Elke maand een nieuw fietsenrek.')).toBeVisible()
  await expect.poll(() => more.evaluate(element => element.getAnimations().length)).toBeGreaterThan(0)
  // A page without animations loads no runtime.
  await page.goto('/zoeken')
  await expect(page.locator('script#shade-interactions')).toHaveCount(0)
})

test('pins a scroll scene from its starter and tilts its layers apart with the scroll; in order on a phone; at its end at once under reduced motion', async ({ page }) => {
  const part = (node: string) => page.locator(`[data-s$=":pinned-scene-${node}"]`)
  /** How far the stack has tilted back, in degrees (0 when it isn't turned). */
  const tilt = () => part('stack').evaluate(element => Number(/(-?[\d.]+)deg/.exec(getComputedStyle(element).rotate)?.[1] ?? 0))
  /** Scrolls the scene `fraction` of the way through the stretch it is pinned for. */
  const scrollTo = (fraction: number) => part('root').evaluate((root, fraction) => {
    const top = root.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, top + fraction * (root.getBoundingClientRect().height - window.innerHeight))
  }, fraction)
  const shot = async (name: string) => test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' })

  // Wide: five screens tall, the frame held at the top while the stack tilts back and its layers come apart.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/scene')
  await expect(part('root')).toHaveCSS('height', '4500px')
  await expect(part('track')).toHaveAttribute('aria-hidden', 'true')
  await expectAccessible(page)
  await scrollTo(0)
  await expect.poll(tilt).toBeLessThan(1)
  await scrollTo(0.5)
  await expect.poll(tilt).toBeGreaterThan(20)
  expect(await tilt()).toBeLessThan(30)
  expect(Math.abs(await part('frame').evaluate(element => element.getBoundingClientRect().top))).toBeLessThan(1)
  await shot('scene at 1440, half way')
  await scrollTo(1)
  await expect.poll(tilt).toBeGreaterThan(49)
  expect(Math.abs(await part('frame').evaluate(element => element.getBoundingClientRect().top))).toBeLessThan(1)
  expect(await part('layer-1').evaluate(element => getComputedStyle(element).translate)).toMatch(/160px$/)
  await shot('scene at 1440, at its end')

  // A phone: nothing pinned or turned, the marker gone, the layers one below the other.
  await page.setViewportSize({ width: 375, height: 740 })
  await page.reload()
  await expect(part('frame')).toHaveCSS('position', 'static')
  await expect(part('track')).toHaveCSS('display', 'none')
  await scrollTo(0.5)
  expect(await tilt()).toBe(0)
  const [first, second] = await Promise.all(['layer-1', 'layer-2'].map(node => part(node).evaluate(element => element.getBoundingClientRect())))
  expect(second!.top).toBeGreaterThanOrEqual(first!.bottom)
  await shot('scene at 375')

  // Reduced motion: the end state as soon as the scene shows, the frame still pinned.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await scrollTo(0)
  await expect.poll(tilt).toBeGreaterThan(49)
  await scrollTo(0.5)
  expect(await tilt()).toBeGreaterThan(49)
  await shot('scene at 1440, reduced motion')
})

test('gives the site its redirects, its theme and its styles', async ({ page }) => {
  const rules = await (await page.request.get('/redirects.caddy')).text()
  expect(rules).toContain('/team')
  await page.goto('/')
  // The theme's colours: its dark ones first (it starts at night), its light ones once a visitor picks day.
  const primary = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())
  expect(await primary()).toBe(rgbOf(DEFAULT_DARK_COLORS.primary))
  await page.evaluate(() => document.documentElement.setAttribute('data-shade-mode', 'light'))
  expect(await primary()).toBe(rgbOf(DEFAULT_THEME.colors.primary))
  // The styles the last publish compiled (decision 0015): one file every page links, after the theme, named by its content.
  const link = page.locator('link[rel="stylesheet"][href^="/styles/"]')
  await expect(link).toHaveCount(1)
  await expect(page.locator('style[data-shade-styles]')).toHaveCount(0)
  const sheet = await page.request.get((await link.getAttribute('href'))!)
  expect(sheet.ok()).toBe(true)
  expect(sheet.headers()['content-type']).toContain('text/css')
  const { api } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string }
  // Its read models answer a read token only.
  expect((await page.request.get(`${api}/api/v1/content/website/theme.css`)).status()).toBe(401)
})
