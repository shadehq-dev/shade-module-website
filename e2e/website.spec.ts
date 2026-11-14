import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { createTeamMember, signIn } from '@shadestack/e2e/helpers'

/*
 * The website plugin in the admin (decision 0013), against SHADE's test instance with the plugin installed as a
 * package: switched on, its pages edited as entries, its theme and web fonts, redirects, builds and the Preview
 * address, each on its own screen under /plugins/website.
 */

const api = '/api/plugins/website'

/** The plugin's settings, as the Plugins screen saves them. */
const settings = (request: APIRequestContext, values: Record<string, unknown>) => request.put('/api/plugins/catalog/website/settings', { data: { values } })

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/plugins/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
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

test('publishes a release of two pages when the first one dropped a styled node', async ({ page }) => {
  // Each page's accessibility check runs before the release's transaction; in it, the first page's publish removes
  // its orphan local style, which must not count as a change of what the second page's check checked.
  const box = (id: string) => ({ id, type: 'element', tag: 'div' })
  const stamp = Date.now()
  const create = async (title: string, nodes: unknown[]) => {
    const created = await page.request.post('/api/collections/website-pages', { data: { data: { title, slug: `${title.toLowerCase()}-${stamp}`, content: { version: 2, nodes } } } })
    expect(created.status()).toBe(201)
    return await created.json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string } }
  }
  const a = await create('Eerste', [box('x'), box('n')])
  expect((await page.request.post(`/api/collections/website-pages/${a.id}/publish`, { data: {} })).ok()).toBe(true)
  const red = { rules: [{ declarations: { color: { kind: 'color', hex: '#b91c1c' } } }] }
  const sheet = await (await page.request.get(`${api}/styles`)).json() as { local?: Record<string, unknown> }
  expect((await page.request.put(`${api}/styles`, { data: { ...sheet, local: { ...sheet.local, [a.id]: { x: red, n: red } } } })).ok()).toBe(true)
  const current = await (await page.request.get(`/api/collections/website-pages/${a.id}`)).json() as typeof a
  expect((await page.request.put(`/api/collections/website-pages/${a.id}`, { data: { data: { ...current.data, content: { version: 2, nodes: [box('x')] } }, baseVersionId: current.meta.latestVersionId } })).ok()).toBe(true)
  const b = await create('Tweede', [box('y')])

  const release = await (await page.request.post('/api/releases', { data: { name: `Twee pagina's ${stamp}` } })).json() as { id: string }
  for (const id of [a.id, b.id]) expect((await page.request.post(`/api/releases/${release.id}/items`, { data: { collection: 'website-pages', id } })).status()).toBe(201)
  const published = await page.request.post(`/api/releases/${release.id}/publish`, { data: {} })
  expect(published.status(), await published.text()).toBe(200)
  for (const id of [a.id, b.id]) expect((await (await page.request.get(`/api/collections/website-pages/${id}`)).json()).meta.status).toBe('published')
  // The dropped node's style went with the publish; the kept one's stayed.
  expect(Object.keys((await (await page.request.get(`${api}/styles`)).json() as { local: Record<string, object> }).local[a.id]!)).toEqual(['x'])
})

test('edits, resets and saves the theme, and keeps editors to reading it', async ({ page, browser, request }) => {
  await page.goto('/plugins/website/theme')
  await expect(page.getByRole('heading', { name: 'Theme' }).first()).toBeVisible()
  const width = page.getByLabel('Container width')
  await width.fill('1100')
  await width.press('Tab')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Theme saved').first()).toBeVisible()
  expect((await (await page.request.get(`${api}/theme`)).json()).containerWidth).toBe(1100)

  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get(`${api}/theme`)).json()).containerWidth).not.toBe(1100)

  // An editor reads the theme; changing it is an admin's.
  const email = `theme-editor-${Date.now()}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  await createTeamMember(request, { email, name: 'Theme Editor', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const editor = await context.newPage()
  await signIn(editor, email, password)
  const theme = await editor.request.get(`${api}/theme`)
  expect(theme.ok()).toBe(true)
  expect((await editor.request.put(`${api}/theme`, { data: await theme.json() })).status()).toBe(403)
  await context.close()
})

test('says the theme was changed by someone else meanwhile, stores nothing over it, and reads it again (W7)', async ({ page }) => {
  await page.goto('/plugins/website/theme')
  const width = page.getByLabel('Container width')
  await expect(width).toBeVisible()
  // Someone else saves the theme meanwhile, against the revision they read.
  const theirs = await (await page.request.get(`${api}/theme`)).json() as { radius: number, containerWidth: number }
  const radius = theirs.radius === 10 ? 11 : 10
  expect((await page.request.put(`${api}/theme`, { data: { ...theirs, radius } })).ok()).toBe(true)

  // This form changes the width and saves: refused, said so, and theirs is kept.
  const typed = theirs.containerWidth === 1150 ? 1160 : 1150
  await width.fill(String(typed))
  await width.press('Tab')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const conflict = page.getByTestId('website-theme-conflict')
  await expect(conflict).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  const stored = await (await page.request.get(`${api}/theme`)).json() as { radius: number, containerWidth: number }
  expect(stored).toMatchObject({ radius, containerWidth: theirs.containerWidth })
  await expectAccessible(page)

  // Reading it again shows theirs; a change saved from there goes through.
  await conflict.getByRole('button', { name: 'Reload the theme' }).click()
  await expect(conflict).toBeHidden()
  await expect(width).toHaveValue(String(theirs.containerWidth))
  await width.fill(String(typed))
  await width.press('Tab')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Theme saved').first()).toBeVisible()
  expect(await (await page.request.get(`${api}/theme`)).json()).toMatchObject({ radius, containerWidth: typed })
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
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Theme saved').first()).toBeVisible()
  const theme = await (await page.request.get(`${api}/theme`)).json() as { webFonts: { family: string, mediaId: string }[] }
  expect(theme.webFonts).toEqual([expect.objectContaining({ family: 'Voorbeeld Sans', weight: 'variable', style: 'normal' })])
  const mediaId = theme.webFonts[0]!.mediaId

  // In use by the theme (the plugin tells the library, decision 0013): it will not delete it. Removed, it can go.
  expect((await page.request.delete(`/api/media/${mediaId}`)).status()).toBe(409)
  await fonts.getByRole('button', { name: 'Remove Voorbeeld Sans' }).click()
  await page.getByRole('button', { name: 'Reset to defaults' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => ((await (await page.request.get(`${api}/theme`)).json()) as { webFonts: unknown[] }).webFonts).toEqual([])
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
    expect(JSON.stringify(await (await page.request.get('/api/plugins/catalog')).json())).not.toContain(webhook.url)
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
