import { expect, test, type Page } from '@playwright/test'
import { treeHook } from '@shadestack/styles'
import { expectAccessible } from '@shadestack/e2e/a11y'
import { settings, openEditor, standIn } from './editor-helpers.ts'
import { createTeamMember, signIn } from '@shadestack/e2e/helpers'

/*
 * The editor's settings and style panels (editor plan C3, C6, C7): an element's tag, attributes and texts, its own
 * styles and classes at a breakpoint, the locks of a designer, and the Motion tab.
 */

test.beforeAll(async ({ request }) => {
  expect((await request.put('/api/packages/catalog/website/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('changes the selected element\'s settings: its tag, a link\'s address or page, a text in each language', async ({ page }) => {
  const { site, server } = await standIn()
  // English beside Dutch, for the language the text is written in.
  const { languages } = await (await page.request.get('/api/settings')).json() as { languages: unknown }
  expect((await page.request.patch('/api/settings', { data: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })).ok()).toBe(true)
  try {
    const text = (id: string, value: Record<string, string>) => ({ id, type: 'text', value: { kind: 'literal', value } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', { nl: 'Welkom' })] },
        { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [text('more-text', { nl: 'Lees meer' })] }
      ] }
    ] }
    const title = `Settings ${Date.now()}`
    const { id, row, sent } = await openEditor(page, site, title, content)
    const settingsPanel = page.getByTestId('website-element-settings')
    const updates = async () => (await sent()).filter(message => message.type === 'patch').flatMap(message => message.operations ?? [])

    // The heading becomes the page's h1: the canvas gets the update.
    await row('title').click()
    await settingsPanel.getByRole('combobox', { name: 'Element' }).click()
    await page.getByRole('option', { name: '<h1>' }).click()
    await expect(row('title')).toContainText('Heading 1')
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ tag: 'h1' }) })

    // Decorative: hidden from screen readers, with what that asks of the page below the switch; set, then cleared.
    await settingsPanel.getByTestId('website-settings-accessibility').locator('summary').click()
    const hidden = settingsPanel.getByTestId('website-setting-aria-hidden')
    await expect(hidden).toContainText('Show its words somewhere visible on the page too')
    await hidden.getByRole('switch').click()
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ attributes: { 'aria-hidden': { kind: 'literal', value: 'true' } } }) })
    await expect(settingsPanel.getByTestId('website-settings-accessibility')).toHaveAttribute('open', '')
    await hidden.getByRole('switch').click()
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ attributes: {} }) })

    // The link's address, from the link picker.
    await row('more').click()
    const link = page.getByTestId('website-link-href')
    await link.getByRole('button', { name: '/', exact: true }).click()
    await page.getByPlaceholder('https://… or /path').fill('/contact')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'more', patch: expect.objectContaining({ attributes: { href: { kind: 'literal', value: '/contact' } } }) })
    // Then a page, by id, opening in a new tab: the renderer gives its address in each language.
    await link.getByRole('button', { name: '/contact', exact: true }).click()
    const picker = page.getByRole('dialog', { name: '/contact' })
    await picker.getByRole('tab', { name: 'On the site' }).click()
    await picker.getByRole('button', { name: 'Search…' }).click()
    await page.getByRole('option', { name: new RegExp(title) }).click()
    await picker.getByRole('switch').click()
    await picker.getByRole('button', { name: 'Apply' }).click()
    const toPage = { href: { kind: 'literal', value: { kind: 'entry', collection: 'website-pages', id } }, target: { kind: 'literal', value: '_blank' } }
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'more', patch: expect.objectContaining({ attributes: toPage }) })
    await expect(link.getByRole('button', { name: title, exact: true })).toBeVisible()

    // The text in Dutch, then in English: each language keeps its own.
    await row('title-text').click()
    const words = settingsPanel.getByRole('textbox')
    await words.fill('Welkom bij Voorbeeld')
    await words.press('Tab')
    await page.getByRole('combobox', { name: 'Language of the text' }).click()
    await page.getByRole('option', { name: /English|Engels/ }).click()
    await expect(words).toHaveValue('')
    await words.fill('Welcome to Example')
    await words.press('Tab')
    await expect.poll(updates).toContainEqual({ op: 'update', id: 'title-text', patch: { value: { kind: 'literal', value: { nl: 'Welkom bij Voorbeeld', en: 'Welcome to Example' } } } })

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { children: { tag: string, attributes?: Record<string, unknown> }[] }[] } } }
    expect(stored.data.content.nodes[0]!.children.map(node => node.tag)).toEqual(['h1', 'a'])
    expect(stored.data.content.nodes[0]!.children[1]!.attributes).toEqual({ href: { kind: 'literal', value: { kind: 'entry', collection: 'website-pages', id } }, target: { kind: 'literal', value: '_blank' } })

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    await page.request.patch('/api/settings', { data: { languages } })
    server.close()
  }
})

test('styles the selected element: its own styles and a class, at a breakpoint, with where each value comes from (C3)', async ({ page }) => {
  test.setTimeout(60_000)
  const { site, server } = await standIn()
  // The site's styles are shared by every page: put back as they were.
  const before = await (await page.request.get('/api/packages/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [{ id: 'title-text', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }
      ] }
    ] }
    const { id, row, sent } = await openEditor(page, site, `Styles ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')

    // The editor has the whole window: no admin sidebar, its own header with the way back to the pages.
    await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0)
    await expect(page.getByTestId('website-editor-back')).toHaveAttribute('href', '/collections/website-pages')

    await row('title').click()
    await page.getByRole('tab', { name: 'Style' }).click()
    await expect(page.getByTestId('website-style-own')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('website-style-where')).toContainText('All screens')

    // A property nothing sets says so; picking a kind of value in the menu beside it sets it.
    const colourRow = panel.getByTestId('website-style-color')
    await expect(colourRow).toContainText('Not set')
    await colourRow.getByRole('button', { name: 'Colour: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Colour', exact: true }).click()
    // The heading's own colour: the canvas gets the CSS at once, under the node's own key.
    const colour = colourRow.getByRole('textbox', { name: 'Colour' })
    await colour.fill('#ff0000')
    await colour.press('Tab')
    await expect.poll(css).toContain(`[data-s="${treeHook(id)}:title"]{color:#ff0000}`)
    // Undone and done again, with the canvas following (the shortcuts work outside the panel's fields).
    await row('title').click()
    await page.keyboard.press('Control+z')
    await expect.poll(css).not.toContain('#ff0000')
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(css).toContain('color:#ff0000')
    // The text outline sits beside the colour; its colour is listed once it has a width, and the canvas gets the
    // prefixed property CSS knows it by.
    await expect(panel.getByTestId('website-style-text-stroke-color')).toHaveCount(0)
    const outline = panel.getByTestId('website-style-text-stroke-width').getByRole('spinbutton', { name: 'Text outline' })
    await outline.fill('2')
    await outline.press('Tab')
    await expect.poll(css).toContain(`[data-s="${treeHook(id)}:title"]{color:#ff0000;-webkit-text-stroke-width:2px}`)
    await expect(panel.getByTestId('website-style-text-stroke-color')).toBeVisible()
    // A turn about an axis (3D): its axis as buttons, then its angle; the perspective's origin shows once a
    // perspective is set.
    await panel.getByText('Effects', { exact: true }).click()
    await expect(panel.getByTestId('website-style-perspective-origin')).toHaveCount(0)
    const turn = panel.getByTestId('website-style-rotate')
    await turn.getByRole('button', { name: 'Rotate: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'About an axis' }).click()
    await expect.poll(css).toContain('-webkit-text-stroke-width:2px;rotate:x 0deg}')
    await turn.getByRole('group', { name: 'Rotate, value 1' }).getByRole('button', { name: 'y' }).click()
    await expect.poll(css).toContain('rotate:y 0deg}')
    await expect(turn.getByRole('button', { name: 'Add a value' })).toHaveCount(0)

    // A new class, made by typing its name: the element gets it, and changes go to it.
    await page.getByRole('button', { name: 'Add a class, or type a new name' }).click()
    await page.getByPlaceholder('Find a class, or type a new name').fill('Big title')
    await page.getByRole('option', { name: /Big title/ }).click()
    await expect(page.getByTestId('website-style-class-big-title')).toHaveAttribute('aria-pressed', 'true')
    const sizes = (await sent()).filter(message => message.type === 'patch').flatMap(message => message.operations ?? [])
    expect(sizes).toContainEqual({ op: 'update', id: 'title', patch: expect.objectContaining({ classes: ['big-title'] }) })
    const sizeRow = panel.getByTestId('website-style-font-size')
    // A size starts as an empty field: typing a number sets it, in the unit shown.
    const size = sizeRow.getByRole('spinbutton', { name: 'Size' })
    await size.fill('40')
    await size.press('Tab')
    await expect.poll(css).toContain('.big-title{font-size:40px}')

    // At the tablet's width the class's colour would lose to the element's own: the indicator says so.
    await page.getByRole('button', { name: /Tablet/ }).click()
    await expect(page.getByTestId('website-style-where')).toContainText('Tablet')
    await expect(panel.getByTestId('website-style-origin-color')).toContainText('this element')

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get('/api/packages/website/styles')).json() as { classes: { id: string, rules: unknown[] }[], local?: Record<string, Record<string, unknown>> }
    expect(stored.classes.find(item => item.id === 'big-title')?.rules).toEqual([{ declarations: { 'font-size': { kind: 'length', value: 40, unit: 'px' } } }])
    expect(stored.local?.[id]?.title).toEqual({ rules: [{ declarations: { 'color': { kind: 'color', hex: '#ff0000' }, 'text-stroke-width': { kind: 'length', value: 2, unit: 'px' }, 'rotate': { kind: 'list', items: [{ kind: 'keyword', value: 'y' }, { kind: 'angle', value: 0, unit: 'deg' }] } } }] })

    await expectAccessible(page)
  } finally {
    await page.request.put('/api/packages/website/styles', { data: { ...before, revision: ((await (await page.request.get('/api/packages/website/styles')).json()) as { revision: string | null }).revision } })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('styles a checked state with a radial gradient and a width that subtracts a size (roadmap item 9)', async ({ page }) => {
  const { site, server } = await standIn()
  const before = await (await page.request.get('/api/packages/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] }
    const { id, row, sent } = await openEditor(page, site, `Checked ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')
    await row('sec').click()
    await page.getByRole('tab', { name: 'Style' }).click()

    // The width: the full width less a margin, in mixed units. Searching opens the closed sections.
    const find = panel.getByRole('textbox', { name: 'Find a property' })
    await find.fill('Width')
    const widthRow = panel.getByTestId('website-style-width')
    await widthRow.getByRole('button', { name: 'Width: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Calc (size ± size)' }).click()
    const second = widthRow.getByRole('spinbutton', { name: 'Width: second size' })
    await second.fill('96')
    await second.press('Tab')
    await expect.poll(css).toContain(`[data-s="${treeHook(id)}:sec"]{width:calc(100% - 96px)}`)

    // Padding, linked: one number sets every side, as one change.
    await find.fill('Padding')
    const padding = panel.getByTestId('website-style-sides-padding')
    await expect(padding.getByRole('button', { name: 'Padding: the same on every side' })).toHaveAttribute('aria-pressed', 'true')
    const all = padding.getByRole('spinbutton', { name: 'Padding' })
    await all.fill('8')
    await all.press('Tab')
    await expect.poll(css).toContain('padding-top:8px;padding-right:8px;padding-bottom:8px;padding-left:8px')
    // Unlinked, each side has its own field.
    await padding.getByRole('button', { name: 'Padding: the same on every side' }).click()
    await expect(padding.getByRole('spinbutton', { name: 'Padding: Left' })).toHaveValue('8')

    // A number past what the property takes is kept at its limit, and the field shows what was kept.
    await find.fill('Opacity')
    const opacityRow = panel.getByTestId('website-style-opacity')
    await opacityRow.getByRole('button', { name: 'Opacity: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Number' }).click()
    const opacity = opacityRow.getByRole('spinbutton', { name: 'Opacity' })
    await opacity.fill('0.5')
    await opacity.press('Tab')
    await expect.poll(css).toContain(':sec"]{width:calc(100% - 96px);padding-top:8px;padding-right:8px;padding-bottom:8px;padding-left:8px;opacity:.5}')
    await opacity.fill('5')
    await opacity.press('Tab')
    await expect.poll(css).toContain('padding-left:8px;opacity:1}')
    await expect(opacity).toHaveValue('1')

    // When checked (or holding a checked one): a radial gradient, a dot one pixel wide.
    await page.getByTestId('website-style-state').click()
    await page.getByRole('menuitem', { name: 'Checked, or holding a checked one' }).click()
    await find.fill('gradient')
    const imageRow = panel.getByTestId('website-style-background-image')
    await imageRow.getByRole('button', { name: 'Image or gradient: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Radial gradient' }).click()
    await expect.poll(css).toContain(`[data-s="${treeHook(id)}:sec"]:where(:checked,:has(:checked)){background-image:radial-gradient(circle,#ffffff,#000000)}`)
    const at = imageRow.getByRole('spinbutton', { name: 'Colour 1 at' })
    await at.fill('1')
    await at.press('Tab')
    await imageRow.getByRole('combobox', { name: 'Colour 1: unit' }).click()
    await page.getByRole('option', { name: 'px', exact: true }).click()
    await imageRow.getByRole('checkbox', { name: 'Repeat the colours' }).click()
    await expect.poll(css).toContain('repeating-radial-gradient(circle,#ffffff 1px,#000000)')
    // Its centre follows the pointer, resting where it is; it rests elsewhere, and stays there when it no longer follows.
    await imageRow.getByTestId('website-gradient-pointer').click()
    await expect.poll(css).toContain('repeating-radial-gradient(circle at var(--shade-pointer-x,50%) var(--shade-pointer-y,50%),#ffffff 1px,#000000)')
    const rest = imageRow.getByRole('spinbutton', { name: 'Rests across (%)' })
    await rest.fill('72')
    await rest.press('Tab')
    await expect.poll(css).toContain('circle at var(--shade-pointer-x,72%) var(--shade-pointer-y,50%)')
    await imageRow.getByTestId('website-gradient-pointer').click()
    await expect.poll(css).toContain('repeating-radial-gradient(circle at 72% 50%,#ffffff 1px,#000000)')

    // A mask, in its own section: a gradient only (no image), written as the standard property on the canvas.
    await find.fill('mask')
    await expect(panel.getByText('Mask', { exact: true })).toBeVisible()
    const maskRow = panel.getByTestId('website-style-mask-image')
    await maskRow.getByRole('button', { name: 'Mask gradient: Kind of value' }).click()
    await expect(page.getByRole('menuitem', { name: 'Image', exact: true })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Linear gradient' }).click()
    await expect.poll(css).toContain('mask-image:linear-gradient(180deg,#ffffff,#000000)')
    await expect.poll(css).not.toContain('-webkit-mask')
    await expectAccessible(page)
  } finally {
    await page.request.put('/api/packages/website/styles', { data: { ...before, revision: ((await (await page.request.get('/api/packages/website/styles')).json()) as { revision: string | null }).revision } })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('styles for a visitor\'s setting and a feature test, the canvas showing the setting as if it held', async ({ page }) => {
  const { site, server } = await standIn()
  const before = await (await page.request.get('/api/packages/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [{ id: 'sec', type: 'element', tag: 'section', children: [] }] }
    const { id, row, sent } = await openEditor(page, site, `Conditions ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')
    const node = `[data-s="${treeHook(id)}:sec"]`
    await row('sec').click()
    await page.getByRole('tab', { name: 'Style' }).click()
    const condition = panel.getByRole('combobox', { name: 'Condition' })
    const find = panel.getByRole('textbox', { name: 'Find a property' })

    // Reduced motion: the canvas writes its rules as if the visitor asked for it, until another condition is picked.
    await condition.click()
    await page.getByRole('option', { name: 'Reduced motion' }).click()
    await expect(panel.getByTestId('website-style-condition-hint')).toContainText('less motion')
    await expect(panel.getByTestId('website-style-where')).toContainText('Reduced motion')
    await find.fill('Opacity')
    const opacityRow = panel.getByTestId('website-style-opacity')
    await opacityRow.getByRole('button', { name: 'Opacity: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Number' }).click()
    const opacity = opacityRow.getByRole('spinbutton', { name: 'Opacity' })
    await opacity.fill('0.5')
    await opacity.press('Tab')
    await expect.poll(css).toContain(`${node}{opacity:.5}`)
    await expect.poll(css).not.toContain('prefers-reduced-motion')
    // High contrast says what the canvas can't show.
    await condition.click()
    await page.getByRole('option', { name: 'High contrast (forced colours)' }).click()
    await expect(panel.getByTestId('website-style-condition-hint')).toContainText('system colours')
    await expect.poll(css).toContain(`@media (prefers-reduced-motion:reduce){${node}{opacity:.5}}`)

    // A feature test: nothing to change until it has a property and a value.
    await condition.click()
    await page.getByRole('option', { name: 'When the browser supports a feature' }).click()
    await expect(opacityRow.getByRole('button', { name: 'Opacity: Kind of value' })).toBeDisabled()
    await panel.getByRole('button', { name: 'Property to test' }).click()
    await page.getByRole('option', { name: 'Display', exact: true }).click()
    await panel.getByTestId('website-style-test').getByRole('combobox', { name: 'Value to test' }).click()
    await page.getByRole('option', { name: 'grid', exact: true }).click()
    await panel.getByRole('checkbox', { name: 'When the browser doesn\'t support it' }).click()
    await expect(panel.getByTestId('website-style-where')).toContainText('@supports not (display:grid)')
    await opacityRow.getByRole('button', { name: 'Opacity: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Number' }).click()
    await opacity.fill('0.25')
    await opacity.press('Tab')
    await expect.poll(css).toContain(`@supports not (display:grid){${node}{opacity:.25}}`)
    await expectAccessible(page)
  } finally {
    await page.request.put('/api/packages/website/styles', { data: { ...before, revision: ((await (await page.request.get('/api/packages/website/styles')).json()) as { revision: string | null }).revision } })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('styles an element for its island\'s state and lets a width follow the island\'s number', async ({ page }) => {
  const { site, server } = await standIn()
  const before = await (await page.request.get('/api/packages/website/styles')).json() as Record<string, unknown>
  try {
    const content = { version: 2, nodes: [{
      id: 'chips',
      type: 'island',
      render: 'client',
      state: {
        picked: { type: 'text', options: ['site', 'all'], initial: { kind: 'literal', value: 'site' } },
        level: { type: 'number', range: { min: 0, max: 10 }, initial: { kind: 'literal', value: 3 } }
      },
      children: [{ id: 'chip', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, children: [{ id: 'chip-text', type: 'text', value: { kind: 'literal', value: { nl: 'Alles' } } }] }]
    }] }
    const { id, row, sent } = await openEditor(page, site, `Island styles ${Date.now()}`, content)
    const css = async () => (await sent() as { type: string, css?: string }[]).filter(message => message.type === 'styles').at(-1)?.css ?? ''
    const panel = page.getByTestId('website-style-panel')
    const node = `[data-s="${treeHook(id)}:chip"]`
    await row('chip').click()
    await page.getByRole('tab', { name: 'Style' }).click()
    const condition = panel.getByRole('combobox', { name: 'Condition' })
    const find = panel.getByRole('textbox', { name: 'Find a property' })

    // While the island's picked is all: the rule stands under its wrapper's state.
    await condition.click()
    await page.getByRole('option', { name: 'While picked is all' }).click()
    await expect(panel.getByTestId('website-style-condition-hint')).toContainText('picked is all')
    await find.fill('Opacity')
    const opacityRow = panel.getByTestId('website-style-opacity')
    await opacityRow.getByRole('button', { name: 'Opacity: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'Number', exact: true }).click()
    const opacity = opacityRow.getByRole('spinbutton', { name: 'Opacity' })
    await opacity.fill('0.5')
    await opacity.press('Tab')
    await expect.poll(css).toContain(`:where([data-shade-state~="picked:all"]) ${node}{opacity:.5}`)

    // A width that follows the island's level, between 0 and 10 pixels.
    await condition.click()
    await page.getByRole('option', { name: /^No condition/ }).click()
    await find.fill('Width')
    const widthRow = panel.getByTestId('website-style-width')
    await widthRow.getByRole('button', { name: 'Width: Kind of value' }).click()
    await page.getByRole('menuitem', { name: 'The island\'s number' }).click()
    await expect(widthRow.getByTestId('website-style-state-number')).toBeVisible()
    await expect.poll(css).toContain(`${node}{width:clamp(0px,var(--shade-value-level,0)*1px,10px)}`)
    await expectAccessible(page)
  } finally {
    await page.request.put('/api/packages/website/styles', { data: { ...before, revision: ((await (await page.request.get('/api/packages/website/styles')).json()) as { revision: string | null }).revision } })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('locks parts of a page as a designer, and holds a content editor to texts and to the locks (C6)', async ({ page, browser }) => {
  const { site, server } = await standIn()
  const stamp = Date.now()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', 'Welkom')] },
        { id: 'more', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [text('more-text', 'Lees meer')] }
      ] }
    ] }
    const { id, row } = await openEditor(page, site, `Locks ${stamp}`, content)
    // The stand-in canvas selects the section's first element once it has the tree: after that, clicks are the test's.
    await expect(page.getByTestId('website-editor-path').getByRole('button', { name: 'Heading 2' })).toHaveAttribute('aria-current', 'location')

    // The admin, a designer, keeps the section in place and the link's address as it is.
    const locks = page.getByTestId('website-lock-settings')
    await row('sec').click()
    // Closed while nothing is locked: opened from its summary.
    await locks.getByText('Locks', { exact: true }).click()
    await locks.getByRole('switch', { name: 'Keep in place' }).click()
    await row('more').click()
    await locks.getByText('Locks', { exact: true }).click()
    await locks.getByTestId('website-lock-properties').click()
    await page.getByRole('option', { name: /^Attribute: Link/ }).click()
    await page.keyboard.press('Escape')
    await expect(row('sec').getByLabel('Locked')).toBeVisible()
    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = async () => (await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { locks?: unknown, children: { locks?: unknown, children: { value: unknown }[] }[] }[] } } }).data.content
    expect((await stored()).nodes[0]!.locks).toEqual({ structure: true })
    expect((await stored()).nodes[0]!.children[1]!.locks).toEqual({ properties: ['attributes.href'] })

    // A content editor: a custom role that may change pages, without the designer's or the builder's action.
    const email = `writer-${stamp}@example.test`
    const password = `a-long-enough-password-${stamp}`
    expect((await page.request.post('/api/roles', { data: { key: `texts-${stamp}`, name: `Texts ${stamp}`, grants: ['content.read', 'media.read', 'collections.website-pages.read', 'collections.website-pages.update', 'website.styles.read', 'website.components.read'].map(action => ({ action })) } })).ok()).toBe(true)
    await createTeamMember(page.request, { email, name: 'Tess Texts', role: 'editor', password, customRole: `texts-${stamp}` })
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.61' } })
    const tess = await context.newPage()
    await signIn(tess, email, password)

    // She sees her role, can't add, and finds the locked address read-only.
    await tess.goto(`/plugins/website/pages/${id}/edit`)
    await expect(tess.getByTestId('website-editor-role')).toHaveText('Content editor: texts, media and properties')
    await expect(tess.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0)
    const rowOf = (rowId: string) => tess.getByTestId('website-structure').locator(`[role="treeitem"][data-id="${rowId}"]`)
    const settingsPanel = tess.getByTestId('website-element-settings')
    await rowOf('more').click()
    await expect(settingsPanel.getByRole('textbox', { name: /Link/ })).toBeDisabled()
    await expect(tess.getByTestId('website-lock-settings')).toHaveCount(0)

    // Removing the section is refused as she tries; changing the heading's words is hers.
    await rowOf('sec').click()
    await tess.keyboard.press('Delete')
    await expect(tess.getByText('Only a builder or a designer removes parts of a page.').first()).toBeVisible()
    await expect(rowOf('sec')).toBeVisible()
    await rowOf('title-text').click()
    const words = settingsPanel.getByRole('textbox')
    await words.fill('Welkom bij Voorbeeld')
    await words.press('Tab')
    await tess.getByTestId('website-editor-save').click()
    await expect(tess.getByText('Page saved as a new draft').first()).toBeVisible()
    expect((await stored()).nodes[0]!.children[0]!.children[0]!.value).toEqual({ kind: 'literal', value: { nl: 'Welkom bij Voorbeeld' } })

    // The API holds her to the same rules: the locked address can't change.
    const entry = await (await tess.request.get(`/api/collections/website-pages/${id}`)).json() as { data: Record<string, unknown> & { content: { nodes: { children: { attributes?: unknown }[] }[] } }, meta: { latestVersionId: string } }
    entry.data.content.nodes[0]!.children[1]!.attributes = { href: { kind: 'literal', value: '/elders' } }
    const refused = await tess.request.put(`/api/collections/website-pages/${id}`, { data: { data: entry.data, baseVersionId: entry.meta.latestVersionId } })
    expect(refused.status()).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain('attributes.href is locked')
    await context.close()
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('animates an element in the Motion tab: a preset, its timing and targets, previewed on the canvas, saved (C7)', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
    const content = { version: 2, nodes: [
      { id: 'sec', type: 'element', tag: 'section', children: [
        { id: 'title', type: 'element', tag: 'h2', children: [text('title-text', 'Welkom')] },
        { id: 'intro', type: 'element', tag: 'p', children: [text('intro-text', 'Fijn dat je er bent')] }
      ] }
    ] }
    const { id, row, sent } = await openEditor(page, site, `Motion ${Date.now()}`, content)

    // The heading slides up as it comes into view.
    await row('title').click()
    await page.getByRole('tab', { name: 'Motion' }).click()
    const motion = page.getByTestId('website-motion')
    await expect(motion).toContainText('No animations yet.')
    await motion.getByTestId('website-motion-add').click()
    await page.getByRole('option', { name: 'Slide up' }).click()
    const card = motion.getByTestId('website-motion-slideUp')
    await expect(card.getByRole('combobox').first()).toContainText('When it comes into view')
    const duration = card.getByTestId('website-motion-duration')
    await duration.fill('800')
    await duration.press('Tab')
    const from = card.getByTestId('website-motion-translateY-0')
    await expect(from).toHaveValue('24')
    await from.fill('40')
    await from.press('Tab')

    // The paragraph moves with it: picked in the structure panel.
    await card.getByTestId('website-motion-pick').click()
    await row('intro').click()
    await card.getByTestId('website-motion-pick').click()
    await expect(card).toContainText('Paragraph')

    // Previewed on the canvas: that one animation, starting at once.
    await card.getByTestId('website-motion-preview').click()
    await expect.poll(async () => (await sent()).filter(message => message.type === 'play').length).toBe(1)
    const played = (await sent()).find(message => message.type === 'play') as unknown as { interactions: { interactions: { trigger: unknown, targets: string[] }[] } }
    expect(played.interactions.interactions[0]).toMatchObject({ trigger: { on: 'load' }, targets: ['title', 'intro'] })

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/packages/website/interactions/${id}`)).json() as { id: string, trigger: unknown, targets: string[], animation: { keyframes: unknown[], timing: unknown } }[]
    expect(stored).toEqual([expect.objectContaining({
      id: 'slideUp',
      trigger: { on: 'inView', node: 'title', threshold: 0.25, once: true },
      targets: ['title', 'intro'],
      animation: expect.objectContaining({ keyframes: [expect.objectContaining({ translateY: { kind: 'length', value: 40, unit: 'px' } }), expect.anything()], timing: expect.objectContaining({ duration: { kind: 'time', value: 800, unit: 'ms' } }) })
    })])

    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('follows the pointer over an element in the Motion tab: nothing to play, what leaving does, saved', async ({ page }) => {
  const { site, server } = await standIn()
  try {
    const content = { version: 2, nodes: [{ id: 'hero', type: 'element', tag: 'section', children: [{ id: 'words', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }] }] }
    const { id, row } = await openEditor(page, site, `Pointer ${Date.now()}`, content)
    await row('hero').click()
    await page.getByRole('tab', { name: 'Motion' }).click()
    const motion = page.getByTestId('website-motion')
    await motion.getByTestId('website-motion-add').click()
    await page.getByRole('option', { name: 'Fade in' }).click()
    const card = motion.getByTestId('website-motion-fadeIn')
    await card.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Follow the pointer' }).click()
    // Nothing plays: no targets, timing, preview or reduced-motion choice, and the help says who it leaves at rest.
    await expect(card.getByTestId('website-motion-pick')).toHaveCount(0)
    await expect(card.getByTestId('website-motion-duration')).toHaveCount(0)
    await expect(card.getByTestId('website-motion-preview')).toHaveCount(0)
    await expect(card).toContainText('visitors who ask for less motion')
    await card.getByTestId('website-motion-leave').click()
    await page.getByRole('option', { name: 'The light goes back to its rest' }).click()

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/packages/website/interactions/${id}`)).json() as unknown[]
    expect(stored).toEqual([{ id: 'fadeIn', label: 'Fade in', trigger: { on: 'pointer', node: 'hero', leave: 'rest' } }])
    await expectAccessible(page)
  } finally {
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})

test('sets where a navigation folds, from the site\'s breakpoints or never, its classes and its parts\' classes', async ({ page }) => {
  test.setTimeout(60_000)
  const { site, server } = await standIn()
  const stamp = Date.now()
  const styles = await (await page.request.get('/api/packages/website/styles')).json() as { revision: string | null, base: string, breakpoints: { id: string, label?: string, width: number }[], classes: { id: string, name: string, rules: unknown[] }[] }
  const menuClass = `menu${stamp}`
  expect((await page.request.put('/api/packages/website/styles', { data: { ...styles, classes: [...styles.classes, { id: menuClass, name: `Menu ${stamp}`, rules: [] }] } })).ok()).toBe(true)
  try {
    const content = { version: 2, nodes: [{ id: 'menu', type: 'component', component: 'shade:navigation', props: {}, slots: { items: [] } }] }
    const { id, row } = await openEditor(page, site, `Folds ${stamp}`, content)
    await row('menu').click()
    await page.getByRole('tab', { name: 'Settings' }).click()
    const panel = page.getByTestId('website-instance-settings')

    // The choice names each breakpoint as the styles read it, beside the default and never.
    await panel.getByTestId('website-instance-prop-foldAt').click()
    const first = styles.breakpoints[0]!
    const at = styles.base === 'desktop-first' ? 'At and below' : 'Below'
    await expect(page.getByRole('option', { name: `${at} ${first.label ?? first.id} (${first.width} px)` })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Below 48rem (768 px), the default' })).toBeVisible()
    await page.getByRole('option', { name: 'Never: the menu always shows' }).click()

    await panel.getByTestId('website-instance-classes').click()
    await page.getByRole('option', { name: `Menu ${stamp}` }).click()
    await page.keyboard.press('Escape')
    // A class for one of its parts: the Menu button (Escape also let go of the navigation).
    await row('menu').click()
    await panel.getByTestId('website-instance-part-toggle').click()
    await page.getByRole('option', { name: `Menu ${stamp}` }).click()
    await page.keyboard.press('Escape')
    await expectAccessible(page)

    await page.getByTestId('website-editor-save').click()
    await expect(page.getByText('Page saved as a new draft').first()).toBeVisible()
    const stored = await (await page.request.get(`/api/collections/website-pages/${id}`)).json() as { data: { content: { nodes: { props?: Record<string, unknown>, classes?: string[] }[] } } }
    expect(stored.data.content.nodes[0]).toMatchObject({ props: { foldAt: { kind: 'literal', value: 'none' } }, classes: [menuClass], parts: { toggle: [menuClass] } })
  } finally {
    const now = await (await page.request.get('/api/packages/website/styles')).json() as typeof styles
    await page.request.put('/api/packages/website/styles', { data: { ...now, classes: now.classes.filter(item => item.id !== menuClass) } })
    await settings(page.request, { previewUrl: 'http://localhost:4321' })
    server.close()
  }
})
