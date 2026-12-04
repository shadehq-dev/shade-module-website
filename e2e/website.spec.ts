import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { createTeamMember, signIn } from '@shadestack/e2e/helpers'

/*
 * The website module in the admin (decision website:0001), against SHADE's test instance with the module installed as a
 * package: switched on, its pages edited as entries, its theme and web fonts, redirects, builds and the Preview
 * address, each on its own screen under /plugins/website.
 */

const api = '/api/packages/website'

/** The module's settings, as the Modules screen saves them. */
const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/packages/catalog/website/settings', { data: { values } })

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('edits pages as entries of its collection, with the site\'s own paths kept free', async ({ page }) => {
  const slug = `over-ons-${Date.now()}`
  const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: 'Over ons', slug, content: { version: 2, nodes: [] } } } })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  // A path the site uses itself is refused, whichever route saves it.
  const reserved = await page.request.post('/api/collections/website-pages', { data: { data: { title: 'Preview', slug: 'preview', content: { version: 2, nodes: [] } } } })
  expect(reserved.status()).toBe(422)
  expect(JSON.stringify(await reserved.json())).toContain('is used by the site itself')

  await page.goto(`/collections/website-pages/${id}`)
  await expect(page.getByLabel('Title').first()).toHaveValue('Over ons')
  // Published, it is checked for accessibility: the panel beside it says so.
  expect((await page.request.post(`/api/collections/website-pages/${id}/publish`, { data: {} })).ok()).toBe(true)
  const checked = await (await page.request.get(`${api}/pages/${id}/accessibility`)).json() as { checkedAt: string | null }
  expect(checked.checkedAt).not.toBeNull()
})

test('lists the changes of a page node by node in the version history, as its tree check describes them', async ({ page }) => {
  const heading = (words: string) => ({ version: 2, nodes: [{ id: 'title', type: 'element', tag: 'h1', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: words } } }] }] })
  const stamp = Date.now()
  const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Geschiedenis ${stamp}`, slug: `geschiedenis-${stamp}`, content: heading('Welkom') } } })
  const entry = await created.json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string } }
  const saved = await page.request.put(`/api/collections/website-pages/${entry.id}`, { data: { data: { ...entry.data, content: heading('Hallo') }, baseVersionId: entry.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)

  await page.goto(`/collections/website-pages/${entry.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const versions = page.getByTestId('version')
  await expect(versions).toHaveCount(2)
  // The newest version outlines its top nodes; the older one lists what changed since, node by node.
  await versions.first().getByRole('button').first().click()
  await expect(versions.first()).toContainText('<h1>')
  await versions.nth(1).getByRole('button').first().click()
  const changes = versions.nth(1).getByTestId('version-changes')
  await expect(changes).toContainText('Changed')
  await expect(changes).toContainText('“Hallo” · text (nl)')
  await expect(changes).toContainText('Styles and animations are kept with the site')
})

/** The theme is the website-theme singleton: its draft, and the version a save is based on. */
const themeApi = '/api/collections/website-theme'
interface ThemeEntry { data: { tokens: { radius: number, containerWidth: number, webFonts: { family: string, mediaId: string }[] } }, meta: { latestVersionId: string | null, status?: string, hasUnpublishedChanges?: boolean } }
const readTheme = async (request: APIRequestContext) => await (await request.get(`${themeApi}/singleton`)).json() as ThemeEntry

test('saves the theme as a draft, publishes it, and keeps editors to reading it', async ({ page, browser, request }) => {
  await page.goto('/plugins/website/theme')
  await expect(page.getByRole('heading', { name: 'Theme' }).first()).toBeVisible()
  const width = page.getByLabel('Container width')
  await width.fill('1100')
  await width.press('Tab')
  await page.getByTestId('website-theme-save').click()
  await expect(page.getByText('Theme draft saved').first()).toBeVisible()
  expect((await readTheme(page.request)).data.tokens.containerWidth).toBe(1100)

  // Published, the draft is the site's; nothing is left to publish.
  await page.getByTestId('website-theme-publish').click()
  await expect(page.getByText('Theme published').first()).toBeVisible()
  await expect(page.getByTestId('website-theme-publish')).toHaveText('Published')
  expect((await readTheme(page.request)).meta).toMatchObject({ status: 'published', hasUnpublishedChanges: false })

  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByTestId('website-theme-save').click()
  await expect.poll(async () => (await readTheme(page.request)).data.tokens.containerWidth).not.toBe(1100)
  await expect(page.getByTestId('website-theme-publish')).toHaveText('Publish changes')

  // Its history lists the versions saved, the published one among them.
  await page.getByTestId('website-theme-history').click()
  await expect(page.getByTestId('version').first()).toBeVisible()
  await page.keyboard.press('Escape')

  // An editor reads the theme; changing and publishing it are an admin's.
  const email = `theme-editor-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  await createTeamMember(request, { email, name: 'Theme Editor', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const editor = await context.newPage()
  await signIn(editor, email, password)
  const theme = await editor.request.get(`${themeApi}/singleton`)
  expect(theme.ok()).toBe(true)
  const { data, meta } = await theme.json() as ThemeEntry
  expect((await editor.request.put(`${themeApi}/1`, { data: { data, baseVersionId: meta.latestVersionId } })).status()).toBe(403)
  expect((await editor.request.post(`${themeApi}/1/publish`, { data: {} })).status()).toBe(403)
  await context.close()
})

test('says the theme was changed by someone else meanwhile, stores nothing over it, and reads it again (W7)', async ({ page }) => {
  await page.goto('/plugins/website/theme')
  const width = page.getByLabel('Container width')
  await expect(width).toBeVisible()
  // Someone else saves the theme meanwhile, against the version they read.
  const { data: { tokens: theirs }, meta } = await readTheme(page.request)
  const radius = theirs.radius === 10 ? 11 : 10
  expect((await page.request.put(`${themeApi}/1`, { data: { data: { tokens: { ...theirs, radius } }, baseVersionId: meta.latestVersionId } })).ok()).toBe(true)

  // This form changes the width and saves: refused, said so, and theirs is kept.
  const typed = theirs.containerWidth === 1150 ? 1160 : 1150
  await width.fill(String(typed))
  await width.press('Tab')
  await page.getByTestId('website-theme-save').click()
  const conflict = page.getByTestId('website-theme-conflict')
  await expect(conflict).toBeVisible()
  await expect(page.getByTestId('website-theme-save')).toBeDisabled()
  await expect(page.getByTestId('website-theme-publish')).toBeDisabled()
  expect((await readTheme(page.request)).data.tokens).toMatchObject({ radius, containerWidth: theirs.containerWidth })
  await expectAccessible(page)

  // Reading it again shows theirs; a change saved from there goes through.
  await conflict.getByRole('button', { name: 'Reload the theme' }).click()
  await expect(conflict).toBeHidden()
  await expect(width).toHaveValue(String(theirs.containerWidth))
  await width.fill(String(typed))
  await width.press('Tab')
  await page.getByTestId('website-theme-save').click()
  await expect(page.getByText('Theme draft saved').first()).toBeVisible()
  expect((await readTheme(page.request)).data.tokens).toMatchObject({ radius, containerWidth: typed })
})

test('lets an AI client draft the theme over MCP, never publish it, and a person publishes its draft', async ({ page }) => {
  const stamp = Date.now()
  const ai = await createTeamMember(page.request, { email: `theme-bot-${stamp}@shade.test`, name: 'Themebot', role: 'ai' })
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Theme bot ${stamp}`, kind: 'mcp', teamMemberId: ai.id } })).json() as { raw: string }
  const tool = (name: string, args: Record<string, unknown>) => page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  })

  const before = (await readTheme(page.request)).data.tokens.radius
  const radius = before === 17 ? 18 : 17
  const saved = await tool('website_save_theme_draft', { changes: { radius }, note: 'Rounder corners' })
  expect(saved.ok()).toBe(true)
  expect(await saved.text()).not.toContain('"isError":true')
  expect((await readTheme(page.request)).data.tokens.radius).toBe(radius)

  // The AI cannot publish it, and what it saved is a draft until a person does.
  const refused = await page.request.post(`${themeApi}/1/publish`, { headers: { authorization: `Bearer ${raw}` }, data: {} })
  // (An MCP token isn't taken on the REST routes at all; the AI role's publish is refused in the module's own tests.)
  expect([401, 403]).toContain(refused.status())
  expect((await readTheme(page.request)).meta).toMatchObject({ hasUnpublishedChanges: true })

  await page.goto('/plugins/website/theme')
  await expect(page.getByTestId('website-theme-publish')).toHaveText('Publish changes')
  await page.getByTestId('website-theme-publish').click()
  await expect(page.getByText('Theme published').first()).toBeVisible()
  expect((await readTheme(page.request)).meta).toMatchObject({ status: 'published', hasUnpublishedChanges: false })
})

test('adds a self-hosted web font to the theme, which the library then keeps', async ({ page }) => {
  await page.goto('/plugins/website/theme')
  const fonts = page.getByTestId('web-fonts')
  // A Google font is imported by its name: letters, digits and spaces only (the import itself would call Google).
  const google = page.getByTestId('google-fonts')
  await google.getByLabel('Import from Google Fonts').fill('Open Sans;')
  await expect(google.getByRole('button', { name: 'Import' })).toBeDisabled()
  await google.getByLabel('Import from Google Fonts').fill('Open Sans')
  await expect(google.getByRole('button', { name: 'Import' })).toBeEnabled()
  await google.getByLabel('Import from Google Fonts').fill('')
  await fonts.getByRole('button', { name: 'Add a web font' }).click()
  const library = page.getByRole('dialog', { name: 'Choose file' })
  await library.locator('input[type="file"]').setInputFiles(fileURLToPath(new URL('fixtures/test-font.woff2', import.meta.url)))
  await library.getByRole('button', { name: 'test-font.woff2' }).first().click()
  await library.getByRole('button', { name: 'Use file' }).click()

  await expect(fonts.getByLabel('Family')).toHaveValue('test-font')
  await fonts.getByLabel('Family').fill('Voorbeeld Sans')
  await page.getByLabel('Body', { exact: true }).fill('"Voorbeeld Sans", system-ui, sans-serif')
  await page.getByTestId('website-theme-save').click()
  await expect(page.getByText('Theme draft saved').first()).toBeVisible()
  const { webFonts } = (await readTheme(page.request)).data.tokens
  expect(webFonts).toEqual([expect.objectContaining({ family: 'Voorbeeld Sans', weight: 'variable', style: 'normal' })])
  const mediaId = webFonts[0]!.mediaId

  // In use by the theme's draft (the module tells the library, decision website:0001): it will not delete it. Removed, it can go.
  expect((await page.request.delete(`/api/media/${mediaId}`)).status()).toBe(409)
  await fonts.getByRole('button', { name: 'Remove Voorbeeld Sans' }).click()
  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByTestId('website-theme-save').click()
  await expect.poll(async () => (await readTheme(page.request)).data.tokens.webFonts).toEqual([])
  expect((await page.request.delete(`/api/media/${mediaId}`)).ok()).toBe(true)
})

test('adds and removes a redirect', async ({ page }) => {
  const from = `/oud-${Date.now()}`
  await page.goto('/plugins/website/redirects')
  await page.getByRole('button', { name: 'New redirect' }).click()
  const modal = page.getByRole('dialog', { name: 'New redirect' })
  await modal.getByLabel('From').fill(`${from}/`)
  await modal.getByLabel('To').fill('/nieuw')
  await modal.getByRole('button', { name: 'Save' }).click()

  // Stored without the trailing slash.
  const row = page.getByRole('row', { name: new RegExp(from) })
  await expect(row).toContainText('/nieuw')
  await expect(row).toContainText('Moved for good (301)')

  await row.getByRole('button', { name: `Remove the redirect of ${from}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(row).toHaveCount(0)
})

test('lists a redirect to a page that is not published, marked offline', async ({ page }) => {
  const from = `/weg-${Date.now()}`
  const created = await page.request.post(`${api}/redirects`, { data: { from, to: `/niet-gepubliceerd-${Date.now()}` } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }
  try {
    await page.goto('/plugins/website/redirects')
    // The offline badge's tooltip once took the whole screen down with it.
    await expect(page.getByRole('row', { name: new RegExp(from) })).toContainText('No page here')
  } finally {
    await page.request.delete(`${api}/redirects/${id}`)
  }
})

/** A stand-in build hook that answers with `status` and counts its calls. */
async function startWebhook(): Promise<{ server: Server, url: string, calls: () => number, answer: (status: number) => void }> {
  let calls = 0
  let status = 200
  const server = createServer((_request, response) => {
    calls++
    response.writeHead(status).end()
  })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  return { server, url: `http://localhost:${(server.address() as AddressInfo).port}/rebuild`, calls: () => calls, answer: (next) => {
    status = next
  } }
}

test('rebuilds the site on request through its build hook, a secret setting, and keeps the log', async ({ page }) => {
  const webhook = await startWebhook()
  try {
    await page.goto('/plugins/website/builds')
    // Without a build hook, Rebuild now is refused.
    await page.getByRole('button', { name: 'Rebuild now' }).click()
    await expect(page.getByText('Could not start a rebuild').first()).toBeVisible()

    expect((await settings(page.request, { previewUrl: 'http://localhost:4321', buildHookUrl: webhook.url })).ok()).toBe(true)
    // The webhook is a secret: shown masked, never sent back.
    expect(JSON.stringify(await (await page.request.get('/api/packages/catalog')).json())).not.toContain(webhook.url)
    await page.getByRole('button', { name: 'Rebuild now' }).click()
    await expect(page.getByText('Rebuild requested').first()).toBeVisible()
    const log = page.getByTestId('build-log')
    await expect(log).toContainText('manual rebuild')
    expect(webhook.calls()).toBe(1)

    webhook.answer(500)
    await page.getByRole('button', { name: 'Rebuild now' }).click()
    await expect(log).toContainText('The webhook answered 500')
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321', buildHookUrl: null })
    webhook.server.close()
  }
})

test('previews a page only with a Preview address, and frames only that address in the admin', async ({ page }) => {
  const created = await page.request.post('/api/collections/website-pages', { data: { data: { title: `Preview ${Date.now()}`, slug: `preview-${Date.now()}`, content: { version: 2, nodes: [] } } } })
  const { id } = await created.json() as { id: string }
  expect((await settings(page.request, { previewUrl: null })).ok()).toBe(true)
  expect((await page.request.post(`${api}/pages/${id}/preview`, { data: {} })).status()).toBe(409)

  expect((await settings(page.request, { previewUrl: 'http://localhost:4321' })).ok()).toBe(true)
  const link = await (await page.request.post(`${api}/pages/${id}/preview`, { data: {} })).json() as { url: string }
  expect(link.url).toMatch(/^http:\/\/localhost:4321\/preview\?token=/)
  // The admin may frame the Preview address (frame-src), and nothing else.
  // The API re-reads the framed origins at most every 10 seconds.
  await expect.poll(async () => (await page.request.get('/')).headers()['content-security-policy'], { timeout: 15_000, intervals: [500] })
    .toContain("frame-src 'self' http://localhost:4321;")
})

test('takes build reports from the site\'s build token only', async ({ page }) => {
  // A start long ago settles no builds, so the other tests' builds are untouched.
  const report = { ok: true, startedAt: '2000-01-01T00:00:00.000Z' }
  const build = await (await page.request.post('/api/tokens', { data: { name: `Site runner ${Date.now()}`, kind: 'build' } })).json() as { raw: string }
  const reported = await page.request.post(`${api}/builds/report`, { headers: { authorization: `Bearer ${build.raw}` }, data: report })
  expect(reported.status()).toBe(200)
  expect(await reported.json()).toEqual({ builds: 0 })
  const read = await (await page.request.post('/api/tokens', { data: { name: `Reader ${Date.now()}`, kind: 'read' } })).json() as { raw: string }
  expect((await page.request.post(`${api}/builds/report`, { headers: { authorization: `Bearer ${read.raw}` }, data: report })).status()).toBe(403)
})
