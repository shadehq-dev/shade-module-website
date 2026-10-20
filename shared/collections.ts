import { defineCollection, type CollectionAction } from '@shadestack/plugin-sdk/shared'

/*
 * The website's content (decision 0059): pages, the navigation and footer around them, and posts with pages of their
 * own. Collections like any plugin's, with generated tables (`pnpm collections`) in this plugin's migrations. Until the
 * website editor comes (editor plan C1), pages are edited as entries: the entry form with the blocks field's editor.
 */

/** The site's pages: each lives at its slug (the empty slug is the home page), in every language (decision 0015). */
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
    { kind: 'blocks', name: 'content', label: 'Content' },
    // Item templates (decision 0013): checked by the plugin's save checks (server/pages.ts).
    { kind: 'text', name: 'templateFor', label: 'Template for', maxLength: 64, translatable: false, help: 'A collection with item pages; empty for a normal page.' },
    { kind: 'slug', name: 'itemPath', label: 'Address of the items', help: 'Items live at /<address>/<slug>.' }
  ],
  admin: {
    group: 'Website',
    icon: 'i-lucide-file-text',
    listColumns: ['title', 'slug', 'status', 'updatedAt'],
    defaultSort: '-updatedAt'
  },
  // Whether a page is an item template is SHADE's business, not the site's.
  publicApi: { fields: ['title', 'slug', 'seo', 'content'] },
  // Entries with an address of their own: links point at them, data tokens never get them (decision 0041).
  linkable: true,
  templates: { collection: 'templateFor', path: 'itemPath' },
  dataBlocks: true,
  // AI clients edit pages through the page tools (block by block, server/mcp.ts), not the generic collection tools.
  ai: false,
  // A person publishes; the ai role reads and drafts pages through the page tools.
  access: {
    editor: ['read', 'create', 'update', 'publish', 'delete'],
    ai: ['read', 'create', 'update']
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
  admin: { icon: 'i-lucide-menu', group: 'Website' },
  publicApi: {},
  // The AI reads the layout for context (website_get_layout), never edits it.
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read'] }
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
    { kind: 'text', name: 'copyright', label: 'Copyright', help: '{year} is replaced with the current year.', maxLength: 200 }
  ],
  admin: { icon: 'i-lucide-panel-bottom', group: 'Website' },
  publicApi: {},
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read'] }
})

/**
 * Posts (news, blog), each on its own page built from an item template (decisions 0013, 0021). A page marked as the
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
  admin: { group: 'Website', icon: 'i-lucide-newspaper', listColumns: ['title', 'date', 'status', 'updatedAt'], defaultSort: '-date' },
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
export const NAVIGATION = navigation.slug
export const FOOTER = footer.slug
export const POSTS = posts.slug

export const websiteCollections = [pages, navigation, footer, posts]

declare module '@shadestack/plugin-sdk/shared' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CollectionAction<'website-pages' | 'website-navigation' | 'website-footer' | 'website-posts'>, true> {}
}
