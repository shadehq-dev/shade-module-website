import { bound, columns, el, fit, formula, kw, literal, num, px, radius, rem, row, show, sides, stack, style, tree, v, when, words, themeBorder, themeHeading } from '@shadestack/plugin-sdk/build'
import type { LocalStyle } from '@shadestack/styles'
import type { NodeTree, Translated, TreeNode } from '@shadestack/tree'
import { type Words, button, text } from './helpers'

// ─── the site's starting header and footer ──────────────────────────────────────────────────────────────────────

/** A loop over one of the layout's data sources (server/layout-sources.ts), its items named `name`. */
const fromSource = (id: string, source: string, name: string, children: TreeNode[]): TreeNode =>
  ({ id, type: 'each', source: literal({ source }), item: name, key: formula(`${name}.id`), children }) as TreeNode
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
    // A menu item's link tells screen readers it is the page shown.
    const menuLink = (id: string, of: string) => el(id, 'a', [show(`${id}-text`, `${of}.label`)], { 'href': bound(`${of}.url`), 'aria-current': bound(`${of}.current ? 'page' : null`) })
    return {
      tree: tree(el('header-root', 'header', [el('header-bar', 'div', [
        el('header-brand', 'a', [show('header-brand-text', 'site.name')], { href: bound('site.url') }),
        widget('header-navigation', 'shade:navigation', { label: literal(say({ en: 'Main navigation', nl: 'Hoofdmenu' })), toggleLabel: literal(say({ en: 'Menu', nl: 'Menu' })) }, {
          items: [
            el('header-items', 'ul', [fromSource('header-each', 'website.navigation', 'item', [el('header-item', 'li', [{
              id: 'header-item-if',
              type: 'if',
              condition: bound('isEmpty(item.children)'),
              then: [menuLink('header-link', 'item')],
              // An item with dropdown items opens them: the item itself first, then its children.
              else: [widget('header-dropdown', 'shade:disclosure', { summary: bound('item.label') }, {
                content: [el('header-dropdown-list', 'ul', [
                  el('header-dropdown-self', 'li', [menuLink('header-dropdown-self-link', 'item')]),
                  { id: 'header-children', type: 'each', source: bound('item.children'), item: 'child', key: formula("child.url ?? ''"), children: [el('header-child', 'li', [menuLink('header-child-link', 'child')])] } as TreeNode
                ])]
              })]
            } as TreeNode])])]),
            fromSource('header-cta-each', 'website.cta', 'cta', [link('header-cta', 'cta')]),
            when('header-languages-if', 'length(page.languages) > 1', [el('header-languages', 'ul', [{
              id: 'header-languages-each',
              type: 'each',
              source: bound('page.languages'),
              item: 'language',
              key: formula('language.code'),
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
        'header-root': style({ ...themeBorder(true), 'background-color': v('color-background') }),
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
        el('footer-links', 'ul', [{ id: 'footer-links-each', type: 'each', source: bound('column.links'), item: 'link', key: formula("link.url ?? ''"), children: [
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

