import type { PublishedForm } from '@shadestack/plugin-sdk/server'
import { bound, columns, el, fit, formula, kw, num, px, radius, rem, show, sides, stack, style, v, when, words } from '@shadestack/plugin-sdk/build'
import type { Declarations, LocalStyle, StyleClass, StyleRule, StyleSheet } from '@shadestack/styles'
import type { JsonValue, Translated, TreeNode } from '@shadestack/tree'
import type { ComponentInput } from '../../shared/components'

/** Words in the two languages SHADE's admin speaks; a site's other languages take the English. */
export interface Words { en: string, nl: string }

/** What a starter's build gets: the site's languages, its breakpoints, for List and Cards their data source, for Form its form. */
export interface BuildContext {
  /** A text in every language of the site. */
  say: (words: Words) => Translated
  /** Labels in the admin's language. */
  label: (words: Words) => string
  sheet: Pick<StyleSheet, 'base' | 'breakpoints'>
  source?: SourceShape
  form?: FormShape
}

/** What Form is built from: a published form, its texts in each of the site's languages. */
export interface FormShape {
  id: string
  title: string
  fields: { name: string, type: PublishedForm['fields'][number]['type'], required: boolean, label: Translated, help: Translated | null, options: { value: string, label: Translated }[] }[]
  consent: Translated | null
  submit: Translated
  success: Translated
}

/** What List and Cards show of a data source's items: the fields they bind, found from its item shape. */
export interface SourceShape {
  name: string
  label: string
  title: string
  text?: { name: string, rich: boolean }
  image?: string
  paths: boolean
}

/** A starter built for a site: the component, its elements' own styles by node id, and its variants' classes. */
export interface BuiltStarter {
  name: string
  input: ComponentInput
  local: Record<string, LocalStyle>
  classes: StyleClass[]
}

export interface Starter {
  name: string
  label: Words
  /** Starters added with it, first: the components its slots take. */
  requires?: readonly string[]
  /** Whether it loops over a data source, chosen when it is added (`list-posts`). */
  source?: boolean
  /** Whether it is built from a published form, chosen when it is added (`form-contact`). */
  form?: boolean
  build: (context: BuildContext) => Omit<BuiltStarter, 'name'>
}

// ─── building blocks ─────────────────────────────────────────────────────────────────────────────────────────────


/** `then` only when `formula` holds. */
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

// Style values.
/** `repeat(auto-fit, minmax(<min>rem, 1fr))`: as many columns as fit, none narrower than `min`. */

export const border = (bottomOnly = false): Declarations => Object.fromEntries((bottomOnly ? ['bottom'] : ['top', 'right', 'bottom', 'left']).flatMap(side => [
  [`border-${side}-width`, px(1)], [`border-${side}-style`, kw('solid')], [`border-${side}-color`, v('color-border')]
]))
export const heading = (size: string): Declarations => ({ 'font-family': v('font-heading'), 'font-size': v(size), 'line-height': num(1.15), 'text-wrap': kw('balance') })
export const klass = (id: string, name: string, declarations: Declarations, ...more: StyleRule[]): StyleClass => ({ id, name, rules: [{ declarations }, ...more] })

/** A button-like link, shown when its label is filled in: `primary` on the theme's colour, else outlined. */
export function button(id: string, label: string, link: string, primary: boolean, local: Record<string, LocalStyle>): TreeNode {
  local[id] = style({
    'display': kw('inline-block'),
    ...sides('padding', v('space-3'), v('space-6')),
    ...radius(v('radius')),
    'font-weight': num(600),
    'text-decoration-line': kw('none'),
    ...(primary
      ? { 'background-color': v('color-primary'), 'color': v('color-primary-contrast') }
      : { ...border(), 'border-top-color': kw('currentcolor'), 'border-right-color': kw('currentcolor'), 'border-bottom-color': kw('currentcolor'), 'border-left-color': kw('currentcolor'), 'color': kw('inherit') })
  })
  return when(`${id}-if`, `!isEmpty(props.${label})`, [el(id, 'a', [show(`${id}-text`, `props.${label}`)], { href: bound(`props.${link}`) })])
}

/** A grid of `count` columns, one on the narrowest screens: the base and a breakpoint, whichever way the site starts. */
export function gridRules(count: number, sheet: BuildContext['sheet']): StyleRule[] {
  const widths = [...sheet.breakpoints].sort((a, b) => a.width - b.width)
  const wide: Declarations = { 'grid-template-columns': columns(count) }
  const narrow: Declarations = { 'grid-template-columns': columns(1) }
  if (!widths.length) return [{ declarations: wide }]
  return sheet.base === 'desktop-first'
    ? [{ declarations: wide }, { breakpoint: widths[0]!.id, declarations: narrow }]
    : [{ declarations: narrow }, { breakpoint: widths[widths.length - 1]!.id, declarations: wide }]
}

// ─── the starters ────────────────────────────────────────────────────────────────────────────────────────────────

export const text = (label: string, extra: { required?: boolean } = {}) => ({ type: 'text' as const, label, ...extra })

/** What a status text shows for `status`, in an output (a live region): `sendForm`'s outcomes. */
export function statusTexts(prefix: string, texts: Record<string, Translated>): TreeNode[] {
  return Object.entries(texts).map(([status, value]) => when(`${prefix}-${status}`, `state.status == '${status}'`, [words(`${prefix}-${status}-text`, value)]))
}

/** Rich text of one paragraph in every language of the site. */
export function sayDoc(say: BuildContext['say'], text: Words): JsonValue {
  return Object.fromEntries(Object.entries(say(text)).map(([language, words]) => [language, doc(words)])) as JsonValue
}

/** A headline and an intro above a section's items, each shown when filled in. */
export function intro(prefix: string): TreeNode {
  return el(`${prefix}-head`, 'div', [
    when(`${prefix}-headline-if`, '!isEmpty(props.headline)', [el(`${prefix}-headline`, 'h2', [show(`${prefix}-headline-text`, 'props.headline')])]),
    when(`${prefix}-intro-if`, '!isEmpty(props.intro)', [el(`${prefix}-intro`, 'p', [show(`${prefix}-intro-text`, 'props.intro')])])
  ])
}
export function introProps(label: BuildContext['label']): ComponentInput['props'] {
  return {
    headline: { type: 'text', label: label({ en: 'Headline', nl: 'Kop' }) },
    intro: { type: 'text', label: label({ en: 'Intro', nl: 'Inleiding' }) }
  }
}
export function introStyles(prefix: string): Record<string, LocalStyle> {
  return {
    [`${prefix}-head`]: style({ ...stack('space-3'), 'max-width': rem(48) }),
    [`${prefix}-headline`]: style(heading('text-3xl')),
    [`${prefix}-intro`]: style({ color: v('color-muted'), 'font-size': v('text-lg') })
  }
}

/** An item's title, as a link to its own page when the source's items have one. */
export function itemLink(prefix: string, shape: SourceShape): TreeNode {
  const title = show(`${prefix}-title-text`, `item.${shape.title}`)
  return shape.paths ? el(`${prefix}-link`, 'a', [title], { href: bound('item.path') }) : title
}
