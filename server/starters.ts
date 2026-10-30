import { pluginContributions, type DataSourceInfo, type PublishedForm } from '@shadestack/plugin-sdk/server'
import { parseFormula, type Expression } from '@shadestack/expressions'
import type { Declarations, LocalStyle, StyleClass, StyleRule, StyleSheet, StyleValue } from '@shadestack/styles'
import type { JsonValue, NodeTree, Translated, TreeNode } from '@shadestack/tree'
import type { ComponentInput } from '../shared/components'
import type { ContributedStarter, StarterInfo } from '../shared/starters'

/*
 * The starter components (editor plan C5b): the former blocks rebuilt from elements, as components an admin adds to the
 * library when they choose (Dimitri, 28 October 2026). Once added, a starter is an ordinary component: its tree,
 * properties, slots and variants change like any other's. Each brings its elements' own styles, reading the theme's
 * variables (`--color-primary`, `--space-4`), so it looks right on any theme; its variants' classes are named after it
 * (`hero-split`) and added to the site's styles with it, since a variant adds classes to the component's outer element.
 * An element's own styles beat its classes (decision 0015), so what a variant changes is never in the outer element's
 * own styles: the usual look is a default variant's class (`hero-centered`), and the others replace it.
 * Repeating items are components of their own in a slot (an FAQ holds FAQ questions); List and Cards loop over one
 * data source, chosen when they are added. C5c adds Search (a client island searching the site's index), Form (built
 * from a published form of the form builder, chosen when it is added, and sent to it) and the language switcher (the
 * page in each language, `page.languages`).
 */

/** Words in the two languages SHADE's admin speaks; a site's other languages take the English. */
interface Words { en: string, nl: string }

/** What a starter's build gets: the site's languages, its breakpoints, for List and Cards their data source, for Form its form. */
interface BuildContext {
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
interface SourceShape {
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

interface Starter {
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

/** A formula as the tree stores it. Starters' formulas are fixed, so one that doesn't parse is a bug here. */
function fx(formula: string): Expression {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`Starter formula "${formula}": ${parsed.problem.message}`)
  return parsed.expression
}
const bound = (formula: string) => ({ kind: 'binding' as const, expression: fx(formula) })
const literal = <T>(value: T) => ({ kind: 'literal' as const, value })

const el = (id: string, tag: string, children: TreeNode[] = [], attributes?: Record<string, unknown>): TreeNode =>
  ({ id, type: 'element', tag, ...(attributes ? { attributes } : {}), children }) as TreeNode
const show = (id: string, formula: string): TreeNode => ({ id, type: 'text', value: bound(formula) }) as TreeNode
const words = (id: string, value: Translated): TreeNode => ({ id, type: 'text', value: literal(value) }) as TreeNode
/** `then` only when `formula` holds. */
const when = (id: string, formula: string, then: TreeNode[]): TreeNode => ({ id, type: 'if', condition: bound(formula), then }) as TreeNode
const slot = (id: string, name: string, fallback: TreeNode[]): TreeNode => ({ id, type: 'slot', name, fallback }) as TreeNode
const use = (id: string, component: string, props: Record<string, unknown>): TreeNode =>
  ({ id, type: 'component', component, props: Object.fromEntries(Object.entries(props).map(([name, value]) => [name, literal(value)])) }) as TreeNode
const tree = (...nodes: TreeNode[]): NodeTree => ({ version: 2, nodes } as NodeTree)
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

// Style values.
const v = (name: string): StyleValue => ({ kind: 'var', name })
const kw = (value: string): StyleValue => ({ kind: 'keyword', value })
const rem = (value: number): StyleValue => ({ kind: 'length', value, unit: 'rem' })
const px = (value: number): StyleValue => ({ kind: 'length', value, unit: 'px' })
const ch = (value: number): StyleValue => ({ kind: 'length', value, unit: 'ch' })
const pct = (value: number): StyleValue => ({ kind: 'length', value, unit: '%' })
const num = (value: number): StyleValue => ({ kind: 'number', value })
const fr = { kind: 'length', value: 1, unit: 'fr' } as const
/** `repeat(auto-fit, minmax(<min>rem, 1fr))`: as many columns as fit, none narrower than `min`. */
const fit = (min: number): StyleValue => ({ kind: 'tracks', repeat: 'auto-fit', tracks: [{ kind: 'minmax', min: { kind: 'length', value: min, unit: 'rem' }, max: fr }] })
const columns = (count: number): StyleValue => ({ kind: 'tracks', repeat: count, tracks: [fr] })

const style = (declarations: Declarations, ...more: StyleRule[]): LocalStyle => ({ rules: [{ declarations }, ...more] })
const sides = (prefix: 'padding' | 'margin', block: StyleValue, inline: StyleValue = block): Declarations =>
  ({ [`${prefix}-top`]: block, [`${prefix}-bottom`]: block, [`${prefix}-left`]: inline, [`${prefix}-right`]: inline })
const radius = (value: StyleValue): Declarations =>
  ({ 'border-top-left-radius': value, 'border-top-right-radius': value, 'border-bottom-right-radius': value, 'border-bottom-left-radius': value })
const border = (bottomOnly = false): Declarations => Object.fromEntries((bottomOnly ? ['bottom'] : ['top', 'right', 'bottom', 'left']).flatMap(side => [
  [`border-${side}-width`, px(1)], [`border-${side}-style`, kw('solid')], [`border-${side}-color`, v('color-border')]
]))
const stack = (gap: string): Declarations => ({ 'display': kw('grid'), 'row-gap': v(gap), 'column-gap': v(gap) })
const heading = (size: string): Declarations => ({ 'font-family': v('font-heading'), 'font-size': v(size), 'line-height': num(1.15), 'text-wrap': kw('balance') })
const klass = (id: string, name: string, declarations: Declarations, ...more: StyleRule[]): StyleClass => ({ id, name, rules: [{ declarations }, ...more] })

/** A button-like link, shown when its label is filled in: `primary` on the theme's colour, else outlined. */
function button(id: string, label: string, link: string, primary: boolean, local: Record<string, LocalStyle>): TreeNode {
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
function gridRules(count: number, sheet: BuildContext['sheet']): StyleRule[] {
  const widths = [...sheet.breakpoints].sort((a, b) => a.width - b.width)
  const wide: Declarations = { 'grid-template-columns': columns(count) }
  const narrow: Declarations = { 'grid-template-columns': columns(1) }
  if (!widths.length) return [{ declarations: wide }]
  return sheet.base === 'desktop-first'
    ? [{ declarations: wide }, { breakpoint: widths[0]!.id, declarations: narrow }]
    : [{ declarations: narrow }, { breakpoint: widths[widths.length - 1]!.id, declarations: wide }]
}

// ─── the starters ────────────────────────────────────────────────────────────────────────────────────────────────

const text = (label: string, extra: { required?: boolean } = {}) => ({ type: 'text' as const, label, ...extra })

/** What a status text shows for `status`, in an output (a live region): `sendForm`'s outcomes. */
function statusTexts(prefix: string, texts: Record<string, Translated>): TreeNode[] {
  return Object.entries(texts).map(([status, value]) => when(`${prefix}-${status}`, `state.status == '${status}'`, [words(`${prefix}-${status}-text`, value)]))
}

const STARTERS: readonly Starter[] = [
  {
    name: 'section',
    label: { en: 'Section', nl: 'Sectie' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Section', nl: 'Sectie' }),
        tree: tree(el('section-root', 'section', [slot('section-content', 'content', [el('section-empty', 'p', [words('section-empty-text', say({ en: 'Add content here.', nl: 'Voeg hier inhoud toe.' }))])])])),
        props: {},
        slots: { content: { label: label({ en: 'Content', nl: 'Inhoud' }) } },
        variants: { surface: { label: label({ en: 'On a surface', nl: 'Op een vlak' }), classes: ['section-surface'] } },
        defaults: {}
      },
      local: { 'section-root': style({ ...stack('space-6'), ...sides('padding', v('space-12'), v('space-4')), 'max-width': v('container'), 'margin-left': kw('auto'), 'margin-right': kw('auto') }) },
      classes: [klass('section-surface', 'Section on a surface', { 'background-color': v('color-surface'), ...radius(v('radius')) })]
    })
  },
  {
    name: 'spacer',
    label: { en: 'Spacer', nl: 'Witruimte' },
    build: ({ label }) => ({
      input: {
        label: label({ en: 'Spacer', nl: 'Witruimte' }),
        tree: tree(el('spacer-root', 'div', [], { 'aria-hidden': literal('true') })),
        props: {},
        slots: {},
        variants: {
          small: { label: label({ en: 'Small', nl: 'Klein' }), classes: ['spacer-small'] },
          medium: { label: label({ en: 'Medium', nl: 'Middel' }), classes: ['spacer-medium'] },
          large: { label: label({ en: 'Large', nl: 'Groot' }), classes: ['spacer-large'] }
        },
        defaultVariant: 'medium',
        defaults: {}
      },
      local: {},
      classes: [klass('spacer-small', 'Spacer small', { height: v('space-6') }), klass('spacer-medium', 'Spacer medium', { height: v('space-12') }), klass('spacer-large', 'Spacer large', { height: v('space-24') })]
    })
  },
  {
    name: 'columns',
    label: { en: 'Columns', nl: 'Kolommen' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Columns', nl: 'Kolommen' }),
        tree: tree(el('columns-root', 'div', [slot('columns-content', 'columns', [
          el('columns-first', 'p', [words('columns-first-text', say({ en: 'The first column.', nl: 'De eerste kolom.' }))]),
          el('columns-second', 'p', [words('columns-second-text', say({ en: 'The second column.', nl: 'De tweede kolom.' }))])
        ])])),
        props: {},
        slots: { columns: { label: label({ en: 'Columns: each element is one', nl: 'Kolommen: elk element is er één' }) } },
        variants: { centered: { label: label({ en: 'Centred vertically', nl: 'Verticaal gecentreerd' }), classes: ['columns-centered'] } },
        defaults: {}
      },
      local: { 'columns-root': style({ ...stack('space-6'), 'grid-template-columns': fit(16) }) },
      classes: [klass('columns-centered', 'Columns centred', { 'align-items': kw('center') })]
    })
  },
  {
    name: 'grid',
    label: { en: 'Grid', nl: 'Raster' },
    build: ({ say, label, sheet }) => ({
      input: {
        label: label({ en: 'Grid', nl: 'Raster' }),
        tree: tree(el('grid-root', 'div', [slot('grid-content', 'items', [1, 2, 3].map(n =>
          el(`grid-item-${n}`, 'p', [words(`grid-item-${n}-text`, say({ en: `Item ${n}`, nl: `Onderdeel ${n}` }))])))])),
        props: {},
        slots: { items: { label: label({ en: 'Items', nl: 'Onderdelen' }) } },
        variants: {
          two: { label: label({ en: 'Two per row', nl: 'Twee per rij' }), classes: ['grid-two'] },
          three: { label: label({ en: 'Three per row', nl: 'Drie per rij' }), classes: ['grid-three'] },
          four: { label: label({ en: 'Four per row', nl: 'Vier per rij' }), classes: ['grid-four'] }
        },
        defaultVariant: 'three',
        defaults: {}
      },
      local: { 'grid-root': style(stack('space-6')) },
      classes: [
        { id: 'grid-two', name: 'Grid two per row', rules: gridRules(2, sheet) },
        { id: 'grid-three', name: 'Grid three per row', rules: gridRules(3, sheet) },
        { id: 'grid-four', name: 'Grid four per row', rules: gridRules(4, sheet) }
      ]
    })
  },
  {
    name: 'text',
    label: { en: 'Text', nl: 'Tekst' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Text', nl: 'Tekst' }),
        tree: tree(el('text-root', 'div', [show('text-content', 'props.content')])),
        props: { content: { type: 'richtext', label: label({ en: 'Text', nl: 'Tekst' }) } },
        slots: {},
        variants: {
          narrow: { label: label({ en: 'Reading width', nl: 'Leesbreedte' }), classes: ['text-narrow'] },
          boxed: { label: label({ en: 'Reading width, boxed', nl: 'Leesbreedte, in een vlak' }), classes: ['text-narrow', 'text-boxed'] },
          wide: { label: label({ en: 'Full width', nl: 'Volle breedte' }) }
        },
        defaultVariant: 'narrow',
        defaults: { content: sayDoc(say, { en: 'Write your text here.', nl: 'Schrijf hier je tekst.' }) }
      },
      local: { 'text-root': style({ 'line-height': num(1.7) }) },
      classes: [
        klass('text-narrow', 'Text at reading width', { 'max-width': ch(65), 'margin-left': kw('auto'), 'margin-right': kw('auto') }),
        klass('text-boxed', 'Text boxed', { 'background-color': v('color-surface'), ...sides('padding', v('space-6')), ...radius(v('radius')) })
      ]
    })
  },
  {
    name: 'hero',
    label: { en: 'Hero', nl: 'Opening' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {
        'hero-root': style({ ...stack('space-8'), ...sides('padding', v('space-16'), v('space-4')), 'align-items': kw('center') }),
        'hero-text': style({ ...stack('space-4'), 'max-width': rem(48), 'justify-content': kw('inherit') }),
        'hero-eyebrow': style({ 'color': v('color-primary'), 'font-size': v('text-sm'), 'font-weight': num(600), 'text-transform': kw('uppercase'), 'letter-spacing': { kind: 'length', value: 0.08, unit: 'em' } }),
        'hero-title': style(heading('text-5xl')),
        'hero-subtitle': style({ 'color': v('color-muted'), 'font-size': v('text-lg') }),
        'hero-actions': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'row-gap': v('space-3'), 'column-gap': v('space-3'), 'justify-content': kw('inherit') }),
        'hero-image': style({ 'width': pct(100), 'aspect-ratio': { kind: 'ratio', width: 4, height: 3 }, 'object-fit': kw('cover'), ...radius(v('radius')) })
      }
      return {
        input: {
          label: label({ en: 'Hero', nl: 'Opening' }),
          tree: tree(el('hero-root', 'section', [
            el('hero-text', 'div', [
              when('hero-eyebrow-if', '!isEmpty(props.eyebrow)', [el('hero-eyebrow', 'p', [show('hero-eyebrow-text', 'props.eyebrow')])]),
              el('hero-title', 'h1', [show('hero-title-text', 'props.headline')]),
              when('hero-subtitle-if', '!isEmpty(props.subheadline)', [el('hero-subtitle', 'p', [show('hero-subtitle-text', 'props.subheadline')])]),
              el('hero-actions', 'div', [
                button('hero-primary', 'primaryLabel', 'primaryLink', true, local),
                button('hero-secondary', 'secondaryLabel', 'secondaryLink', false, local)
              ])
            ]),
            when('hero-image-if', '!isEmpty(props.image)', [el('hero-image', 'img', [], { src: bound('props.image'), alt: bound('props.imageAlt') })])
          ])),
          props: {
            eyebrow: text(label({ en: 'Text above the headline', nl: 'Tekst boven de kop' })),
            headline: text(label({ en: 'Headline', nl: 'Kop' }), { required: true }),
            subheadline: text(label({ en: 'Text below the headline', nl: 'Tekst onder de kop' })),
            image: { type: 'image', label: label({ en: 'Image', nl: 'Afbeelding' }) },
            imageAlt: text(label({ en: 'What the image shows', nl: 'Wat de afbeelding laat zien' })),
            primaryLabel: text(label({ en: 'Button', nl: 'Knop' })),
            primaryLink: { type: 'link', label: label({ en: 'Button link', nl: 'Link van de knop' }) },
            secondaryLabel: text(label({ en: 'Second button', nl: 'Tweede knop' })),
            secondaryLink: { type: 'link', label: label({ en: 'Second button link', nl: 'Link van de tweede knop' }) }
          },
          slots: {},
          variants: {
            centered: { label: label({ en: 'Centred, image below', nl: 'Gecentreerd, afbeelding eronder' }), classes: ['hero-centered'] },
            split: { label: label({ en: 'Text left, image right', nl: 'Tekst links, afbeelding rechts' }), classes: ['hero-split'] }
          },
          defaultVariant: 'centered',
          // Until someone describes it, the image is decorative: an empty alt text.
          defaults: { headline: say({ en: 'A headline that says what you do', nl: 'Een kop die zegt wat je doet' }), imageAlt: say({ en: '', nl: '' }), primaryLabel: say({ en: 'Get in touch', nl: 'Neem contact op' }), primaryLink: { kind: 'url', url: '/contact' } }
        },
        local,
        classes: [
          klass('hero-centered', 'Hero centred', { 'justify-content': kw('center'), 'justify-items': kw('center'), 'text-align': kw('center') }),
          klass('hero-split', 'Hero split', { 'grid-template-columns': fit(20), 'justify-content': kw('start'), 'text-align': kw('start') })
        ]
      }
    }
  },
  {
    name: 'call-to-action',
    label: { en: 'Call to action', nl: 'Oproep' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {
        'cta-root': style({ 'row-gap': v('space-4'), 'column-gap': v('space-4'), ...sides('padding', v('space-12'), v('space-8')) }),
        'cta-title': style(heading('text-3xl')),
        'cta-body': style({ 'max-width': rem(40) }),
        'cta-actions': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'row-gap': v('space-3'), 'column-gap': v('space-3') })
      }
      return {
        input: {
          label: label({ en: 'Call to action', nl: 'Oproep' }),
          tree: tree(el('cta-root', 'section', [
            el('cta-title', 'h2', [show('cta-title-text', 'props.headline')]),
            when('cta-body-if', '!isEmpty(props.body)', [el('cta-body', 'p', [show('cta-body-text', 'props.body')])]),
            el('cta-actions', 'div', [
              button('cta-primary', 'primaryLabel', 'primaryLink', true, local),
              button('cta-secondary', 'secondaryLabel', 'secondaryLink', false, local)
            ])
          ])),
          props: {
            headline: text(label({ en: 'Headline', nl: 'Kop' }), { required: true }),
            body: text(label({ en: 'Text', nl: 'Tekst' })),
            primaryLabel: text(label({ en: 'Button', nl: 'Knop' })),
            primaryLink: { type: 'link', label: label({ en: 'Button link', nl: 'Link van de knop' }) },
            secondaryLabel: text(label({ en: 'Second button', nl: 'Tweede knop' })),
            secondaryLink: { type: 'link', label: label({ en: 'Second button link', nl: 'Link van de tweede knop' }) }
          },
          slots: {},
          variants: {
            card: { label: label({ en: 'Card', nl: 'Kaart' }), classes: ['cta-card'] },
            banner: { label: label({ en: 'Banner', nl: 'Banier' }), classes: ['cta-banner'] },
            inline: { label: label({ en: 'On one row', nl: 'Op één rij' }), classes: ['cta-inline'] }
          },
          defaultVariant: 'card',
          defaults: { headline: say({ en: 'Ready to start?', nl: 'Klaar om te beginnen?' }), primaryLabel: say({ en: 'Get in touch', nl: 'Neem contact op' }), primaryLink: { kind: 'url', url: '/contact' } }
        },
        local,
        classes: [
          klass('cta-card', 'Call to action card', { 'display': kw('grid'), 'justify-items': kw('center'), 'text-align': kw('center'), 'background-color': v('color-surface'), ...radius(v('radius')) }),
          klass('cta-banner', 'Call to action banner', { 'display': kw('grid'), 'justify-items': kw('center'), 'text-align': kw('center'), 'background-color': v('color-text'), 'color': v('color-background') }),
          klass('cta-inline', 'Call to action on one row', { 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'justify-content': kw('space-between'), 'background-color': v('color-surface'), ...radius(v('radius')) })
        ]
      }
    }
  },
  {
    name: 'feature-item',
    label: { en: 'Feature', nl: 'Kenmerk' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Feature', nl: 'Kenmerk' }),
        tree: tree(el('feature-item-root', 'article', [
          when('feature-item-image-if', '!isEmpty(props.image)', [el('feature-item-image', 'img', [], { src: bound('props.image'), alt: literal(say({ en: '', nl: '' })) })]),
          el('feature-item-title', 'h3', [show('feature-item-title-text', 'props.title')]),
          when('feature-item-text-if', '!isEmpty(props.text)', [el('feature-item-text', 'p', [show('feature-item-text-text', 'props.text')])])
        ])),
        props: {
          title: text(label({ en: 'Title', nl: 'Titel' }), { required: true }),
          text: text(label({ en: 'Text', nl: 'Tekst' })),
          image: { type: 'image', label: label({ en: 'Image (decorative)', nl: 'Afbeelding (sier)' }) }
        },
        slots: {},
        variants: {},
        defaults: { title: say({ en: 'A feature', nl: 'Een kenmerk' }) }
      },
      local: {
        'feature-item-root': style({ ...stack('space-2'), 'align-content': kw('start') }),
        'feature-item-image': style({ 'width': rem(3), 'height': rem(3), 'object-fit': kw('contain') }),
        'feature-item-title': style(heading('text-xl')),
        'feature-item-text': style({ color: v('color-muted') })
      },
      classes: []
    })
  },
  {
    name: 'features',
    label: { en: 'Features', nl: 'Kenmerken' },
    requires: ['feature-item'],
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Features', nl: 'Kenmerken' }),
        tree: tree(el('features-root', 'section', [
          intro('features'),
          el('features-items', 'div', [slot('features-slot', 'features', [1, 2, 3].map(n =>
            use(`features-item-${n}`, 'feature-item', { title: say({ en: `Feature ${n}`, nl: `Kenmerk ${n}` }), text: say({ en: 'Say in one sentence what it does for your visitor.', nl: 'Zeg in één zin wat het je bezoeker oplevert.' }) })))])
        ])),
        props: introProps(label),
        slots: { features: { label: label({ en: 'Features', nl: 'Kenmerken' }), allow: ['feature-item'] } },
        variants: {},
        defaults: { headline: say({ en: 'What we offer', nl: 'Wat we bieden' }) }
      },
      local: {
        ...introStyles('features'),
        'features-root': style({ ...stack('space-8'), ...sides('padding', v('space-12'), v('space-4')) }),
        'features-items': style({ ...stack('space-8'), 'grid-template-columns': fit(14) })
      },
      classes: []
    })
  },
  {
    name: 'faq-item',
    label: { en: 'Question', nl: 'Vraag' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Question', nl: 'Vraag' }),
        tree: tree(el('faq-item-root', 'details', [
          el('faq-item-question', 'summary', [show('faq-item-question-text', 'props.question')]),
          el('faq-item-answer', 'div', [show('faq-item-answer-text', 'props.answer')])
        ])),
        props: {
          question: text(label({ en: 'Question', nl: 'Vraag' }), { required: true }),
          answer: { type: 'richtext', label: label({ en: 'Answer', nl: 'Antwoord' }) }
        },
        slots: {},
        variants: {},
        defaults: { question: say({ en: 'A question visitors ask', nl: 'Een vraag die bezoekers stellen' }), answer: sayDoc(say, { en: 'The answer.', nl: 'Het antwoord.' }) }
      },
      local: {
        'faq-item-root': style({ ...border(true), ...sides('padding', v('space-3'), px(0)) }),
        'faq-item-question': style({ 'font-weight': num(600), 'cursor': kw('pointer') }),
        'faq-item-answer': style({ 'padding-top': v('space-2'), 'color': v('color-muted') })
      },
      classes: []
    })
  },
  {
    name: 'faq',
    label: { en: 'FAQ', nl: 'Veelgestelde vragen' },
    requires: ['faq-item'],
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'FAQ', nl: 'Veelgestelde vragen' }),
        tree: tree(el('faq-root', 'section', [
          intro('faq'),
          el('faq-items', 'div', [slot('faq-slot', 'questions', [
            use('faq-question-1', 'faq-item', { question: say({ en: 'How do I get in touch?', nl: 'Hoe neem ik contact op?' }), answer: sayDoc(say, { en: 'Through the contact page.', nl: 'Via de contactpagina.' }) }),
            use('faq-question-2', 'faq-item', { question: say({ en: 'How soon do I hear back?', nl: 'Hoe snel hoor ik iets?' }), answer: sayDoc(say, { en: 'Within two working days.', nl: 'Binnen twee werkdagen.' }) })
          ])])
        ])),
        props: introProps(label),
        slots: { questions: { label: label({ en: 'Questions', nl: 'Vragen' }), allow: ['faq-item'] } },
        variants: { 'two-columns': { label: label({ en: 'Headline beside the questions', nl: 'Kop naast de vragen' }), classes: ['faq-two-columns'] } },
        defaults: { headline: say({ en: 'Frequently asked questions', nl: 'Veelgestelde vragen' }) }
      },
      local: {
        ...introStyles('faq'),
        'faq-root': style({ ...stack('space-8'), ...sides('padding', v('space-12'), v('space-4')) }),
        'faq-items': style({ display: kw('grid') })
      },
      classes: [klass('faq-two-columns', 'FAQ headline beside the questions', { 'grid-template-columns': fit(18), 'align-items': kw('start') })]
    })
  },
  {
    name: 'download',
    label: { en: 'Download', nl: 'Download' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Download', nl: 'Download' }),
        tree: tree(el('download-root', 'div', [
          el('download-text', 'div', [
            el('download-title', 'p', [show('download-title-text', 'props.title')]),
            when('download-description-if', '!isEmpty(props.description)', [el('download-description', 'p', [show('download-description-text', 'props.description')])])
          ]),
          el('download-link', 'a', [show('download-link-text', 'props.label')], { 'href': bound('props.file'), 'download': literal(true) })
        ])),
        props: {
          file: { type: 'link', label: label({ en: 'The file (its address)', nl: 'Het bestand (het adres)' }), required: true },
          title: text(label({ en: 'Title', nl: 'Titel' }), { required: true }),
          description: text(label({ en: 'Description', nl: 'Omschrijving' })),
          label: text(label({ en: 'Link text', nl: 'Tekst van de link' }))
        },
        slots: {},
        variants: {
          framed: { label: label({ en: 'In a frame', nl: 'In een kader' }), classes: ['download-framed'] },
          plain: { label: label({ en: 'Without a frame', nl: 'Zonder kader' }) }
        },
        defaultVariant: 'framed',
        defaults: { label: say({ en: 'Download', nl: 'Downloaden' }) }
      },
      local: {
        'download-root': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'row-gap': v('space-4'), 'column-gap': v('space-4') }),
        'download-text': style({ ...stack('space-1'), 'flex-grow': num(1) }),
        'download-title': style({ 'font-weight': num(600) }),
        'download-description': style({ 'color': v('color-muted'), 'font-size': v('text-sm') }),
        'download-link': style({ 'font-weight': num(600), 'color': v('color-primary') })
      },
      classes: [klass('download-framed', 'Download in a frame', { ...sides('padding', v('space-4')), ...border(), ...radius(v('radius')) })]
    })
  },
  {
    name: 'list',
    label: { en: 'List', nl: 'Lijst' },
    source: true,
    build: ({ say, label, source }) => {
      const item = itemLink('list', source!)
      return {
        input: {
          label: `${label({ en: 'List', nl: 'Lijst' })}: ${source!.label}`,
          tree: tree(el('list-root', 'ul', [{
            id: 'list-each',
            type: 'each',
            source: bound('props.items'),
            item: 'item',
            key: fx('item.id'),
            children: [el('list-item', 'li', [item])],
            empty: [el('list-empty', 'li', [show('list-empty-text', 'props.empty')])]
          } as TreeNode])),
          props: {
            items: { type: 'source', source: source!.name, label: label({ en: 'Which items, and how many', nl: 'Welke onderdelen, en hoeveel' }) },
            empty: text(label({ en: 'Text when there are none', nl: 'Tekst als er geen zijn' }))
          },
          slots: {},
          variants: { grid: { label: label({ en: 'Side by side', nl: 'Naast elkaar' }), classes: ['list-grid'] } },
          defaults: { items: { source: source!.name }, empty: say({ en: 'Nothing here yet.', nl: 'Nog niets te zien.' }) }
        },
        local: { 'list-root': style({ 'display': kw('grid'), 'row-gap': v('space-2'), 'padding-left': px(0), 'list-style-type': kw('none') }) },
        classes: [klass('list-grid', 'List side by side', { 'grid-template-columns': fit(16), 'column-gap': v('space-6') })]
      }
    }
  },
  {
    name: 'cards',
    label: { en: 'Cards', nl: 'Kaarten' },
    source: true,
    build: ({ say, label, source }) => {
      const shape = source!
      return {
        input: {
          label: `${label({ en: 'Cards', nl: 'Kaarten' })}: ${shape.label}`,
          tree: tree(el('cards-root', 'div', [{
            id: 'cards-each',
            type: 'each',
            source: bound('props.items'),
            item: 'item',
            key: fx('item.id'),
            children: [el('cards-card', 'article', [
              ...(shape.image ? [when('cards-image-if', `!isEmpty(item.${shape.image})`, [el('cards-image', 'img', [], { src: bound(`item.${shape.image}`), alt: literal(say({ en: '', nl: '' })) })])] : []),
              el('cards-title', 'h3', [itemLink('cards', shape)]),
              ...(shape.text ? [when('cards-text-if', `!isEmpty(item.${shape.text.name})`, [el('cards-text', shape.text.rich ? 'div' : 'p', [show('cards-text-text', `item.${shape.text.name}`)])])] : [])
            ])],
            empty: [el('cards-empty', 'p', [show('cards-empty-text', 'props.empty')])]
          } as TreeNode])),
          props: {
            items: { type: 'source', source: shape.name, label: label({ en: 'Which items, and how many', nl: 'Welke onderdelen, en hoeveel' }) },
            empty: text(label({ en: 'Text when there are none', nl: 'Tekst als er geen zijn' }))
          },
          slots: {},
          variants: {},
          defaults: { items: { source: shape.name }, empty: say({ en: 'Nothing here yet.', nl: 'Nog niets te zien.' }) }
        },
        local: {
          'cards-root': style({ ...stack('space-6'), 'grid-template-columns': fit(16) }),
          'cards-card': style({ ...stack('space-2'), 'align-content': kw('start'), ...sides('padding', v('space-4')), 'background-color': v('color-surface'), ...radius(v('radius')) }),
          'cards-image': style({ 'width': pct(100), 'aspect-ratio': { kind: 'ratio', width: 16, height: 9 }, 'object-fit': kw('cover'), ...radius(v('radius')) }),
          'cards-title': style(heading('text-xl')),
          ...(shape.text ? { 'cards-text': style({ color: v('color-muted') }) } : {})
        },
        classes: []
      }
    }
  },
  {
    name: 'account',
    label: { en: 'Account', nl: 'Account' },
    build: ({ say, label }) => {
      const row: Declarations = { 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'justify-content': kw('space-between'), 'row-gap': v('space-3'), 'column-gap': v('space-3') }
      return {
        input: {
          label: label({ en: 'Account', nl: 'Account' }),
          tree: tree(el('account-root', 'div', [{
            id: 'account-island',
            type: 'island',
            render: 'server',
            children: [{
              id: 'account-if',
              type: 'if',
              condition: bound('visitor.signedIn'),
              then: [el('account-in', 'div', [
                el('account-greeting', 'p', [show('account-greeting-text', 'props.greeting + \' \' + (visitor.name ?? \'\')')]),
                el('account-link', 'a', [show('account-link-text', 'props.accountLabel')], { href: bound('props.account') })
              ])],
              else: [el('account-out', 'div', [
                el('account-invite', 'p', [show('account-invite-text', 'props.signedOut')]),
                el('account-sign-in', 'a', [show('account-sign-in-text', 'props.signInLabel')], { href: bound('props.account') })
              ])]
            } as TreeNode]
          } as TreeNode])),
          props: {
            greeting: text(label({ en: 'Greeting before their name', nl: 'Begroeting voor de naam' }), { required: true }),
            accountLabel: text(label({ en: 'Link to the account', nl: 'Link naar het account' }), { required: true }),
            signedOut: text(label({ en: 'Text for everyone else', nl: 'Tekst voor iedereen anders' }), { required: true }),
            signInLabel: text(label({ en: 'Link to sign in', nl: 'Link om in te loggen' }), { required: true }),
            account: { type: 'link', label: label({ en: 'The account page', nl: 'De accountpagina' }) }
          },
          slots: {},
          variants: {},
          defaults: {
            greeting: say({ en: 'Welcome back,', nl: 'Welkom terug,' }),
            accountLabel: say({ en: 'My account', nl: 'Mijn account' }),
            signedOut: say({ en: 'Have an account? Sign in to see your details.', nl: 'Heb je een account? Log in om je gegevens te zien.' }),
            signInLabel: say({ en: 'Sign in', nl: 'Inloggen' }),
            account: { kind: 'url', url: '/account' }
          }
        },
        local: {
          'account-root': style({ ...sides('padding', v('space-3'), v('space-4')), 'background-color': v('color-surface'), ...radius(v('radius')) }),
          'account-in': style(row),
          'account-out': style(row),
          'account-link': style({ 'font-weight': num(600), 'color': v('color-primary') }),
          'account-sign-in': style({ 'font-weight': num(600), 'color': v('color-primary') })
        },
        classes: []
      }
    }
  },
  {
    name: 'search',
    label: { en: 'Search', nl: 'Zoeken' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Search', nl: 'Zoeken' }),
        tree: tree({
          id: 'search-island',
          type: 'island',
          render: 'client',
          state: {
            query: { type: 'text', initial: literal('') },
            results: { type: 'list', items: 'searchResult', initial: literal([]) },
            searched: { type: 'boolean', initial: literal(false) }
          },
          children: [el('search-root', 'search', [
            {
              ...el('search-form', 'form', [
                el('search-label', 'label', [
                  el('search-label-words', 'span', [show('search-label-text', 'props.label')]),
                  { ...el('search-input', 'input', [], { type: literal('search'), name: literal('q'), autocomplete: literal('off') }), events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: fx('event.value') }] }] } as TreeNode
                ]),
                el('search-button', 'button', [show('search-button-text', 'props.buttonLabel')], { type: literal('submit') })
              ]),
              events: [{ on: 'submit', actions: [{ action: 'searchSite', query: fx('state.query'), results: 'results' }, { action: 'setState', state: 'searched', value: fx('true') }] }]
            } as TreeNode,
            el('search-status', 'output', [when('search-status-if', 'state.searched', [show('search-status-text', 'isEmpty(state.results) ? props.noResults : formatNumber(length(state.results)) + \' \' + props.found')])]),
            el('search-results', 'ol', [{
              id: 'search-each',
              type: 'each',
              source: bound('state.results'),
              item: 'result',
              key: fx('result.url'),
              children: [el('search-result', 'li', [
                el('search-result-link', 'a', [show('search-result-title', 'result.title')], { href: bound('result.url') }),
                el('search-result-excerpt', 'p', [show('search-result-excerpt-text', 'result.excerpt')])
              ])]
            } as TreeNode])
          ])]
        } as TreeNode),
        props: {
          label: text(label({ en: 'Label of the search box', nl: 'Label van het zoekveld' }), { required: true }),
          buttonLabel: text(label({ en: 'Button', nl: 'Knop' }), { required: true }),
          found: text(label({ en: 'After the number of results', nl: 'Na het aantal resultaten' }), { required: true }),
          noResults: text(label({ en: 'When nothing is found', nl: 'Als er niets is gevonden' }), { required: true })
        },
        slots: {},
        variants: {},
        defaults: {
          label: say({ en: 'Search this site', nl: 'Zoek op deze site' }),
          buttonLabel: say({ en: 'Search', nl: 'Zoeken' }),
          found: say({ en: 'found', nl: 'gevonden' }),
          noResults: say({ en: 'Nothing found. Try other words.', nl: 'Niets gevonden. Probeer andere woorden.' })
        }
      },
      local: {
        'search-root': style(stack('space-4')),
        'search-form': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('end'), 'row-gap': v('space-2'), 'column-gap': v('space-2') }),
        'search-label': style({ ...stack('space-1'), 'flex-grow': num(1) }),
        'search-input': style({ ...sides('padding', v('space-2'), v('space-3')), ...border(), ...radius(v('radius')), 'font-size': v('text-base') }),
        'search-button': style({ ...sides('padding', v('space-2'), v('space-4')), ...radius(v('radius')), 'background-color': v('color-primary'), 'color': v('color-primary-contrast'), 'font-weight': num(600) }),
        'search-status': style({ color: v('color-muted') }),
        'search-results': style({ ...stack('space-4'), ...sides('padding', px(0)), 'list-style-type': kw('none') }),
        'search-result': style(stack('space-1')),
        'search-result-link': style({ 'font-weight': num(600), 'color': v('color-primary') }),
        'search-result-excerpt': style({ color: v('color-muted') })
      },
      classes: []
    })
  },
  {
    name: 'form',
    label: { en: 'Form', nl: 'Formulier' },
    form: true,
    build: ({ say, label, form }) => {
      const shape = form!
      const types = { text: 'text', email: 'email', phone: 'tel', number: 'text', date: 'date' } as const
      const autocomplete: Partial<Record<string, string>> = { email: 'email', phone: 'tel' }
      const local: Record<string, LocalStyle> = {}
      const control = (field: FormShape['fields'][number], id: string): TreeNode => {
        const own = { name: literal(field.name), ...(field.required ? { required: literal(true) } : {}) }
        if (field.type === 'textarea') return el(id, 'textarea', [], { ...own, rows: literal(5), maxlength: literal(10_000) })
        if (field.type === 'select') {
          return el(id, 'select', [
            el(`${id}-none`, 'option', [words(`${id}-none-text`, say({ en: 'Choose…', nl: 'Kies…' }))], { value: literal('') }),
            ...field.options.map((option, at) => el(`${id}-${at}`, 'option', [words(`${id}-${at}-text`, option.label)], { value: literal(option.value) }))
          ], own)
        }
        const type = types[field.type as keyof typeof types] ?? 'text'
        return el(id, 'input', [], { ...own, type: literal(type), ...(field.type === 'date' ? {} : { maxlength: literal(500) }), ...(autocomplete[field.type] ? { autocomplete: literal(autocomplete[field.type]) } : {}) })
      }
      const fields = shape.fields.map((field, at): TreeNode => {
        const id = `form-field-${at}`
        const help = field.help ? [el(`${id}-help`, 'small', [words(`${id}-help-text`, field.help)])] : []
        if (field.type === 'checkbox') {
          local[id] = style({ 'display': kw('flex'), 'align-items': kw('start'), 'column-gap': v('space-2') })
          return el(id, 'label', [el(`${id}-control`, 'input', [], { type: literal('checkbox'), name: literal(field.name), ...(field.required ? { required: literal(true) } : {}) }), el(`${id}-words`, 'span', [words(`${id}-text`, field.label), ...help])])
        }
        local[id] = style(stack('space-1'))
        local[`${id}-control`] = style({ ...sides('padding', v('space-2'), v('space-3')), ...border(), ...radius(v('radius')), 'font-size': v('text-base') })
        return el(id, 'label', [el(`${id}-words`, 'span', [words(`${id}-text`, field.label)]), control(field, `${id}-control`), ...help])
      })
      return {
        input: {
          label: `${label({ en: 'Form', nl: 'Formulier' })}: ${shape.title}`,
          tree: tree({
            id: 'form-island',
            type: 'island',
            render: 'client',
            state: { status: { type: 'text', initial: literal('') } },
            children: [el('form-root', 'div', [
              intro('form'),
              {
                ...el('form-form', 'form', [
                  ...fields,
                  // People leave it empty; what a bot fills in is dropped quietly (core's `submitForm`).
                  el('form-honeypot', 'div', [el('form-honeypot-label', 'label', [words('form-honeypot-text', say({ en: 'Website', nl: 'Website' })), el('form-honeypot-control', 'input', [], { name: literal('website'), tabindex: literal(-1), autocomplete: literal('off') })])]),
                  ...(shape.consent ? [el('form-consent', 'label', [el('form-consent-control', 'input', [], { type: literal('checkbox'), name: literal('consent'), required: literal(true) }), el('form-consent-words', 'span', [words('form-consent-text', shape.consent)])])] : []),
                  el('form-submit', 'button', [words('form-submit-text', shape.submit)], { type: literal('submit') }),
                  el('form-status', 'output', statusTexts('form-status', {
                    sending: say({ en: 'Sending…', nl: 'Bezig met versturen…' }),
                    sent: shape.success,
                    invalid: say({ en: 'Sending did not work. Check the fields and try again.', nl: 'Het versturen is niet gelukt. Controleer de velden en probeer het opnieuw.' }),
                    busy: say({ en: 'You just sent this a few times. Please try again in a few minutes.', nl: 'Je hebt net al een paar keer verstuurd. Probeer het over een paar minuten opnieuw.' }),
                    failed: say({ en: 'Sending did not work. Please try again later.', nl: 'Het versturen is niet gelukt. Probeer het later opnieuw.' })
                  }))
                ]),
                events: [{ on: 'submit', actions: [{ action: 'sendForm', to: shape.id, status: 'status' }] }]
              } as TreeNode
            ])]
          } as TreeNode),
          props: introProps(label),
          slots: {},
          variants: {},
          defaults: {}
        },
        local: {
          ...introStyles('form'),
          ...local,
          'form-root': style({ ...stack('space-6'), 'max-width': rem(40) }),
          'form-form': style(stack('space-4')),
          'form-honeypot': style({ display: kw('none') }),
          ...(shape.consent ? { 'form-consent': style({ 'display': kw('flex'), 'align-items': kw('start'), 'column-gap': v('space-2') }) } : {}),
          'form-submit': style({ 'justify-self': kw('start'), ...sides('padding', v('space-3'), v('space-6')), ...radius(v('radius')), 'background-color': v('color-primary'), 'color': v('color-primary-contrast'), 'font-weight': num(600) }),
          'form-status': style({ 'font-weight': num(600) })
        },
        classes: []
      }
    }
  },
  {
    name: 'language-switcher',
    label: { en: 'Language switcher', nl: 'Taalkeuze' },
    build: ({ say, label }) => ({
      input: {
        label: label({ en: 'Language switcher', nl: 'Taalkeuze' }),
        // On a site in one language, nothing: there is nothing to switch to.
        tree: tree(when('languages-if', 'length(page.languages) > 1', [el('languages-root', 'nav', [el('languages-list', 'ul', [{
          id: 'languages-each',
          type: 'each',
          source: bound('page.languages'),
          item: 'language',
          key: fx('language.code'),
          children: [el('languages-item', 'li', [{
            id: 'languages-current-if',
            type: 'if',
            condition: bound('language.current'),
            // The page's own language as text, the others as links to the page in them, each named in its own language.
            then: [el('languages-current', 'span', [show('languages-current-text', 'language.name')], { lang: bound('language.code') })],
            else: [el('languages-link', 'a', [show('languages-link-text', 'language.name')], { href: bound('language.url'), hreflang: bound('language.code'), lang: bound('language.code') })]
          } as TreeNode])]
        } as TreeNode])], { 'aria-label': bound('props.label') })])),
        props: { label: text(label({ en: 'Name for screen readers', nl: 'Naam voor schermlezers' }), { required: true }) },
        slots: {},
        variants: {},
        defaults: { label: say({ en: 'Language', nl: 'Taal' }) }
      },
      local: {
        'languages-list': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'column-gap': v('space-4'), 'row-gap': v('space-2'), ...sides('margin', px(0)), ...sides('padding', px(0)), 'list-style-type': kw('none') }),
        'languages-current': style({ 'font-weight': num(600) }),
        'languages-link': style({ color: v('color-primary') })
      },
      classes: []
    })
  }
]

/** Rich text of one paragraph in every language of the site. */
function sayDoc(say: BuildContext['say'], text: Words): JsonValue {
  return Object.fromEntries(Object.entries(say(text)).map(([language, words]) => [language, doc(words)])) as JsonValue
}

/** A headline and an intro above a section's items, each shown when filled in. */
function intro(prefix: string): TreeNode {
  return el(`${prefix}-head`, 'div', [
    when(`${prefix}-headline-if`, '!isEmpty(props.headline)', [el(`${prefix}-headline`, 'h2', [show(`${prefix}-headline-text`, 'props.headline')])]),
    when(`${prefix}-intro-if`, '!isEmpty(props.intro)', [el(`${prefix}-intro`, 'p', [show(`${prefix}-intro-text`, 'props.intro')])])
  ])
}
function introProps(label: BuildContext['label']): ComponentInput['props'] {
  return {
    headline: { type: 'text', label: label({ en: 'Headline', nl: 'Kop' }) },
    intro: { type: 'text', label: label({ en: 'Intro', nl: 'Inleiding' }) }
  }
}
function introStyles(prefix: string): Record<string, LocalStyle> {
  return {
    [`${prefix}-head`]: style({ ...stack('space-3'), 'max-width': rem(48) }),
    [`${prefix}-headline`]: style(heading('text-3xl')),
    [`${prefix}-intro`]: style({ color: v('color-muted'), 'font-size': v('text-lg') })
  }
}

/** An item's title, as a link to its own page when the source's items have one. */
function itemLink(prefix: string, shape: SourceShape): TreeNode {
  const title = show(`${prefix}-title-text`, `item.${shape.title}`)
  return shape.paths ? el(`${prefix}-link`, 'a', [title], { href: bound('item.path') }) : title
}

// ─── for the service ─────────────────────────────────────────────────────────────────────────────────────────────

/** The starters, as the Components screen lists them, in the admin's language. */
export function starterList(locale: string): StarterInfo[] {
  const nl = locale.startsWith('nl')
  return STARTERS.map(starter => ({
    name: starter.name,
    label: nl ? starter.label.nl : starter.label.en,
    ...(starter.requires ? { requires: [...starter.requires] } : {}),
    ...(starter.source ? { source: true } : {}),
    ...(starter.form ? { form: true } : {})
  }))
}

/** The starter named `name`, or undefined. */
export function starterNamed(name: string): Starter | undefined {
  return STARTERS.find(starter => starter.name === name)
}

/**
 * The name a starter is added under: List and Cards by their source (`list-posts`, `cards-commerce-products`), Form
 * by its form's title (`form-contact`; by its id when the title has no letters or digits).
 */
export function starterKey(starter: Starter, source?: string, form?: Pick<FormShape, 'id' | 'title'>): string {
  if (starter.form && form) {
    const slug = form.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    return `form-${slug || form.id.slice(0, 8)}`.slice(0, 54).replace(/-+$/, '')
  }
  if (!starter.source || !source) return starter.name
  const short = source.startsWith('collection:') ? source.slice('collection:'.length) : source.replace('.', '-')
  return `${starter.name}-${short}`.slice(0, 54).replace(/-+$/, '')
}

/**
 * What List and Cards show of `info`'s items: a title (a text field, `title` or `name` first), a text (an excerpt, a
 * summary or a description, else none) and an image (its first image field), or a reason it can't be shown.
 */
export function sourceShape(info: DataSourceInfo): SourceShape | string {
  const texts = info.item.filter(field => field.kind === 'text' || field.kind === 'slug')
  const title = texts.find(field => field.name === 'title') ?? texts.find(field => field.name === 'name') ?? texts[0]
  if (!title) return `The items of ${info.label} have no text field to show`
  const prose = info.item.filter(field => field.kind === 'textarea' || field.kind === 'richtext' || (field.kind === 'text' && field.name !== title.name))
  const text = prose.find(field => ['excerpt', 'summary', 'description', 'intro'].includes(field.name)) ?? prose.find(field => field.kind === 'textarea' || field.kind === 'richtext')
  const image = info.item.find(field => field.kind === 'image')
  return {
    name: info.name,
    label: info.label,
    title: title.name,
    ...(text ? { text: { name: text.name, rich: text.kind === 'richtext' } } : {}),
    ...(image ? { image: image.name } : {}),
    paths: !!info.itemPages
  }
}

/**
 * What Form is built from: `form` (the default language's) and its `translations`, in each of `languages` (the
 * default first); a language without a translation takes the default's texts. A choice is sent as the default
 * language has it, shown in each language.
 */
export function formShape(form: PublishedForm, translations: Readonly<Record<string, PublishedForm>>, languages: readonly string[]): FormShape {
  const inEach = (pick: (form: PublishedForm) => string): Translated =>
    Object.fromEntries(languages.map((language, at) => [language, (at === 0 ? '' : pick(translations[language] ?? form)) || pick(form)]))
  return {
    id: form.id,
    title: form.title,
    fields: form.fields.map((field, index) => ({
      name: field.id,
      type: field.type,
      required: field.required,
      label: inEach(other => other.fields[index]?.label ?? ''),
      help: field.help ? inEach(other => other.fields[index]?.help ?? '') : null,
      options: field.options.map((value, at) => ({ value, label: inEach(other => other.fields[index]?.options[at] ?? '') }))
    })),
    consent: form.consent ? inEach(other => other.consent ?? '') : null,
    submit: inEach(other => other.submitLabel),
    success: inEach(other => other.successMessage)
  }
}

/** `starter` built for a site with these languages and breakpoints, labels in `locale`. */
export function buildStarter(starter: Starter, options: { locale: string, languages: readonly string[], sheet: BuildContext['sheet'], source?: SourceShape, form?: FormShape }): BuiltStarter {
  const nl = options.locale.startsWith('nl')
  const built = starter.build({
    say: words => Object.fromEntries(options.languages.map(language => [language, language.startsWith('nl') ? words.nl : words.en])),
    label: words => (nl ? words.nl : words.en),
    sheet: options.sheet,
    ...(options.source ? { source: options.source } : {}),
    ...(options.form ? { form: options.form } : {})
  })
  return { name: starterKey(starter, options.source?.name, options.form), ...built }
}

// ─── starters other plugins give ─────────────────────────────────────────────────────────────────────────────────

/** A starter another plugin gives (SHADE decision 0009), with the plugin it comes from. */
export interface GivenStarter {
  plugin: string
  starter: ContributedStarter
}

/**
 * The starters other plugins that are on give the editor, each named with its plugin's name first (`appointments-…`);
 * one named otherwise, or like the website's own, is left out.
 */
export function givenStarters(): GivenStarter[] {
  const own = new Set(STARTERS.map(starter => starter.name))
  return pluginContributions('website', 'starters').flatMap(({ plugin, value }) => (value as ContributedStarter[])
    .filter(starter => starter.name.startsWith(`${plugin}-`) && !own.has(starter.name))
    .map(starter => ({ plugin, starter })))
}

/** A given starter as the Components screen lists it, in the admin's language. */
export function givenStarterInfo({ plugin, starter }: GivenStarter, locale: string): StarterInfo {
  const nl = locale.startsWith('nl')
  return {
    name: starter.name,
    label: nl ? starter.label.nl : starter.label.en,
    description: nl ? starter.description.nl : starter.description.en,
    plugin,
    ...(starter.requires?.length ? { requires: [...starter.requires] } : {})
  }
}

/** Whether `value` is a text in English and Dutch, as given starters write their texts. */
const isWords = (value: unknown): value is Words =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'en')
  && Object.entries(value).every(([key, text]) => (key === 'en' || key === 'nl') && typeof text === 'string')

/** `value` with every `{ en, nl }` text in each of `languages`: its own, or the English. */
function inLanguages(value: unknown, languages: readonly string[]): unknown {
  if (isWords(value)) return Object.fromEntries(languages.map(language => [language, language.startsWith('nl') && value.nl ? value.nl : value.en]))
  if (Array.isArray(value)) return value.map(item => inLanguages(item, languages))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inLanguages(item, languages)]))
  return value
}

/** A given starter built for a site with these languages, labels in `locale`; checked as any component when added. */
export function buildGivenStarter({ starter }: GivenStarter, options: { locale: string, languages: readonly string[] }): BuiltStarter {
  const nl = options.locale.startsWith('nl')
  const label = (words: Words) => (nl ? words.nl : words.en)
  const { component } = starter
  return {
    name: starter.name,
    input: {
      label: label(starter.label),
      tree: inLanguages(component.tree, options.languages),
      props: Object.fromEntries(Object.entries(component.props).map(([name, property]) => [name, { ...property, label: label(property.label) }])) as ComponentInput['props'],
      slots: Object.fromEntries(Object.entries(component.slots).map(([name, slot]) => [name, { ...slot, label: label(slot.label) }])),
      variants: Object.fromEntries(Object.entries(component.variants).map(([name, variant]) => [name, { ...variant, label: label(variant.label) }])),
      ...(component.defaultVariant ? { defaultVariant: component.defaultVariant } : {}),
      defaults: inLanguages(component.defaults, options.languages) as ComponentInput['defaults']
    },
    local: starter.local as Record<string, LocalStyle>,
    classes: starter.classes as StyleClass[]
  }
}

// ─── the site's starting header and footer ──────────────────────────────────────────────────────────────────────

/** A loop over one of the layout's data sources (server/layout-sources.ts), its items named `name`. */
const fromSource = (id: string, source: string, name: string, children: TreeNode[]): TreeNode =>
  ({ id, type: 'each', source: literal({ source }), item: name, key: fx(`${name}.id`), children }) as TreeNode
/** A widget (`shade:…`) with its properties and its slots' content. */
const widget = (id: string, component: string, props: Record<string, unknown>, slots: Record<string, TreeNode[]> = {}): TreeNode =>
  ({ id, type: 'component', component, props, slots }) as TreeNode

/**
 * The site's starting header and footer (the site's header and footer as trees, 30 October 2026), as the old built-in
 * ones looked: the header with the site's name, the menu (its dropdowns as disclosures) in a navigation that opens with a
 * button on phones, the call to action and the page in the site's other languages; the footer with its columns of
 * links, its social links as icons named for screen readers, and the copyright. They show what the Navigation and
 * Footer screens hold, through the layout's data sources. Built in the site's languages, styled from the theme's
 * variables.
 */
export function layoutStarter(kind: 'header' | 'footer', languages: readonly string[]): { tree: NodeTree, local: Record<string, LocalStyle> } {
  const say = (words: Words): Translated => Object.fromEntries(languages.map(language => [language, language.startsWith('nl') ? words.nl : words.en]))
  if (kind === 'header') {
    const link = (id: string, of: string) => el(id, 'a', [show(`${id}-text`, `${of}.label`)], { href: bound(`${of}.url`) })
    return {
      tree: tree(el('header-root', 'header', [el('header-bar', 'div', [
        el('header-brand', 'a', [show('header-brand-text', 'site.name')], { href: bound('site.url') }),
        widget('header-navigation', 'shade:navigation', { label: literal(say({ en: 'Main navigation', nl: 'Hoofdmenu' })), toggleLabel: literal(say({ en: 'Menu', nl: 'Menu' })) }, {
          items: [
            el('header-items', 'ul', [fromSource('header-each', 'website.navigation', 'item', [el('header-item', 'li', [{
              id: 'header-item-if',
              type: 'if',
              condition: bound('isEmpty(item.children)'),
              then: [link('header-link', 'item')],
              // An item with dropdown items opens them: the item itself first, then its children.
              else: [widget('header-dropdown', 'shade:disclosure', { summary: bound('item.label') }, {
                content: [el('header-dropdown-list', 'ul', [
                  el('header-dropdown-self', 'li', [link('header-dropdown-self-link', 'item')]),
                  { id: 'header-children', type: 'each', source: bound('item.children'), item: 'child', key: fx("child.url ?? ''"), children: [el('header-child', 'li', [link('header-child-link', 'child')])] } as TreeNode
                ])]
              })]
            } as TreeNode])])]),
            fromSource('header-cta-each', 'website.cta', 'cta', [link('header-cta', 'cta')]),
            when('header-languages-if', 'length(page.languages) > 1', [el('header-languages', 'ul', [{
              id: 'header-languages-each',
              type: 'each',
              source: bound('page.languages'),
              item: 'language',
              key: fx('language.code'),
              children: [el('header-language', 'li', [el('header-language-link', 'a', [show('header-language-text', 'upper(language.code)')], {
                href: bound('language.url'),
                hreflang: bound('language.code'),
                lang: bound('language.code'),
                title: bound('language.name')
              })])]
            } as TreeNode], { 'aria-label': literal(say({ en: 'Language', nl: 'Taal' })) })])
          ]
        })
      ])])),
      local: {
        'header-root': style({ ...border(true), 'background-color': v('color-background') }),
        'header-bar': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'justify-content': kw('space-between'), 'column-gap': v('space-6'), 'row-gap': v('space-3'), ...sides('padding', v('space-4'), v('space-6')), 'max-width': rem(72), ...sides('margin', px(0), kw('auto')) }),
        'header-brand': style({ 'font-family': v('font-heading'), 'font-size': v('text-xl'), 'font-weight': num(700), 'color': v('color-text') }),
        'header-items': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'column-gap': v('space-6'), 'row-gap': v('space-2'), ...sides('margin', px(0)), ...sides('padding', px(0)), 'list-style-type': kw('none') }),
        'header-link': style({ color: v('color-text') }),
        'header-dropdown-list': style({ ...stack('space-2'), ...sides('margin', px(0)), ...sides('padding', v('space-2'), px(0)), 'list-style-type': kw('none') }),
        'header-cta': style({ ...sides('padding', v('space-2'), v('space-4')), ...radius(v('radius')), 'background-color': v('color-primary'), 'color': v('color-primary-contrast'), 'font-weight': num(600) }),
        'header-languages': style({ 'display': kw('flex'), 'column-gap': v('space-3'), ...sides('margin', px(0)), ...sides('padding', px(0)), 'list-style-type': kw('none') }),
        'header-language-link': style({ 'color': v('color-muted'), 'font-size': v('text-sm') })
      }
    }
  }
  return {
    tree: tree(el('footer-root', 'footer', [el('footer-inner', 'div', [
      el('footer-columns', 'div', [fromSource('footer-each', 'website.footer', 'column', [el('footer-column', 'div', [
        when('footer-title-if', '!isEmpty(column.title)', [el('footer-title', 'h2', [show('footer-title-text', 'column.title')])]),
        el('footer-links', 'ul', [{ id: 'footer-links-each', type: 'each', source: bound('column.links'), item: 'link', key: fx("link.url ?? ''"), children: [
          el('footer-link-item', 'li', [el('footer-link', 'a', [show('footer-link-text', 'link.label')], { href: bound('link.url') })])
        ] } as TreeNode])
      ])])]),
      el('footer-social', 'ul', [fromSource('footer-social-each', 'website.social', 'social', [el('footer-social-item', 'li', [
        el('footer-social-link', 'a', [{
          id: 'footer-social-if',
          type: 'if',
          condition: bound('isEmpty(social.icon)'),
          then: [show('footer-social-name', 'social.label')],
          // An icon named for screen readers by its platform.
          else: [widget('footer-social-icon', 'shade:icon', { name: bound('social.icon'), label: bound('social.label') })]
        } as TreeNode], { href: bound('social.url') })
      ])])], { 'aria-label': literal(say({ en: 'Social media', nl: 'Sociale media' })) }),
      // The year in its own widget, which the visitor's browser keeps current for a site not built since New Year.
      fromSource('footer-copyright-each', 'website.footer-info', 'info', [el('footer-copyright', 'p', [
        show('footer-copyright-before', 'info.before'),
        when('footer-copyright-year', 'info.hasYear', [widget('footer-copyright-now', 'shade:year', {}), show('footer-copyright-after', 'info.after')])
      ])])
    ])])),
    local: {
      'footer-root': style({ 'border-top-width': px(1), 'border-top-style': kw('solid'), 'border-top-color': v('color-border'), 'background-color': v('color-surface') }),
      'footer-inner': style({ ...stack('space-6'), ...sides('padding', v('space-8'), v('space-6')), 'max-width': rem(72), ...sides('margin', px(0), kw('auto')) }),
      'footer-columns': style({ 'display': kw('grid'), 'grid-template-columns': fit(12), 'column-gap': v('space-6'), 'row-gap': v('space-6') }),
      'footer-title': style({ 'font-size': v('text-base'), 'font-weight': num(600) }),
      'footer-links': style({ ...stack('space-2'), ...sides('margin', px(0)), ...sides('padding', px(0)), 'list-style-type': kw('none') }),
      'footer-link': style({ color: v('color-muted') }),
      'footer-social': style({ 'display': kw('flex'), 'column-gap': v('space-4'), ...sides('margin', px(0)), ...sides('padding', px(0)), 'list-style-type': kw('none'), 'font-size': v('text-xl') }),
      'footer-social-link': style({ color: v('color-muted') }),
      'footer-copyright': style({ 'color': v('color-muted'), 'font-size': v('text-sm') })
    }
  }
}
