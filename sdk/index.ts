/**
 * `@shadestack/plugin-website/sdk`: for a plugin that gives this one starter components (in the plugin SDK, as its
 * `build` entry and shared field types, until 7 November 2026, step 7 of moving the editor's engine out of core).
 * Builders for what a plugin writes in code for the website editor (SHADE's review rendering 3): node trees
 * (`@shadestack/tree/build`: `el`, `words`, `show`, `when`, `each`, `slot`, `use`, `on`, formulas) and styles
 * (`@shadestack/styles/build`: `v`, `rem`, `style`, `sides`, `radius`…), as the starter components a plugin gives this
 * one (`contributes: { website: { starters } }`), and the building blocks starters share (`routeCall`, `stateIs`,
 * `outcomes`, `introHead`, `themeBorder`, `themeButton`…), the formulas, nodes and theme styles they all write the same
 * way. The plugin's own starters are built with it too. A plugin that gives starters bundles what it uses of it, so it
 * runs without this plugin installed; `checkComponent` (`@shadestack/plugin-website/sdk/testing`) checks what
 * was built, as the editor would. And how a page's bindings read fields, data sources' items, the site and the visitor
 * (`fieldsExpressionType`, `sourceItemType`, `SITE_EXPRESSION_TYPE`, `VISITOR_EXPRESSION_TYPE`, `bindableValues`).
 */
import type { TreeNode } from '@shadestack/tree'
import type { bound, literal } from '@shadestack/tree/build'
import { binary, call, el, lit, not, path, show, when, words } from '@shadestack/tree/build'
import { kw, num, px, radius, rem, sides, stack, style, v } from '@shadestack/styles/build'

// What plugins, starters and docs import, as named lists (step 4, F6): a name is added when something outside this
// package imports it from here or the SDK docs name it, not before.
export { binary, bound, call, each, el, formula, lit, literal, not, on, path, show, slot, tree, use, when, words } from '@shadestack/tree/build'
export { ch, columns, fit, kw, num, pct, px, radius, rem, row, sides, stack, style, v } from '@shadestack/styles/build'
/** A node tree, as this plugin keeps one in a json field (SHADE decision 0014), and one of its nodes. */
export type { NodeTree, TreeNode } from '@shadestack/tree'
/**
 * Whether a bound control name may be rendered (SHADE decision 0014, the tree's `html.ts`): key-shaped and never a
 * property of the page or a form, which would shadow it (DOM clobbering). A plugin whose starter names controls from
 * its data refuses other names where they are made, as the renderer would leave them out.
 */
export { isBoundNameAllowed } from '@shadestack/tree/html'
export { bindableValues, fieldExpressionType, fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, VISITOR_EXPRESSION_TYPE } from '../shared/bindings.ts'

/**
 * A starter's text: a key in the locale files of the plugin that gives it (`locales/<language>.json`, SHADE batch ES2),
 * written `t('starters.cart.title')`. The website plugin reads it in every language of the site (the words on a page)
 * or in the admin's (a label or a description), so a language is one more file, never code.
 */
export type StarterWords = { $t: string }
/** A starter's text by its key in the giving plugin's locale files. */
export const t = (key: string): StarterWords => ({ $t: key })
/** What a formula builder takes as an operand. */
export type StarterExpression = Parameters<typeof binary>[1]
/** A node attribute's value: a literal or a binding. */
export type StarterValue = ReturnType<typeof literal> | ReturnType<typeof bound>
/** Declarations of an element's own style. */
export type StyleDeclarations = Parameters<typeof style>[0]

// ─── formulas, as the tree stores them ─────────────────────────────────────────────────────────────────────────────

/** Whether the text state `state` is `status`. */
export const stateIs = (state: string, status: string) => binary('==', path('state', state), lit(status))
/** A value that may be nothing, as on/off: nothing is off. */
export const asFlag = (expression: StarterExpression) => binary('??', expression, lit(false))

// ─── nodes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The `callRoute` action builder of `plugin`: a call to one of its own public routes. */
export const routeCall = (plugin: string) => (method: 'GET' | 'POST', route: string, extra: Record<string, unknown> = {}) => ({ action: 'callRoute', plugin, route, method, ...extra })

/** A labelled field: its words, then its control. */
export const labelledField = (id: string, label: StarterWords, control: TreeNode): TreeNode => el(id, 'label', [el(`${id}-words`, 'span', [words(`${id}-text`, label)]), control])

/** What an output shows for each of a call's outcomes, kept in the text state `state`: words, a formula or nodes. */
export const outcomes = (id: string, state: string, texts: Record<string, StarterWords | StarterExpression | TreeNode[]>): TreeNode =>
  el(id, 'output', Object.entries(texts).map(([status, text]) => when(`${id}-${status}`, stateIs(state, status),
    Array.isArray(text) ? text : '$t' in text ? [words(`${id}-${status}-text`, text as StarterWords)] : [show(`${id}-${status}-text`, text as StarterExpression)])))

/** A headline and an intro (the `headline` and `intro` properties), each shown when filled in. */
export const introHead = (prefix: string): TreeNode => el(`${prefix}-head`, 'div', [
  when(`${prefix}-headline-if`, not(call('isEmpty', path('props', 'headline'))), [el(`${prefix}-headline`, 'h2', [show(`${prefix}-headline-text`, path('props', 'headline'))])]),
  when(`${prefix}-intro-if`, not(call('isEmpty', path('props', 'intro'))), [el(`${prefix}-intro`, 'p', [show(`${prefix}-intro-text`, path('props', 'intro'))])])
])

// ─── styles, from the theme's variables ─────────────────────────────────────────────────────────────────────────────

/** A one pixel border in the theme's border colour, on every side or on the bottom only. */
export const themeBorder = (bottomOnly = false): StyleDeclarations => Object.fromEntries((bottomOnly ? ['bottom'] : ['top', 'right', 'bottom', 'left']).flatMap(side => [
  [`border-${side}-width`, px(1)], [`border-${side}-style`, kw('solid')], [`border-${side}-color`, v('color-border')]
]))
/** A heading's type: the theme's heading font at its size variable (`text-3xl`). */
export const themeHeading = (size: string): StyleDeclarations => ({ 'font-family': v('font-heading'), 'font-size': v(size), 'line-height': num(1.15), 'text-wrap': kw('balance') })
/** A form control: padding, border, rounded corners and the base text size. */
export const themeControl = (): StyleDeclarations => ({ ...sides('padding', v('space-2'), v('space-3')), ...themeBorder(), ...radius(v('radius')), 'font-size': v('text-base') })
/** A button: on the theme's primary colour, or outlined. */
export const themeButton = (primary: boolean): StyleDeclarations => ({
  ...sides('padding', v('space-2'), v('space-4')),
  ...radius(v('radius')),
  'font-weight': num(600),
  ...(primary ? { 'background-color': v('color-primary'), 'color': v('color-primary-contrast') } : themeBorder())
})
/** The own styles of `introHead(prefix)`'s nodes, by node id. */
export const themeIntroStyles = (prefix: string) => ({
  [`${prefix}-head`]: style({ ...stack('space-3'), 'max-width': rem(48) }),
  [`${prefix}-headline`]: style(themeHeading('text-3xl')),
  [`${prefix}-intro`]: style({ 'color': v('color-muted'), 'font-size': v('text-lg') })
})
