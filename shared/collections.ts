import { defineCollection, jsonValueType, type CollectionAction } from '@shadestack/plugin-sdk/shared'
import type { NodeTree } from '@shadestack/tree'
import type { ThemeTokens } from './theme.ts'

/*
 * The website's content (decision website:0001): pages, the navigation and footer around them, and posts with pages of their
 * own. Collections like any plugin's, with generated tables (`pnpm collections`) in this plugin's migrations. A page's
 * content is a tree of HTML elements and text (editor plan C3), built in the website editor; its form keeps the rest.
 */

/**
 * A page's or a header's or footer's content: a node tree in a json field, which the plugin's own check decides
 * (`website:tree`, server/trees.ts).
 */
const content = { kind: 'json', name: 'content', label: 'Content', check: 'website:tree', valueType: jsonValueType<NodeTree>('NodeTree', '@shadestack/tree') } as const

/**
 * A mark of the page's or part's own styles and animations as this version saw them (`website:design`,
 * server/design.ts): they go live with a version that carries the current mark, and only then. Never edited by hand.
 */
const design = { kind: 'json', name: 'design', label: 'Own styles and animations', check: 'website:design', help: 'Changes when its own styles or animations change, so they go live with it.' } as const

/** The site's pages: each lives at its slug (the empty slug is the home page), in every language (decision 0008). */
export const pages = defineCollection({
  slug: 'website-pages',
  labels: { singular: 'Page', plural: 'Pages' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, allowEmpty: true, unique: true, from: 'title', help: 'Empty for the home page.' },
    {
      kind: 'group',
      name: 'seo',
      label: 'SEO',
      fields: [
        { kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 },
        { kind: 'textarea', name: 'description', label: 'Meta description', maxLength: 320 },
        { kind: 'image', name: 'image', label: 'Social image', aspectRatio: '1200/630' },
        { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' },
        { kind: 'url', name: 'canonical', label: 'Canonical URL' }
      ]
    },
    // Structured data for search engines (JSON-LD): typed presets built from the page's own fields, never free JSON.
    // At most one of each; `server/structured-data.ts` writes them.
    {
      kind: 'group',
      name: 'structuredData',
      label: 'Structured data',
      help: 'Helps search engines understand the page. Only describe what the page itself shows.',
      fields: [
        { kind: 'toggle', name: 'article', label: 'Article', help: 'The page is an article: its title, description, image and dates are used.' },
        { kind: 'text', name: 'articleAuthor', label: 'Article author', maxLength: 120, help: 'Empty: the site name.' },
        { kind: 'toggle', name: 'breadcrumb', label: 'Breadcrumb', help: 'The pages above this one in its address, from the home page down.' },
        {
          kind: 'repeater',
          name: 'faq',
          label: 'Frequently asked questions',
          help: 'Every question and answer must also be visible on the page.',
          max: 20,
          itemLabel: 'question',
          addLabel: 'Add question',
          fields: [
            { kind: 'text', name: 'question', label: 'Question', required: true, maxLength: 300 },
            { kind: 'textarea', name: 'answer', label: 'Answer', required: true, maxLength: 1000 }
          ]
        },
        { kind: 'toggle', name: 'application', label: 'Software application', help: 'The page presents a piece of software: its title, description and image are used.' },
        {
          kind: 'select',
          name: 'applicationCategory',
          label: 'Application category',
          translatable: false,
          options: [
            { label: 'Business', value: 'BusinessApplication' },
            { label: 'Developer tool', value: 'DeveloperApplication' },
            { label: 'Multimedia', value: 'MultimediaApplication' },
            { label: 'Utility', value: 'UtilitiesApplication' },
            { label: 'Web', value: 'WebApplication' }
          ]
        },
        { kind: 'text', name: 'applicationSystem', label: 'Operating system', maxLength: 120, translatable: false, help: 'For example "Linux, macOS, Windows". Empty for a web application.' },
        { kind: 'money', name: 'applicationPriceCents', label: 'Price', min: 0, help: 'Empty for no price; 0 for free.' },
        {
          kind: 'select',
          name: 'applicationCurrency',
          label: 'Currency',
          translatable: false,
          defaultValue: 'EUR',
          options: [{ label: 'Euro', value: 'EUR' }, { label: 'Pound sterling', value: 'GBP' }, { label: 'US dollar', value: 'USD' }]
        }
      ]
    },
    content,
    design,
    // Its header and footer (the site's header and footer as trees, Dimitri, 30 October 2026): the default one of each
    // unless it picks another, or none.
    {
      kind: 'group',
      name: 'layout',
      label: 'Header and footer',
      fields: [
        { kind: 'relation', name: 'header', label: 'Header', to: 'website-parts', help: 'Empty for the default header.' },
        { kind: 'toggle', name: 'noHeader', label: 'No header' },
        { kind: 'relation', name: 'footer', label: 'Footer', to: 'website-parts', help: 'Empty for the default footer.' },
        { kind: 'toggle', name: 'noFooter', label: 'No footer' }
      ]
    },
    // Item templates (decision website:0001): checked by the plugin's save checks (server/pages.ts).
    { kind: 'text', name: 'templateFor', label: 'Template for', maxLength: 64, translatable: false, help: 'A collection with item pages; empty for a normal page.' },
    { kind: 'slug', name: 'itemPath', label: 'Address of the items', help: 'Items live at /<address>/<slug>.' }
  ],
  admin: {
    section: 'website',
    group: 'Website',
    icon: 'i-lucide-file-text',
    listColumns: ['title', 'slug', 'status', 'updatedAt'],
    defaultSort: '-updatedAt'
  },
  // Whether a page is an item template is SHADE's business, not the site's.
  publicApi: { fields: ['title', 'slug', 'seo', 'content'] },
  // Entries with an address of their own: links point at them, data tokens never get them (decision 0010).
  linkable: true,
  templates: { collection: 'templateFor', path: 'itemPath' },
  // One item template per collection, held by the database (W5; pageSaveCheck says which page it is first).
  indexes: [{ fields: ['templateFor'], unique: true }],
  // AI clients edit pages through the page tools (node by node, server/mcp.ts), not the generic collection tools.
  ai: false,
  // A person publishes; the ai role reads and drafts pages through the page tools.
  access: {
    editor: ['read', 'create', 'update', 'publish', 'delete'],
    ai: ['read', 'create', 'update']
  }
})

/**
 * The site's headers and footers (Dimitri, 30 October 2026): trees built in the website editor, like pages, around every
 * page. One default of each kind shows on every page that picks no other (a page's `layout`); others are picked by the
 * pages that want them. What they show of the menu and the footer's links comes from the Navigation and Footer
 * collections, through the data sources `website.navigation`, `website.footer`, `website.social` and
 * `website.footer-info`, so editors keep those screens.
 */
export const parts = defineCollection({
  slug: 'website-parts',
  labels: { singular: 'Header or footer', plural: 'Headers and footers' },
  titleField: 'title',
  fields: [
    { kind: 'text', name: 'title', label: 'Name', required: true, maxLength: 120 },
    { kind: 'select', name: 'kind', label: 'Kind', required: true, options: [{ label: 'Header', value: 'header' }, { label: 'Footer', value: 'footer' }] },
    { kind: 'toggle', name: 'default', label: 'Default', help: 'Shown on every page that picks no other.' },
    content,
    design
  ],
  // One default header and one default footer, held by the database (partSaveCheck says which one it is first).
  indexes: [{ fields: ['kind'], unique: true, where: { default: true } }],
  // Their own screen (Header and footer), not the generic collection list.
  admin: { section: 'website', group: 'Website', icon: 'i-lucide-panels-top-left', hidden: true },
  // Not core's entry tools: the AI makes and changes a header's or footer's tree with the website's tools (partId), as a
  // page's (website:0001's amendment of 27 November 2026). It drafts and makes one; a person publishes it.
  ai: false,
  // The AI moves a header or footer it no longer needs to the trash (Dimitri, 27 November 2026: "Let it delete"),
  // through website_delete_part, which refuses one in use; core's ceiling lets it for this collection only (decision
  // 0010 point 4). Restoring, removing for good and publishing stay a person's.
  aiDeletes: true,
  access: {
    editor: ['read', 'create', 'update', 'publish', 'delete'],
    ai: ['read', 'create', 'update', 'delete']
  }
})

const linkFields = [
  { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 60 },
  { kind: 'link', name: 'link', label: 'Link', required: true }
] as const

/** The header navigation. Its published version is the read API's `navigation` (`NavigationContent`). */
export const navigation = defineCollection({
  slug: 'website-navigation',
  labels: { singular: 'Navigation', plural: 'Navigation' },
  singleton: true,
  fields: [
    {
      kind: 'repeater',
      name: 'items',
      label: 'Menu items',
      max: 12,
      itemLabel: 'label',
      fields: [
        ...linkFields,
        { kind: 'repeater', name: 'children', label: 'Dropdown items', max: 20, itemLabel: 'label', fields: linkFields }
      ]
    },
    {
      kind: 'group',
      name: 'cta',
      label: 'Call-to-action button',
      fields: [
        { kind: 'text', name: 'label', label: 'Label', maxLength: 60 },
        { kind: 'link', name: 'link', label: 'Link' }
      ]
    }
  ],
  admin: { icon: 'i-lucide-menu', section: 'website', group: 'Website' },
  publicApi: {},
  // The AI drafts the menu with core's entry tools (website:0001's amendment of 27 November 2026); a person publishes.
  ai: { read: true, write: true },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'create', 'update'] }
})

/** The footer. Its published version is the read API's `footer` (`FooterContent`). */
export const footer = defineCollection({
  slug: 'website-footer',
  labels: { singular: 'Footer', plural: 'Footer' },
  singleton: true,
  fields: [
    {
      kind: 'repeater',
      name: 'columns',
      label: 'Columns',
      max: 6,
      itemLabel: 'title',
      fields: [
        { kind: 'text', name: 'title', label: 'Title', maxLength: 60 },
        { kind: 'repeater', name: 'links', label: 'Links', max: 20, itemLabel: 'label', fields: linkFields }
      ]
    },
    {
      kind: 'repeater',
      name: 'social',
      label: 'Social links',
      max: 10,
      fields: [
        {
          kind: 'select',
          name: 'platform',
          label: 'Platform',
          required: true,
          options: [
            { label: 'Facebook', value: 'facebook' },
            { label: 'Instagram', value: 'instagram' },
            { label: 'LinkedIn', value: 'linkedin' },
            { label: 'X', value: 'x' },
            { label: 'YouTube', value: 'youtube' },
            { label: 'TikTok', value: 'tiktok' },
            { label: 'GitHub', value: 'github' },
            { label: 'Mastodon', value: 'mastodon' }
          ]
        },
        { kind: 'url', name: 'url', label: 'URL', required: true }
      ]
    },
    { kind: 'textarea', name: 'copyright', label: 'Closing words', help: 'The copyright and anything after it, such as the licence. {year} is replaced with the current year; a blank line starts a new paragraph.', maxLength: 1000 }
  ],
  admin: { icon: 'i-lucide-panel-bottom', section: 'website', group: 'Website' },
  publicApi: {},
  // The AI drafts the footer's columns and closing words with core's entry tools, as the menu; a person publishes.
  ai: { read: true, write: true },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'create', 'update'] }
})

/**
 * The theme (decisions website:0001, 0015): the site's design tokens as the single entry of a collection with drafts, so it is
 * saved as a draft, published, kept in versions and scheduled like any entry. One json field holds every token, checked
 * by the plugin (`website:theme`, server/theme.ts) with `ThemeTokens`, whose hex and font patterns keep the CSS it
 * becomes injection-safe. Its published version is what the site shows; the Theme page is its editor.
 */
export const theme = defineCollection({
  slug: 'website-theme',
  labels: { singular: 'Theme', plural: 'Theme' },
  singleton: true,
  fields: [
    { kind: 'json', name: 'tokens', label: 'Tokens', check: 'website:theme', valueType: jsonValueType<ThemeTokens>('ThemeTokens', '../shared/theme.ts') }
  ],
  admin: { section: 'website', group: 'Website', icon: 'i-lucide-palette', hidden: true, editorRoute: '/plugins/website/theme' },
  // Public anyway through /theme.css: publishing it rebuilds the site, and previews and releases may hold it.
  publicApi: {},
  ai: false,
  // Admins change and publish it, as before it had drafts; editors read it.
  access: { editor: ['read'], ai: ['read', 'update'] }
})

/**
 * Posts (news, blog), each on its own page built from an item template (decision website:0001). A page marked as the
 * posts' template decides how a post looks and where posts live (`/nieuws/<slug>`).
 */
export const posts = defineCollection({
  slug: 'website-posts',
  labels: { singular: 'Post', plural: 'Posts' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date', index: true },
    { kind: 'textarea', name: 'excerpt', label: 'Summary', maxLength: 300, help: 'Shown in lists and as the meta description.' },
    { kind: 'image', name: 'image', label: 'Image' },
    { kind: 'richtext', name: 'body', label: 'Text' },
    {
      kind: 'group',
      name: 'seo',
      label: 'SEO',
      fields: [
        { kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 },
        { kind: 'textarea', name: 'description', label: 'Meta description', maxLength: 320 },
        { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' }
      ]
    }
  ],
  admin: { section: 'website', group: 'Website', icon: 'i-lucide-newspaper', listColumns: ['title', 'date', 'status', 'updatedAt'], defaultSort: '-date' },
  publicApi: {},
  itemPages: true,
  // AI clients may draft posts (MCP); a person publishes. `access.ai` grants the permissions the `ai` option needs.
  ai: { read: true, write: true },
  access: {
    editor: ['read', 'create', 'update', 'publish', 'delete'],
    ai: ['read', 'create', 'update']
  }
})

/** The slugs, as code names them. */
export const PAGES = pages.slug
export const PARTS = parts.slug
export const NAVIGATION = navigation.slug
export const FOOTER = footer.slug
export const POSTS = posts.slug
export const THEME = theme.slug

export const websiteCollections = [pages, navigation, footer, posts, parts, theme]

declare module '@shadestack/plugin-sdk/shared' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction<'website-pages' | 'website-navigation' | 'website-footer' | 'website-posts' | 'website-parts' | 'website-theme'>, true> {}
}
