import { expect, test } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'

/*
 * The Site styles screen (editor plan C3, decision 0015): the site's starting point, breakpoints, container queries and
 * variables. What is still used is not removed (the screen says where it is used); the theme's variables are shown
 * and changed on the Theme screen; a variable is renamed with every reference to it.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('manages the site\'s breakpoints and variables, refusing to remove what is still used', async ({ page }) => {
  // The site's styles are shared by every test: put back as they were.
  const before = await (await page.request.get('/api/packages/website/styles')).json() as Record<string, unknown> & { classes: unknown[] }
  try {
    // A class styled at the tablet: the tablet breakpoint is used, and the starting point can't switch.
    const card = { id: 'e2e-card', name: 'E2E card', rules: [{ breakpoint: 'tablet', declarations: { color: { kind: 'var', name: 'color-primary' } } }] }
    expect((await page.request.put('/api/packages/website/styles', { data: { ...before, classes: [...before.classes, card] } })).ok()).toBe(true)

    await page.goto('/modules/website/styles')
    await expect(page.getByRole('heading', { name: 'Site styles' }).first()).toBeVisible()
    await expect(page.getByTestId('website-styles-base-locked')).toBeVisible()

    // Removing the tablet breakpoint is refused: the screen says where it is used.
    await page.getByTestId('website-breakpoint-tablet').getByRole('button', { name: /Remove/ }).click()
    await expect(page.getByTestId('website-styles-uses')).toContainText('the class E2E card')
    await expect(page.getByTestId('website-breakpoint-tablet')).toBeVisible()

    // A new breakpoint.
    await page.getByTestId('website-breakpoint-new-name').fill('Wide')
    await page.locator('input[data-testid="website-breakpoint-new-width"], [data-testid="website-breakpoint-new-width"] input').fill('1440')
    await page.getByRole('button', { name: 'Add breakpoint' }).click()
    await expect(page.getByTestId('website-breakpoint-wide')).toBeVisible()

    // The theme's variables: shown, changed on the Theme screen.
    await expect(page.getByTestId('website-collection-theme').getByRole('link', { name: 'Change them on the Theme screen' })).toHaveAttribute('href', '/modules/website/theme')

    // A collection with a dark mode, and a colour variable in it, renamed.
    await page.getByTestId('website-collection-new-name').fill('Brand')
    await page.getByRole('switch', { name: 'Dark mode' }).last().click()
    await page.getByRole('button', { name: 'Add collection' }).click()
    const brand = page.getByTestId('website-collection-brand')
    await expect(brand).toBeVisible()
    await page.getByTestId('website-variable-new-brand').fill('Accent')
    await brand.getByRole('button', { name: 'Add variable' }).click()
    const accent = page.getByTestId('website-variable-accent')
    await expect(accent.getByRole('textbox', { name: '--accent: Dark' })).toBeVisible()
    const light = accent.getByRole('textbox', { name: '--accent: Light' })
    await light.fill('#0b6e4f')
    await light.press('Tab')
    const name = accent.getByRole('textbox', { name: 'Name in CSS' })
    await name.fill('brand-accent')
    await name.press('Enter')
    await expect(page.getByTestId('website-variable-brand-accent')).toBeVisible()

    await expectAccessible(page)

    await page.getByTestId('website-styles-save').click()
    await expect(page.getByText('Site styles saved').first()).toBeVisible()
    const stored = await (await page.request.get('/api/packages/website/styles')).json() as { breakpoints: { id: string, width: number }[], variables: { id: string, modes: string[], variables: { name: string, values: Record<string, unknown> }[] }[] }
    expect(stored.breakpoints).toContainEqual({ id: 'wide', label: 'Wide', width: 1440 })
    expect(stored.variables.find(collection => collection.id === 'brand')).toMatchObject({ modes: ['light', 'dark'], variables: [{ name: 'brand-accent', values: { light: { kind: 'color', hex: '#0b6e4f' } } }] })
  } finally {
    await page.request.put('/api/packages/website/styles', { data: { ...before, revision: ((await (await page.request.get('/api/packages/website/styles')).json()) as { revision: string | null }).revision } })
  }
})
