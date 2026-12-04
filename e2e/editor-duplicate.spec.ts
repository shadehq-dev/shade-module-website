import { expect, test } from '@playwright/test'
import { openEditor, standIn } from './editor-helpers.ts'

/*
 * Copying a page from the editor's page menu (WS1): the copy is a new draft, opened in the editor.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('duplicates a page from the editor\'s menu into a new draft, and opens the copy', async ({ page }) => {
  test.setTimeout(90_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    const { id } = await openEditor(page, site, `Vergelijk ${stamp}`, { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] })
    await page.getByTestId('website-editor-more').click()
    await page.getByRole('menuitem', { name: 'Duplicate page' }).click()
    // The title starts as the page's with " (copy)"; the slug empty, so the rule gives the copy its address.
    await expect(page.getByTestId('website-duplicate-title')).toHaveValue(`Vergelijk ${stamp} (copy)`)
    await page.getByTestId('website-duplicate-submit').click()
    await expect(page).not.toHaveURL(new RegExp(id))
    await expect(page).toHaveURL(/\/plugins\/website\/pages\/[0-9a-f-]{36}\/edit$/)
    const copyId = page.url().match(/pages\/([0-9a-f-]{36})\/edit/)![1]!
    expect(copyId).not.toBe(id)
    const copy = await (await page.request.get(`/api/collections/website-pages/${copyId}`)).json() as { data: { title: string, slug: string, content: { nodes: { id: string }[] } }, meta: { status: string } }
    expect(copy.data).toMatchObject({ title: `Vergelijk ${stamp} (copy)`, slug: `vergelijk-${stamp}-copy` })
    expect(copy.data.content.nodes.map(node => node.id)).toEqual(['sec'])
    expect(copy.meta.status).toBe('draft')
    // The original is untouched.
    expect((await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { slug: string } }).data.slug).toBe(`vergelijk-${stamp}`)
  } finally {
    await new Promise(done => server.close(done))
  }
})
