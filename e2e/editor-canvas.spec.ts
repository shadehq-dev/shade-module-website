import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, STAND_IN, openEditor, standIn } from './editor-helpers.ts'

/*
 * The website editor's canvas in the admin (editor plan C1, decision website:0002): opened from a page's form, the page on the
 * site's edit route in an iframe at each breakpoint's width, the part clicked there shown in the bar below with the
 * parts it stands in; and its versions (C8). A stand-in for the site's edit route plays the canvas here (the site's own
 * tests run the real one): see `editor-helpers.ts`.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('opens a page on the canvas from its form, at each breakpoint, and shows where the part clicked stands', async ({ page }) => {
  const server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(STAND_IN))
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  const site = `http://localhost:${(server.address() as AddressInfo).port}`
  try {
    const stamp = Date.now()
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'gap', type: 'element', tag: 'hr' }] }] }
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

    // The stand-in clicked the section's line: the bar shows it, in the section.
    const path = page.getByTestId('website-editor-path')
    await expect(path.getByRole('button', { name: '<hr>' })).toHaveAttribute('aria-current', 'location')
    await expect(path.getByRole('button', { name: 'Section' })).toBeVisible()

    // Folded away, the selected line keeps its name in the bar and the settings (never its id), and selecting it
    // from elsewhere (here the bar) unfolds the rows it is in.
    const structure = page.getByTestId('website-structure')
    await structure.locator('[data-id="sec"]').getByRole('button', { name: 'Hide what is inside' }).click()
    await expect(structure.locator('[data-id="gap"]')).toHaveCount(0)
    await expect(path.getByRole('button', { name: '<hr>' })).toHaveAttribute('aria-current', 'location')
    await path.getByRole('button', { name: '<hr>' }).click()
    await expect(structure.locator('[data-id="gap"]')).toHaveAttribute('aria-selected', 'true')

    // The site's breakpoints (a new site's, mobile-first: tablet from 768, desktop from 992) set the canvas's width.
    // Wide enough for the widest breakpoint beside the structure and settings panels.
    await page.setViewportSize({ width: 1920, height: 1000 })
    await page.getByRole('button', { name: 'Tablet · 768px' }).click()
    await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBe(768)
    await page.getByRole('button', { name: 'Desktop · 992px' }).click()
    await expect.poll(async () => Math.round((await canvas.boundingBox())!.width)).toBe(992)

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('compares, shows and restores versions in History, and publishes from the editor with its accessibility check (C8)', async ({ page }) => {
  // Two pages, a version restored and two publishes with their accessibility checks.
  test.setTimeout(60_000)
  const { site, server } = await standIn()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const stamp = Date.now()
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [{ id: 'title', type: 'element', tag: 'h1', children: [text('title-text', 'Welkom')] }] }] }
    const { id, row, sent } = await openEditor(page, site, `History ${stamp}`, content)
    // The stand-in canvas selects the section's first element once it has the tree: after that, clicks are the test's.
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Heading 1' })).toHaveAttribute('aria-current', 'location')
    const stored = async () => (await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: { children: { value: { value: { nl: string } } }[] }[] }[] } }, meta: { status: string } })

    // A second version: the heading's words changed.
    await row('title-text').click()
    const words = page.getByTestId('website-element-settings').getByRole('textbox')
    await words.fill('Welkom thuis')
    await words.press('Tab')
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()

    // History: the first version, what changed since, outlined on the canvas.
    await page.getByTestId('website-editor-history').click()
    const history = page.getByTestId('website-history')
    await expect(history.getByRole('button', { name: /Saved|Created/ })).toHaveCount(2)
    await history.getByRole('button', { name: /Created/ }).click()
    const changes = page.getByTestId('website-history-changes')
    await expect(changes).toContainText('Changed')
    await expect(changes).toContainText('Welkom thuis')
    await expect.poll(async () => (await sent()).filter(message => message.type === 'marks').at(-1)).toMatchObject({ ids: ['title-text'] })

    // Shown on the canvas instead of the draft, nothing editable meanwhile; then the draft again.
    await page.getByTestId('website-history-show').click()
    await expect(page.getByTestId('website-editor-showing')).toBeVisible()
    await expect.poll(async () => JSON.stringify((await sent()).filter(message => message.type === 'tree').at(-1))).toContain('"Welkom"')
    await expect(page.getByTestId('website-editor-save')).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to the draft' }).first().click()
    await expect(page.getByTestId('website-editor-showing')).toHaveCount(0)

    // Restored: the first version is the draft again.
    await page.getByTestId('website-history-restore').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click()
    await expect(page.getByText('Version restored as the draft').first()).toBeVisible()
    expect((await stored()).data.content.nodes[0]!.children[0]!.children[0]!.value.value.nl).toBe('Welkom')

    // Published from the editor.
    await page.getByTestId('website-editor-publish').click()
    await expect(page.getByText('Page published').first()).toBeVisible()
    expect((await stored()).meta.status).toBe('published')
    // Live and up to date: the button says so, with nothing to publish (UI review 5d).
    await expect(page.getByTestId('website-editor-publish')).toHaveText('Published')
    await expect(page.getByTestId('website-editor-publish')).toBeDisabled()
    // Its form's panel says when it was checked.
    await page.goto(`/collections/website-pages/${id}`)
    await expect(page.getByTestId('website-accessibility')).toContainText('Checked')
    // When that can't be read, the panel says so with a retry, not that the page was never checked.
    await page.route('**/api/packages/website/pages/*/accessibility', route => route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Down' } } }))
    await page.reload()
    await expect(page.getByTestId('website-accessibility').getByRole('alert')).toBeVisible()
    await expect(page.getByTestId('website-accessibility')).not.toContainText('Checked when the page is published')
    await page.unroute('**/api/packages/website/pages/*/accessibility')

    // A page with an image without alt text: the publish is refused, Accessibility opens with what it said and the
    // check's errors, and one selects its image.
    const broken = { version: 2, nodes: [{ id: 'title2', type: 'element', tag: 'h1', children: [text('title2-text', 'Foto')] }, { id: 'pic', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/favicon.svg' } } }] }
    const other = await openEditor(page, site, `Photo ${stamp}`, broken)
    await page.getByTestId('website-editor-publish').click()
    const a11y = page.getByTestId('website-draft-accessibility')
    await expect(a11y).toContainText('The page wasn\'t published')
    // Beside it, what search engines would be shown that looks like a mistake: this page has no description.
    await expect(a11y.getByTestId('website-seo-seo-description')).toContainText('No meta description')
    await a11y.getByTestId('website-a11y-errors-0').click()
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Image' })).toHaveAttribute('aria-current', 'location')
    expect(((await (await page.request.get(`/api/collections/website-pages/${other.id}`)).json()) as { meta: { status: string } }).meta.status).toBe('draft')

    // A page whose h3 skips a level: it publishes all the same (decision 0015), Accessibility opens with the warning,
    // and the warning selects its heading.
    const skipping = { version: 2, nodes: [{ id: 'title3', type: 'element', tag: 'h1', children: [text('title3-text', 'Over ons')] }, { id: 'sub', type: 'element', tag: 'h3', children: [text('sub-text', 'Team')] }] }
    const third = await openEditor(page, site, `Headings ${stamp}`, skipping)
    await page.getByTestId('website-editor-publish').click()
    await expect(page.getByText('Page published').first()).toBeVisible()
    await expect(a11y.getByTestId('website-a11y-published')).toBeVisible()
    await a11y.getByRole('button', { name: /skips a level/ }).click()
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Heading 3' })).toHaveAttribute('aria-current', 'location')
    expect(((await (await page.request.get(`/api/collections/website-pages/${third.id}`)).json()) as { meta: { status: string } }).meta.status).toBe('published')

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
