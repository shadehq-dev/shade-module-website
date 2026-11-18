import { messages, type PublishedForm, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { type StarterWords, t, bound, columns, el, kw, num, radius, show, sides, style, themeBorder, v, when, words } from '../../sdk/index.ts'
import type { Declarations, LocalStyle, StyleClass, StyleRule, StyleSheet } from '@shadestack/styles'
import type { JsonValue, Translated, TreeNode } from '@shadestack/tree'
import type { ComponentInput } from '../../shared/components.ts'

/** A starter's text: a key in the locale files of the plugin that gives the starter (`t('starters.hero.headline')`). */
export type Words = StarterWords

/** What a starter's build says its words with: one text per site language, and a label in the admin's language. */
export interface WordsResolver {
  say: (words: Words) => Translated
  label: (words: Words) => string
}

/**
 * Resolves starter words with the catalogue of `plugin` (the website for its own starters, the giving plugin for a
 * given one): `say` in each of `languages`, `label` in the admin's `locale`. The catalogue falls back as `messages` does
 * (the language, its primary code, the site's default, English), so a language with no file needs no code.
 */
export async function wordsResolver(ctx: ServiceContext, plugin: string, locale: string, languages: readonly string[]): Promise<WordsResolver> {
  const admin = await messages(ctx, locale, { plugin })
  const each = await Promise.all(languages.map(async language => [language, await messages(ctx, language, { plugin })] as const))
  return {
    say: words => Object.fromEntries(each.map(([language, found]) => [language, found.t(words.$t)])),
    label: words => admin.t(words.$t)
  }
}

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
      : { ...themeBorder(), 'border-top-color': kw('currentcolor'), 'border-right-color': kw('currentcolor'), 'border-bottom-color': kw('currentcolor'), 'border-left-color': kw('currentcolor'), 'color': kw('inherit') })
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

export function introProps(label: BuildContext['label']): ComponentInput['props'] {
  return {
    headline: { type: 'text', label: label(t('starters.intro.headline')) },
    intro: { type: 'text', label: label(t('starters.intro.intro')) }
  }
}
/** An item's title, as a link to its own page when the source's items have one. */
export function itemLink(prefix: string, shape: SourceShape): TreeNode {
  const title = show(`${prefix}-title-text`, `item.${shape.title}`)
  return shape.paths ? el(`${prefix}-link`, 'a', [title], { href: bound('item.path') }) : title
}
