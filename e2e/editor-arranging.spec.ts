import { expect, test, type Page } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, linesTree, openEditor, standIn } from './editor-helpers.ts'

/*
 * Building a page from elements in the editor (editor plan C2, C3): add, move by keyboard and by dragging, copy and
 * paste, remove, undo, redo and save, against the stand-in canvas of `editor-helpers.ts`.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('arranges a page\'s elements: add, move by keyboard and by dragging, copy and paste, remove, undo, redo, save', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { site, server } = await standIn()
  try {
    const { id, order, row, sent } = await openEditor(page, site, `Lines ${Date.now()}`, linesTree())
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    // Alt+Up moves the selected element up; the canvas gets the move as a patch on the revision it has.
    await row('s2').click()
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
    await expect.poll(async () => (await sent()).filter(message => message.type === 'patch')).toEqual([expect.objectContaining({ base: 0, revision: 1, operations: [{ op: 'move', id: 's2', position: { parentId: null, list: 'children', index: 1 } }] })])

    // Delete removes it; undo brings it back; redo removes it again; undo once more.
    await page.keyboard.press('Delete')
    await expect.poll(order).toEqual(['sec', 'gap', 's1'])
    await page.keyboard.press('Control+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's1'])
    await page.keyboard.press('Control+z')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])

    // Copy the section and paste it: it goes where an added element would, inside the selected section at its end,
    // with its line, under new ids.
    await row('sec').click()
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await order()).length).toBe(6)
    const ids = await order()
    const [pasted, pastedLine] = [ids[2]!, ids[3]!]
    expect(ids).toEqual(['sec', 'gap', pasted, pastedLine, 's2', 's1'])
    expect([pasted, pastedLine].filter(rowId => ['sec', 'gap'].includes(rowId))).toEqual([])
    await expect(row(pasted)).toHaveAttribute('aria-selected', 'true')
    await expect(row(pasted)).toHaveAttribute('aria-level', '2')

    // Dragged onto the middle of the section, s1 goes inside it, at the end; a line can't take another.
    await row('s1').dragTo(row('sec'))
    await expect.poll(order).toEqual(['sec', 'gap', pasted, pastedLine, 's1', 's2'])
    await expect(row('s1')).toHaveAttribute('aria-level', '2')

    // The picker adds a paragraph inside the selected section, at its end, its text in the site's language.
    await row('sec').click()
    await page.getByRole('button', { name: 'Add element' }).click()
    await page.getByRole('dialog').getByPlaceholder(/search/i).fill('Paragraph')
    await page.keyboard.press('Enter')
    // A new row: the paragraph (its text row under it; the section's own row no longer repeats the words).
    await expect(page.getByTestId('website-structure').getByRole('treeitem').filter({ hasText: 'Paragraph' })).toHaveCount(1)
    await expect.poll(async () => (await order()).length).toBe(8)

    // Saved, the page's draft holds the tree as arranged; the canvas gets what the server stored.
    const before = await order()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    type Stored = { id: string, children?: Stored[] }
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: Stored[] } } }
    const flat = (nodes: Stored[]): string[] => nodes.flatMap(node => [node.id, ...flat(node.children ?? [])])
    expect(flat(stored.data.content.nodes)).toEqual(before)
    await expect(page.getByTestId('website-editor-save')).toBeDisabled()

    // Someone saves the page meanwhile: this editor's next save is refused and says so, losing nothing of theirs.
    const current = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: Record<string, unknown>, meta: { latestVersionId: string } }
    expect((await page.request.put(`/api/collections/website-pages/${id}`, { data: { data: { ...current.data, title: 'Theirs' }, baseVersionId: current.meta.latestVersionId } })).ok()).toBe(true)
    await row('s2').click()
    await page.keyboard.press('Delete')
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('website-editor-conflict')).toBeVisible()
    expect((await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { title: string } }).data.title).toBe('Theirs')

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('takes a node\'s animations along when it is duplicated or pasted, under new ids, and saves them', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { site, server } = await standIn()
  try {
    const { id, order, row } = await openEditor(page, site, `Motion copy ${Date.now()}`, linesTree())
    const fade = { id: 'fade', trigger: { on: 'load' }, targets: ['s1'], animation: { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 300, unit: 'ms' } } } }
    expect((await page.request.put(`/api/packages/website/interactions/${id}`, { data: { interactions: [fade] } })).ok()).toBe(true)
    await page.reload()
    // The stand-in clicks once it loads: wait for that click before selecting, as opening the editor does.
    await expect.poll(async () => page.frames().find(frame => frame.url().startsWith(site))?.evaluate(() => (window as unknown as { clicked?: string | null }).clicked)).not.toBeUndefined()
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    await row('s1').click()
    await page.keyboard.press('Control+d')
    await expect.poll(async () => (await order()).length).toBe(5)
    const copy = (await order())[3]!
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/packages/website/interactions/${id}`)).json() as { id: string, targets: string[] }[]
    expect(stored.map(item => [item.id, item.targets])).toEqual([['fade', ['s1']], ['fade-copy', [copy]]])

    // Copied and pasted, it takes them along too: the clipboard carries them.
    await row('s1').click()
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await order()).length).toBe(6)
    const pasted = (await order())[3]!
    await page.getByTestId('website-editor-save').click()
    await expect.poll(async () => ((await (await page.request.get(`/api/packages/website/interactions/${id}`)).json()) as { id: string, targets: string[] }[]).map(item => [item.id, item.targets]))
      .toEqual([['fade', ['s1']], ['fade-copy', [copy]], ['fade-copy-2', [pasted]]])
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('acts on elements from the element menu (a row\'s ⋮ and a right-click), and folds and unfolds everything', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const { order, row } = await openEditor(page, site, `Menu ${Date.now()}`, linesTree())
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    // The row's ⋮ selects it and opens the menu, each item with its keys.
    await row('s2').hover()
    await row('s2').getByRole('button', { name: /^Actions for / }).click()
    await expect(row('s2')).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('menuitem', { name: /Move up/ }).click()
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])

    // A right-click on another row selects that one, and the menu acts on it.
    await row('s1').click({ button: 'right' })
    await expect(row('s1')).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('menuitem', { name: /Duplicate/ }).click()
    await expect.poll(async () => (await order()).length).toBe(5)

    // A right-click on the canvas (its message, as the frontend's canvas sends it) selects that element and opens the
    // same menu at that point; Escape closes it.
    const canvas = page.frames().find(frame => frame.url().startsWith(site))!
    await canvas.evaluate(() => (window as unknown as { send: (message: unknown) => void }).send({ type: 'contextmenu', id: 'gap', x: 40, y: 30 }))
    await expect(row('gap')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('menuitem', { name: /Duplicate/ })).toBeVisible()
    const frame = (await page.getByTestId('website-canvas').boundingBox())!
    const menu = (await page.getByRole('menu').boundingBox())!
    expect(Math.abs(menu.x - (frame.x + 40))).toBeLessThan(24)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)

    // Fold everything: only the top level shows; then show everything again.
    await page.getByTestId('website-structure-fold-all').click()
    await expect(row('gap')).toHaveCount(0)
    await page.getByTestId('website-structure-unfold-all').click()
    await expect(row('gap')).toBeVisible()
    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('moves through the structure by keyboard, and its shortcuts leave buttons alone and save from fields', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const { order, row } = await openEditor(page, site, `Keys ${Date.now()}`, linesTree())
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])

    // Up and Down select the row there and move the focus to it (the WAI-ARIA tree pattern).
    await row('sec').click()
    await expect(row('sec')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(row('gap')).toHaveAttribute('aria-selected', 'true')
    await expect(row('gap')).toBeFocused()

    // Left goes to the parent, then folds it; Right unfolds it, then goes to its first child. Home and End: the ends.
    await page.keyboard.press('ArrowLeft')
    await expect(row('sec')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(row('sec')).toHaveAttribute('aria-expanded', 'false')
    await expect(row('gap')).toHaveCount(0)
    await page.keyboard.press('ArrowRight')
    await expect(row('sec')).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(row('gap')).toBeFocused()
    await page.keyboard.press('End')
    await expect(row('s2')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(row('sec')).toBeFocused()

    // On a focused button, Backspace and the arrows are the button's: nothing is removed, the selection stays.
    await page.getByRole('button', { name: 'Add element' }).focus()
    await page.keyboard.press('Backspace')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['sec', 'gap', 's1', 's2'])
    await expect(row('sec')).toHaveAttribute('aria-selected', 'true')

    // Ctrl+S in a field saves the page (not the browser's "Save page as").
    await row('s2').click()
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(order).toEqual(['sec', 'gap', 's2', 's1'])
    await page.getByRole('tab', { name: 'Style' }).click()
    await page.getByTestId('website-style-panel').getByRole('textbox', { name: 'Find a property' }).focus()
    await page.keyboard.press('Control+s')
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
