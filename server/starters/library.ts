import { messages, slugify, type DataSourceInfo, type PublishedForm, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { t, bound, ch, columns, el, fit, formula, kw, literal, num, pct, px, radius, rem, row, show, sides, slot, stack, style, tree, use, v, when, words, themeBorder, themeHeading, introHead, themeIntroStyles } from '../../sdk/index.ts'
import type { LocalStyle } from '@shadestack/styles'
import type { Translated, TreeNode } from '@shadestack/tree'
import type { StarterInfo } from '../../shared/starters.ts'
import { type BuildContext, type BuiltStarter, type FormShape, type SourceShape, type Starter, type WordsResolver, button, gridRules, introProps, itemLink, klass, sayDoc, statusTexts, text } from './helpers.ts'
import { ACCOUNT_STARTERS } from './account.ts'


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


/** A widget (`shade:…`) with its properties. */
const widget = (id: string, component: string, props: Record<string, unknown>): TreeNode =>
  ({ id, type: 'component', component, props, slots: {} }) as TreeNode

/**
 * The embed address of a pasted link (the "Video or map" starter): a YouTube watch or short link becomes its no-cookie
 * embed address, a Vimeo link its player's; an embed address of either, or OpenStreetMap's, stays as it is.
 */
const EMBED_ADDRESS = [
  ['https://www.youtube.com/watch?v=', 'https://www.youtube-nocookie.com/embed/'],
  ['https://youtube.com/watch?v=', 'https://www.youtube-nocookie.com/embed/'],
  ['https://youtu.be/', 'https://www.youtube-nocookie.com/embed/'],
  ['https://vimeo.com/', 'https://player.vimeo.com/video/']
].reduce((text, [from, to]) => `replace(${text}, "${from}", "${to}")`, 'trim(props.address)')

/** The starters that lay a page out and fill it: sections, text, heroes, features, FAQs, downloads, lists and cards. */
const PAGE_STARTERS: readonly Starter[] = [
  {
    name: 'section',
    label: t('starters.section.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.section.label')),
        tree: tree(el('section-root', 'section', [slot('section-content', 'content', [el('section-empty', 'p', [words('section-empty-text', say(t('starters.section.add-content-here')))])])])),
        props: {},
        slots: { content: { label: label(t('starters.section.content')) } },
        variants: { surface: { label: label(t('starters.section.on-a-surface')), classes: ['section-surface'] } },
        defaults: {}
      },
      local: { 'section-root': style({ ...stack('space-6'), ...sides('padding', v('space-12'), v('space-4')), 'max-width': v('container'), 'margin-left': kw('auto'), 'margin-right': kw('auto') }) },
      classes: [klass('section-surface', 'Section on a surface', { 'background-color': v('color-surface'), ...radius(v('radius')) })]
    })
  },
  {
    name: 'spacer',
    label: t('starters.spacer.label'),
    build: ({ label }) => ({
      input: {
        label: label(t('starters.spacer.label')),
        tree: tree(el('spacer-root', 'div', [], { 'aria-hidden': literal('true') })),
        props: {},
        slots: {},
        variants: {
          small: { label: label(t('starters.spacer.small')), classes: ['spacer-small'] },
          medium: { label: label(t('starters.spacer.medium')), classes: ['spacer-medium'] },
          large: { label: label(t('starters.spacer.large')), classes: ['spacer-large'] }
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
    label: t('starters.columns.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.columns.label')),
        tree: tree(el('columns-root', 'div', [slot('columns-content', 'columns', [
          el('columns-first', 'p', [words('columns-first-text', say(t('starters.columns.the-first-column')))]),
          el('columns-second', 'p', [words('columns-second-text', say(t('starters.columns.the-second-column')))])
        ])])),
        props: {},
        slots: { columns: { label: label(t('starters.columns.columns-each-element-is-one')) } },
        variants: { centered: { label: label(t('starters.columns.centred-vertically')), classes: ['columns-centered'] } },
        defaults: {}
      },
      local: { 'columns-root': style({ ...stack('space-6'), 'grid-template-columns': fit(16) }) },
      classes: [klass('columns-centered', 'Columns centred', { 'align-items': kw('center') })]
    })
  },
  {
    name: 'grid',
    label: t('starters.grid.label'),
    build: ({ say, label, sheet }) => ({
      input: {
        label: label(t('starters.grid.label')),
        tree: tree(el('grid-root', 'div', [slot('grid-content', 'items', [1, 2, 3].map(n =>
          el(`grid-item-${n}`, 'p', [words(`grid-item-${n}-text`, say(t(`starters.grid.item-${n}`)))])))])),
        props: {},
        slots: { items: { label: label(t('starters.grid.items')) } },
        variants: {
          two: { label: label(t('starters.grid.two-per-row')), classes: ['grid-two'] },
          three: { label: label(t('starters.grid.three-per-row')), classes: ['grid-three'] },
          four: { label: label(t('starters.grid.four-per-row')), classes: ['grid-four'] }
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
    label: t('starters.text.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.text.label')),
        tree: tree(el('text-root', 'div', [show('text-content', 'props.content')])),
        props: { content: { type: 'richtext', label: label(t('starters.text.label')) } },
        slots: {},
        variants: {
          narrow: { label: label(t('starters.text.reading-width')), classes: ['text-narrow'] },
          boxed: { label: label(t('starters.text.reading-width-boxed')), classes: ['text-narrow', 'text-boxed'] },
          wide: { label: label(t('starters.text.full-width')) }
        },
        defaultVariant: 'narrow',
        defaults: { content: sayDoc(say, t('starters.text.write-your-text-here')) }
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
    label: t('starters.hero.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {
        'hero-root': style({ ...stack('space-8'), ...sides('padding', v('space-16'), v('space-4')), 'align-items': kw('center') }),
        'hero-text': style({ ...stack('space-4'), 'max-width': rem(48), 'justify-content': kw('inherit') }),
        'hero-eyebrow': style({ 'color': v('color-primary'), 'font-size': v('text-sm'), 'font-weight': num(600), 'text-transform': kw('uppercase'), 'letter-spacing': { kind: 'length', value: 0.08, unit: 'em' } }),
        'hero-title': style(themeHeading('text-5xl')),
        'hero-subtitle': style({ 'color': v('color-muted'), 'font-size': v('text-lg') }),
        'hero-actions': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'row-gap': v('space-3'), 'column-gap': v('space-3'), 'justify-content': kw('inherit') }),
        'hero-image': style({ 'width': pct(100), 'aspect-ratio': { kind: 'ratio', width: 4, height: 3 }, 'object-fit': kw('cover'), ...radius(v('radius')) })
      }
      return {
        input: {
          label: label(t('starters.hero.label')),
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
            eyebrow: text(label(t('starters.hero.text-above-the-headline'))),
            headline: text(label(t('starters.hero.headline')), { required: true }),
            subheadline: text(label(t('starters.hero.text-below-the-headline'))),
            image: { type: 'image', label: label(t('starters.hero.image')) },
            imageAlt: text(label(t('starters.hero.what-the-image-shows'))),
            primaryLabel: text(label(t('starters.hero.button'))),
            primaryLink: { type: 'link', label: label(t('starters.hero.button-link')) },
            secondaryLabel: text(label(t('starters.hero.second-button'))),
            secondaryLink: { type: 'link', label: label(t('starters.hero.second-button-link')) }
          },
          slots: {},
          variants: {
            centered: { label: label(t('starters.hero.centred-image-below')), classes: ['hero-centered'] },
            split: { label: label(t('starters.hero.text-left-image-right')), classes: ['hero-split'] }
          },
          defaultVariant: 'centered',
          // Until someone describes it, the image is decorative: an empty alt text.
          defaults: { headline: say(t('starters.hero.a-headline-that-says-what-you-do')), imageAlt: say(t('starters.hero.empty')), primaryLabel: say(t('starters.hero.get-in-touch')), primaryLink: { kind: 'url', url: '/contact' } }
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
    label: t('starters.call-to-action.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {
        'cta-root': style({ 'row-gap': v('space-4'), 'column-gap': v('space-4'), ...sides('padding', v('space-12'), v('space-8')) }),
        'cta-title': style(themeHeading('text-3xl')),
        'cta-body': style({ 'max-width': rem(40) }),
        'cta-actions': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'row-gap': v('space-3'), 'column-gap': v('space-3') })
      }
      return {
        input: {
          label: label(t('starters.call-to-action.label')),
          tree: tree(el('cta-root', 'section', [
            el('cta-title', 'h2', [show('cta-title-text', 'props.headline')]),
            when('cta-body-if', '!isEmpty(props.body)', [el('cta-body', 'p', [show('cta-body-text', 'props.body')])]),
            el('cta-actions', 'div', [
              button('cta-primary', 'primaryLabel', 'primaryLink', true, local),
              button('cta-secondary', 'secondaryLabel', 'secondaryLink', false, local)
            ])
          ])),
          props: {
            headline: text(label(t('starters.call-to-action.headline')), { required: true }),
            body: text(label(t('starters.call-to-action.text'))),
            primaryLabel: text(label(t('starters.call-to-action.button'))),
            primaryLink: { type: 'link', label: label(t('starters.call-to-action.button-link')) },
            secondaryLabel: text(label(t('starters.call-to-action.second-button'))),
            secondaryLink: { type: 'link', label: label(t('starters.call-to-action.second-button-link')) }
          },
          slots: {},
          variants: {
            card: { label: label(t('starters.call-to-action.card')), classes: ['cta-card'] },
            banner: { label: label(t('starters.call-to-action.banner')), classes: ['cta-banner'] },
            inline: { label: label(t('starters.call-to-action.on-one-row')), classes: ['cta-inline'] }
          },
          defaultVariant: 'card',
          defaults: { headline: say(t('starters.call-to-action.ready-to-start')), primaryLabel: say(t('starters.call-to-action.get-in-touch')), primaryLink: { kind: 'url', url: '/contact' } }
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
    label: t('starters.feature-item.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.feature-item.label')),
        tree: tree(el('feature-item-root', 'article', [
          when('feature-item-image-if', '!isEmpty(props.image)', [el('feature-item-image', 'img', [], { src: bound('props.image'), alt: literal(say(t('starters.feature-item.empty'))) })]),
          el('feature-item-title', 'h3', [show('feature-item-title-text', 'props.title')]),
          when('feature-item-text-if', '!isEmpty(props.text)', [el('feature-item-text', 'p', [show('feature-item-text-text', 'props.text')])])
        ])),
        props: {
          title: text(label(t('starters.feature-item.title')), { required: true }),
          text: text(label(t('starters.feature-item.text'))),
          image: { type: 'image', label: label(t('starters.feature-item.image-decorative')) }
        },
        slots: {},
        variants: {},
        defaults: { title: say(t('starters.feature-item.a-feature')) }
      },
      local: {
        'feature-item-root': style({ ...stack('space-2'), 'align-content': kw('start') }),
        'feature-item-image': style({ 'width': rem(3), 'height': rem(3), 'object-fit': kw('contain') }),
        'feature-item-title': style(themeHeading('text-xl')),
        'feature-item-text': style({ color: v('color-muted') })
      },
      classes: []
    })
  },
  {
    name: 'features',
    label: t('starters.features.label'),
    requires: ['feature-item'],
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.features.label')),
        tree: tree(el('features-root', 'section', [
          introHead('features'),
          el('features-items', 'div', [slot('features-slot', 'features', [1, 2, 3].map(n =>
            use(`features-item-${n}`, 'feature-item', { title: say(t(`starters.features.feature-${n}`)), text: say(t('starters.features.say-in-one-sentence-what-it-does-for')) })))])
        ])),
        props: introProps(label),
        slots: { features: { label: label(t('starters.features.label')), allow: ['feature-item'] } },
        variants: {},
        defaults: { headline: say(t('starters.features.what-we-offer')) }
      },
      local: {
        ...themeIntroStyles('features'),
        'features-root': style({ ...stack('space-8'), ...sides('padding', v('space-12'), v('space-4')) }),
        'features-items': style({ ...stack('space-8'), 'grid-template-columns': fit(14) })
      },
      classes: []
    })
  },
  {
    name: 'faq-item',
    label: t('starters.faq-item.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.faq-item.label')),
        tree: tree(el('faq-item-root', 'details', [
          el('faq-item-question', 'summary', [show('faq-item-question-text', 'props.question')]),
          el('faq-item-answer', 'div', [show('faq-item-answer-text', 'props.answer')])
        ])),
        props: {
          question: text(label(t('starters.faq-item.label')), { required: true }),
          answer: { type: 'richtext', label: label(t('starters.faq-item.answer')) }
        },
        slots: {},
        variants: {},
        defaults: { question: say(t('starters.faq-item.a-question-visitors-ask')), answer: sayDoc(say, t('starters.faq-item.the-answer')) }
      },
      local: {
        'faq-item-root': style({ ...themeBorder(true), ...sides('padding', v('space-3'), px(0)) }),
        'faq-item-question': style({ 'font-weight': num(600), 'cursor': kw('pointer') }),
        'faq-item-answer': style({ 'padding-top': v('space-2'), 'color': v('color-muted') })
      },
      classes: []
    })
  },
  {
    name: 'faq',
    label: t('starters.faq.label'),
    requires: ['faq-item'],
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.faq.label')),
        tree: tree(el('faq-root', 'section', [
          introHead('faq'),
          el('faq-items', 'div', [slot('faq-slot', 'questions', [
            use('faq-question-1', 'faq-item', { question: say(t('starters.faq.how-do-i-get-in-touch')), answer: sayDoc(say, t('starters.faq.through-the-contact-page')) }),
            use('faq-question-2', 'faq-item', { question: say(t('starters.faq.how-soon-do-i-hear-back')), answer: sayDoc(say, t('starters.faq.within-two-working-days')) })
          ])])
        ])),
        props: introProps(label),
        slots: { questions: { label: label(t('starters.faq.questions')), allow: ['faq-item'] } },
        variants: { 'two-columns': { label: label(t('starters.faq.headline-beside-the-questions')), classes: ['faq-two-columns'] } },
        defaults: { headline: say(t('starters.faq.frequently-asked-questions')) }
      },
      local: {
        ...themeIntroStyles('faq'),
        'faq-root': style({ ...stack('space-8'), ...sides('padding', v('space-12'), v('space-4')) }),
        'faq-items': style({ display: kw('grid') })
      },
      classes: [klass('faq-two-columns', 'FAQ headline beside the questions', { 'grid-template-columns': fit(18), 'align-items': kw('start') })]
    })
  },
  {
    name: 'download',
    label: t('starters.download.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.download.label')),
        tree: tree(el('download-root', 'div', [
          el('download-text', 'div', [
            el('download-title', 'p', [show('download-title-text', 'props.title')]),
            when('download-description-if', '!isEmpty(props.description)', [el('download-description', 'p', [show('download-description-text', 'props.description')])])
          ]),
          el('download-link', 'a', [show('download-link-text', 'props.label')], { 'href': bound('props.file'), 'download': literal(true) })
        ])),
        props: {
          file: { type: 'link', label: label(t('starters.download.the-file-its-address')), required: true },
          title: text(label(t('starters.download.title')), { required: true }),
          description: text(label(t('starters.download.description'))),
          label: text(label(t('starters.download.link-text')))
        },
        slots: {},
        variants: {
          framed: { label: label(t('starters.download.in-a-frame')), classes: ['download-framed'] },
          plain: { label: label(t('starters.download.without-a-frame')) }
        },
        defaultVariant: 'framed',
        defaults: { label: say(t('starters.download.download')) }
      },
      local: {
        'download-root': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'row-gap': v('space-4'), 'column-gap': v('space-4') }),
        'download-text': style({ ...stack('space-1'), 'flex-grow': num(1) }),
        'download-title': style({ 'font-weight': num(600) }),
        'download-description': style({ 'color': v('color-muted'), 'font-size': v('text-sm') }),
        'download-link': style({ 'font-weight': num(600), 'color': v('color-primary') })
      },
      classes: [klass('download-framed', 'Download in a frame', { ...sides('padding', v('space-4')), ...themeBorder(), ...radius(v('radius')) })]
    })
  },
  {
    // A video or a map from outside (SHADE decision 0018 point 6): SHADE's `shade:embed` widget, behind the visitor's
    // consent for its provider (`website.youtube`, `website.vimeo`, `website.maps`, shared/embeds.ts). A pasted watch
    // or share link is turned into the provider's embed address; an OpenStreetMap embed address is taken as it is.
    name: 'video-or-map',
    label: t('starters.video-or-map.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.video-or-map.label')),
        tree: tree(widget('video-or-map-embed', 'shade:embed', {
          category: bound('props.provider == "vimeo" ? "website.vimeo" : props.provider == "openstreetmap" ? "website.maps" : "website.youtube"'),
          url: bound(EMBED_ADDRESS),
          title: bound('props.title'),
          ratio: bound('props.ratio')
        })),
        props: {
          provider: { type: 'choice', label: label(t('starters.video-or-map.from')), choices: ['youtube', 'vimeo', 'openstreetmap'] },
          address: text(label(t('starters.video-or-map.address-a-youtube-or-vimeo-link-or-an')), { required: true }),
          title: text(label(t('starters.video-or-map.title-says-what-it-shows')), { required: true }),
          ratio: { type: 'choice', label: label(t('starters.video-or-map.shape')), choices: ['16:9', '4:3', '1:1'] }
        },
        slots: {},
        variants: {},
        defaults: { provider: 'youtube', ratio: '16:9', title: say(t('starters.video-or-map.video')) }
      },
      local: {},
      classes: []
    })
  },
  {
    name: 'list',
    label: t('starters.list.label'),
    source: true,
    build: ({ say, label, source }) => {
      const item = itemLink('list', source!)
      return {
        input: {
          label: `${label(t('starters.list.label'))}: ${source!.label}`,
          tree: tree(el('list-root', 'ul', [{
            id: 'list-each',
            type: 'each',
            source: bound('props.items'),
            item: 'item',
            key: formula('item.id'),
            children: [el('list-item', 'li', [item])],
            empty: [el('list-empty', 'li', [show('list-empty-text', 'props.empty')])]
          } as TreeNode])),
          props: {
            items: { type: 'source', source: source!.name, label: label(t('starters.list.which-items-and-how-many')) },
            empty: text(label(t('starters.list.text-when-there-are-none')))
          },
          slots: {},
          variants: { grid: { label: label(t('starters.list.side-by-side')), classes: ['list-grid'] } },
          defaults: { items: { source: source!.name }, empty: say(t('starters.list.nothing-here-yet')) }
        },
        local: { 'list-root': style({ 'display': kw('grid'), 'row-gap': v('space-2'), 'padding-left': px(0), 'list-style-type': kw('none') }) },
        classes: [klass('list-grid', 'List side by side', { 'grid-template-columns': fit(16), 'column-gap': v('space-6') })]
      }
    }
  },
  {
    name: 'cards',
    label: t('starters.cards.label'),
    source: true,
    build: ({ say, label, source }) => {
      const shape = source!
      return {
        input: {
          label: `${label(t('starters.cards.label'))}: ${shape.label}`,
          tree: tree(el('cards-root', 'div', [{
            id: 'cards-each',
            type: 'each',
            source: bound('props.items'),
            item: 'item',
            key: formula('item.id'),
            children: [el('cards-card', 'article', [
              ...(shape.image ? [when('cards-image-if', `!isEmpty(item.${shape.image})`, [el('cards-image', 'img', [], { src: bound(`item.${shape.image}`), alt: literal(say(t('starters.cards.empty'))) })])] : []),
              el('cards-title', 'h3', [itemLink('cards', shape)]),
              ...(shape.text ? [when('cards-text-if', `!isEmpty(item.${shape.text.name})`, [el('cards-text', shape.text.rich ? 'div' : 'p', [show('cards-text-text', `item.${shape.text.name}`)])])] : [])
            ])],
            empty: [el('cards-empty', 'p', [show('cards-empty-text', 'props.empty')])]
          } as TreeNode])),
          props: {
            items: { type: 'source', source: shape.name, label: label(t('starters.cards.which-items-and-how-many')) },
            empty: text(label(t('starters.cards.text-when-there-are-none')))
          },
          slots: {},
          variants: {},
          defaults: { items: { source: shape.name }, empty: say(t('starters.cards.nothing-here-yet')) }
        },
        local: {
          'cards-root': style({ ...stack('space-6'), 'grid-template-columns': fit(16) }),
          'cards-card': style({ ...stack('space-2'), 'align-content': kw('start'), ...sides('padding', v('space-4')), 'background-color': v('color-surface'), ...radius(v('radius')) }),
          'cards-image': style({ 'width': pct(100), 'aspect-ratio': { kind: 'ratio', width: 16, height: 9 }, 'object-fit': kw('cover'), ...radius(v('radius')) }),
          'cards-title': style(themeHeading('text-xl')),
          ...(shape.text ? { 'cards-text': style({ color: v('color-muted') }) } : {})
        },
        classes: []
      }
    }
  },
]

/** The starters that do something for the visitor: search, a form, the language switcher. */
const INTERACTIVE_STARTERS: readonly Starter[] = [
  {
    name: 'search',
    label: t('starters.search.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.search.label')),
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
                  { ...el('search-input', 'input', [], { type: literal('search'), name: literal('q'), autocomplete: literal('off') }), events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: formula('event.value') }] }] } as TreeNode
                ]),
                el('search-button', 'button', [show('search-button-text', 'props.buttonLabel')], { type: literal('submit') })
              ]),
              events: [{ on: 'submit', actions: [{ action: 'searchSite', query: formula('state.query'), results: 'results' }, { action: 'setState', state: 'searched', value: formula('true') }] }]
            } as TreeNode,
            el('search-status', 'output', [when('search-status-if', 'state.searched', [show('search-status-text', 'isEmpty(state.results) ? props.noResults : formatNumber(length(state.results)) + \' \' + props.found')])]),
            el('search-results', 'ol', [{
              id: 'search-each',
              type: 'each',
              source: bound('state.results'),
              item: 'result',
              key: formula('result.url'),
              children: [el('search-result', 'li', [
                el('search-result-link', 'a', [show('search-result-title', 'result.title')], { href: bound('result.url') }),
                el('search-result-excerpt', 'p', [show('search-result-excerpt-text', 'result.excerpt')])
              ])]
            } as TreeNode])
          ])]
        } as TreeNode),
        props: {
          label: text(label(t('starters.search.label-of-the-search-box')), { required: true }),
          buttonLabel: text(label(t('starters.search.button')), { required: true }),
          found: text(label(t('starters.search.after-the-number-of-results')), { required: true }),
          noResults: text(label(t('starters.search.when-nothing-is-found')), { required: true })
        },
        slots: {},
        variants: {},
        defaults: {
          label: say(t('starters.search.search-this-site')),
          buttonLabel: say(t('starters.search.label')),
          found: say(t('starters.search.found')),
          noResults: say(t('starters.search.nothing-found-try-other-words'))
        }
      },
      local: {
        'search-root': style(stack('space-4')),
        'search-form': style({ 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('end'), 'row-gap': v('space-2'), 'column-gap': v('space-2') }),
        'search-label': style({ ...stack('space-1'), 'flex-grow': num(1) }),
        'search-input': style({ ...sides('padding', v('space-2'), v('space-3')), ...themeBorder(), ...radius(v('radius')), 'font-size': v('text-base') }),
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
    label: t('starters.form.label'),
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
            el(`${id}-none`, 'option', [words(`${id}-none-text`, say(t('starters.form.choose')))], { value: literal('') }),
            ...field.options.map((option, at) => el(`${id}-${at}`, 'option', [words(`${id}-${at}-text`, option.label)], { value: literal(option.value) }))
          ], own)
        }
        const type = types[field.type as keyof typeof types] ?? 'text'
        return el(id, 'input', [], { ...own, type: literal(type), ...(field.type === 'date' ? {} : { maxlength: literal(500) }), ...(autocomplete[field.type] ? { autocomplete: literal(autocomplete[field.type]) } : {}) })
      }
      const fields = shape.fields.map((field, at): TreeNode => {
        const id = `form-field-${at}`
        const help = field.help ? [el(`${id}-help`, 'small', [words(`${id}-help-text`, field.help)])] : []
        // Radio buttons: a fieldset named by its legend, one label around each button. Arrow keys move between them, the
        // browser's own; the first one carries `required`, which holds for the whole group.
        if (field.type === 'radio') {
          local[id] = style({ ...stack('space-2'), ...sides('padding', px(0)), ...sides('margin', px(0)), 'border-top-width': px(0), 'border-right-width': px(0), 'border-bottom-width': px(0), 'border-left-width': px(0) })
          local[`${id}-legend`] = style({ ...sides('padding', px(0)), 'margin-bottom': v('space-1') })
          return el(id, 'fieldset', [
            el(`${id}-legend`, 'legend', [words(`${id}-text`, field.label)]),
            ...field.options.map((option, at) => {
              local[`${id}-${at}`] = style({ 'display': kw('flex'), 'align-items': kw('center'), 'column-gap': v('space-2') })
              return el(`${id}-${at}`, 'label', [
                el(`${id}-${at}-control`, 'input', [], { type: literal('radio'), name: literal(field.name), value: literal(option.value), ...(field.required && at === 0 ? { required: literal(true) } : {}) }),
                el(`${id}-${at}-words`, 'span', [words(`${id}-${at}-text`, option.label)])
              ])
            }),
            ...help
          ])
        }
        if (field.type === 'checkbox') {
          local[id] = style({ 'display': kw('flex'), 'align-items': kw('start'), 'column-gap': v('space-2') })
          return el(id, 'label', [el(`${id}-control`, 'input', [], { type: literal('checkbox'), name: literal(field.name), ...(field.required ? { required: literal(true) } : {}) }), el(`${id}-words`, 'span', [words(`${id}-text`, field.label), ...help])])
        }
        local[id] = style(stack('space-1'))
        local[`${id}-control`] = style({ ...sides('padding', v('space-2'), v('space-3')), ...themeBorder(), ...radius(v('radius')), 'font-size': v('text-base') })
        return el(id, 'label', [el(`${id}-words`, 'span', [words(`${id}-text`, field.label)]), control(field, `${id}-control`), ...help])
      })
      return {
        input: {
          label: `${label(t('starters.form.label'))}: ${shape.title}`,
          tree: tree({
            id: 'form-island',
            type: 'island',
            render: 'client',
            state: { status: { type: 'text', initial: literal('') } },
            children: [el('form-root', 'div', [
              introHead('form'),
              {
                ...el('form-form', 'form', [
                  ...fields,
                  // People leave it empty; what a bot fills in is dropped quietly (core's `submitForm`).
                  el('form-honeypot', 'div', [el('form-honeypot-label', 'label', [words('form-honeypot-text', say(t('starters.form.website'))), el('form-honeypot-control', 'input', [], { name: literal('website'), tabindex: literal(-1), autocomplete: literal('off') })])]),
                  ...(shape.consent ? [el('form-consent', 'label', [el('form-consent-control', 'input', [], { type: literal('checkbox'), name: literal('consent'), required: literal(true) }), el('form-consent-words', 'span', [words('form-consent-text', shape.consent)])])] : []),
                  el('form-submit', 'button', [words('form-submit-text', shape.submit)], { type: literal('submit') }),
                  el('form-status', 'output', statusTexts('form-status', {
                    sending: say(t('starters.form.sending')),
                    sent: shape.success,
                    invalid: say(t('starters.form.sending-did-not-work-check-the-fields')),
                    busy: say(t('starters.form.you-just-sent-this-a-few-times-please')),
                    failed: say(t('starters.form.sending-did-not-work-please-try-again'))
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
          ...themeIntroStyles('form'),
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
    label: t('starters.language-switcher.label'),
    build: ({ say, label }) => ({
      input: {
        label: label(t('starters.language-switcher.label')),
        // On a site in one language, nothing: there is nothing to switch to.
        tree: tree(when('languages-if', 'length(page.languages) > 1', [el('languages-root', 'nav', [el('languages-list', 'ul', [{
          id: 'languages-each',
          type: 'each',
          source: bound('page.languages'),
          item: 'language',
          key: formula('language.code'),
          children: [el('languages-item', 'li', [{
            id: 'languages-current-if',
            type: 'if',
            condition: bound('language.current'),
            // The page's own language as text, the others as links to the page in them, each named in its own language.
            // Codes in capitals (UI review 6a); the language's own name is the description, shown on hover and read after the code.
            then: [el('languages-current', 'span', [show('languages-current-text', 'upper(language.code)')], { lang: bound('language.code'), title: bound('language.name') })],
            else: [el('languages-link', 'a', [show('languages-link-text', 'upper(language.code)')], { href: bound('language.url'), hreflang: bound('language.code'), lang: bound('language.code'), title: bound('language.name') })]
          } as TreeNode])]
        } as TreeNode])], { 'aria-label': bound('props.label') })])),
        props: { label: text(label(t('starters.language-switcher.name-for-screen-readers')), { required: true }) },
        slots: {},
        variants: {},
        defaults: { label: say(t('starters.language-switcher.language')) }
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

/** Every starter, in the order the Components screen lists them. */
export const STARTERS: readonly Starter[] = [...PAGE_STARTERS, ...ACCOUNT_STARTERS, ...INTERACTIVE_STARTERS]

// ─── for the service ─────────────────────────────────────────────────────────────────────────────────────────────

/** The starters, as the Components screen lists them, in the admin's language. */
export async function starterList(ctx: ServiceContext, locale: string): Promise<StarterInfo[]> {
  const found = await messages(ctx, locale, { plugin: 'website' })
  return STARTERS.map(starter => ({
    name: starter.name,
    label: found.t(starter.label.$t),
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
    const slug = slugify(form.title)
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

/** `starter` built for a site with these breakpoints, its words (in each language, and labels in the admin's) from `words`. */
export function buildStarter(starter: Starter, options: { words: WordsResolver, sheet: BuildContext['sheet'], source?: SourceShape, form?: FormShape }): BuiltStarter {
  const built = starter.build({
    say: options.words.say,
    label: options.words.label,
    sheet: options.sheet,
    ...(options.source ? { source: options.source } : {}),
    ...(options.form ? { form: options.form } : {})
  })
  return { name: starterKey(starter, options.source?.name, options.form), ...built }
}
