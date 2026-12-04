import { expect, test } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, openEditor, standIn } from './editor-helpers.ts'

/*
 * The site's headers and footers, built in the editor on their own screen.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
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
    // Switching the module on made SHADE's own; a site without any starts from them here.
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
    expect(JSON.stringify(await (await page.request.get(`/api/packages/website/interactions/part-${partId}`)).json())).toContain('header-root')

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
