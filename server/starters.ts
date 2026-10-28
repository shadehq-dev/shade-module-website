import type { DataSourceInfo } from '@shadestack/plugin-sdk/server'
import { parseFormula, type Expression } from '@shadestack/expressions'
import type { Declarations, LocalStyle, StyleClass, StyleRule, StyleSheet, StyleValue } from '@shadestack/styles'
import type { JsonValue, NodeTree, Translated, TreeNode } from '@shadestack/tree'
import type { ComponentInput } from '../shared/components'
import type { StarterInfo } from '../shared/starters'

/*
 * The starter components (editor plan C5b): the old blocks rebuilt from elements, as components an admin adds to the
 * library when they choose (Dimitri, 28 October 2026). Once added, a starter is an ordinary component: its tree,
 * properties, slots and variants change like any other's. Each brings its elements' own styles, reading the theme's
 * variables (`--color-primary`, `--space-4`), so it looks right on any theme; its variants' classes are named after it
 * (`hero-split`) and added to the site's styles with it, since a variant adds classes to the component's outer element.
 * An element's own styles beat its classes (decision 0015), so what a variant changes is never in the outer element's
 * own styles: the usual look is a default variant's class (`hero-centered`), and the others replace it.
 * Repeating items are components of their own in a slot (an FAQ holds FAQ questions); List and Cards loop over one
 * data source, chosen when they are added. Search, Form and the language switcher come with C5c.
 */

/** Words in the two languages SHADE's admin speaks; a site's other languages take the English. */
interface Words { en: string, nl: string }

/** What a starter's build gets: the site's languages, its breakpoints, and for List and Cards their data source. */
interface BuildContext {
  /** A text in every language of the site. */
  say: (words: Words) => Translated
  /** Labels in the admin's language. */
  label: (words: Words) => string
  sheet: Pick<StyleSheet, 'base' | 'breakpoints'>
  source?: SourceShape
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
    ...(starter.source ? { source: true } : {})
  }))
}

/** The starter named `name`, or undefined. */
export function starterNamed(name: string): Starter | undefined {
  return STARTERS.find(starter => starter.name === name)
}

/** The name a starter is added under: List and Cards by their source (`list-posts`, `cards-commerce-products`). */
export function starterKey(starter: Starter, source?: string): string {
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

/** `starter` built for a site with these languages and breakpoints, labels in `locale`. */
export function buildStarter(starter: Starter, options: { locale: string, languages: readonly string[], sheet: BuildContext['sheet'], source?: SourceShape }): BuiltStarter {
  const nl = options.locale.startsWith('nl')
  const built = starter.build({
    say: words => Object.fromEntries(options.languages.map(language => [language, language.startsWith('nl') ? words.nl : words.en])),
    label: words => (nl ? words.nl : words.en),
    sheet: options.sheet,
    ...(options.source ? { source: options.source } : {})
  })
  return { name: starterKey(starter, options.source?.name), ...built }
}
