import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'

/*
 * SHADE's built site on this plugin's content (e2e/site-seed.ts): its pages at their paths in both languages, posts
 * at their template's address, the navigation and footer around them, its redirects in the site's rules, and the
 * theme with its web font and the client's CSS. SHADE's site repository has the full tests of the site itself.
 */

test('builds the pages, posts, navigation and footer it keeps', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  await expect(page.locator('header.site-header')).toContainText('Over ons')
  await expect(page.locator('footer.site-footer')).toContainText('Voorbeeld')
  await page.goto('/en')
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Example' })).toBeVisible()
  await page.goto('/nieuws/nieuw-fietsenrek')
  await expect(page.getByRole('heading', { level: 1, name: 'Nieuw fietsenrek' })).toBeVisible()
  await page.goto('/en/news/new-bike-rack')
  await expect(page.getByRole('heading', { level: 1, name: 'New bike rack' })).toBeVisible()
  // The template is not a page of its own.
  expect((await page.request.get('/sjabloon-bericht')).status()).toBe(404)
})

test('gives the site its redirects and its theme', async ({ page }) => {
  const rules = await (await page.request.get('/redirects.caddy')).text()
  expect(rules).toContain('/team')
  await page.goto('/')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--client-check').trim())).toBe('yes')
  const { api } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string }
  // Its read models answer a read token only.
  expect((await page.request.get(`${api}/api/v1/content/website/theme.css`)).status()).toBe(401)
})
