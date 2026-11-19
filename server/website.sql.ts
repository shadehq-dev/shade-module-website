import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, teamMemberReference } from '@shadestack/plugin-sdk/server'
import type { StyleSheet } from '@shadestack/styles'
import type { ComponentInterface, NodeTree } from '@shadestack/tree'
import { websitePages, websiteParts } from './collections.generated.sql.ts'
import type { ThemeTokens } from '../shared/theme.ts'

/*
 * The website plugin's own tables (decision 0013), beside its collections' generated ones: the theme, the site's
 * styles (decision 0015) and the local styles of its trees, the component library (editor plan C5) and its components'
 * local styles, redirects
 * (decision 0013), and the accessibility report of each published page (decision 0016).
 */

/** Single row (id = 1). Missing row means `DEFAULT_THEME`. */
export const websiteTheme = pgTable('website_theme', {
  id: integer('id').primaryKey().default(1),
  tokens: jsonb('tokens').$type<ThemeTokens>().notNull(),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('website_theme_singleton', sql`${t.id} = 1`)
])

/**
 * The site's styles (decision 0015), single row (id = 1): breakpoints, container queries, variables and classes as
 * `validateStyles` gave them back, without the local styles (`website_local_styles`). `compiled_css`: what the last
 * publish compiled (`compileStyles`), the trees' local styles included.
 */
export const websiteStyles = pgTable('website_styles', {
  id: integer('id').primaryKey().default(1),
  sheet: jsonb('sheet').$type<Omit<StyleSheet, 'local'>>().notNull(),
  compiledCss: text('compiled_css').notNull().default(''),
  compiledAt: timestamp('compiled_at', { withTimezone: true }),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('website_styles_singleton', sql`${t.id} = 1`)
])

/**
 * One node's own styles (decision 0015), keyed by tree id (the page's id) and node id. Saving a page removes those of
 * its nodes that are gone, in the save's transaction; deleting the page removes all of its own (on delete cascade).
 */
export const websiteLocalStyles = pgTable('website_local_styles', {
  treeId: uuid('tree_id').notNull().references(() => websitePages.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  /** `{ rules }`: a `LocalStyle` as `validateStyles` gave it back. */
  style: jsonb('style').$type<{ rules: unknown[] }>().notNull()
}, t => [
  primaryKey({ columns: [t.treeId, t.nodeId] })
])

/**
 * The component library (decision 0014: components are data, editor plan C5): a stored node tree with typed
 * properties, slots and variants, by the name instances use, and what the editor shows of them (`label`, `labels`).
 * Pages render instances with it, `validateTree` checks pages against its interfaces when they are saved and published,
 * and the accessibility check renders instances with it.
 */
export const websiteComponents = pgTable('website_components', {
  name: text('name').primaryKey(),
  /** Its name in the editor (`Card`); `name` is the id instances use (`card`). */
  label: text('label').notNull().default(''),
  tree: jsonb('tree').$type<NodeTree>().notNull(),
  /** Its typed properties, slots and variants (`ComponentInterface` without what its tree says of itself). */
  interface: jsonb('interface').$type<Pick<ComponentInterface, 'props' | 'slots' | 'variants'>>().notNull(),
  defaults: jsonb('defaults').$type<Record<string, unknown>>().notNull().default({}),
  /** Each variant's classes for the component's top elements and the property defaults it changes. */
  variants: jsonb('variants').$type<Record<string, { classes?: string[], props?: Record<string, unknown> }>>().notNull().default({}),
  defaultVariant: text('default_variant'),
  /** The editor's names of its properties, slots and variants: `{ props: { title: 'Title' } }`. */
  labels: jsonb('labels').$type<ComponentLabels>().notNull().default({}),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** What the editor calls a component's properties, slots and variants, by their names. */
export interface ComponentLabels {
  props?: Record<string, string>
  slots?: Record<string, string>
  variants?: Record<string, string>
}

/**
 * The local styles of a component's own nodes (decision 0015), by component and node: the site's styles' `local`
 * under the tree id `component-<name>`. They go with the component.
 */
export const websiteComponentStyles = pgTable('website_component_styles', {
  component: text('component').notNull().references(() => websiteComponents.name, { onDelete: 'cascade', onUpdate: 'cascade' }),
  nodeId: text('node_id').notNull(),
  /** `{ rules }`: a `LocalStyle` as `validateStyles` gave it back. */
  style: jsonb('style').$type<{ rules: unknown[] }>().notNull()
}, t => [
  primaryKey({ columns: [t.component, t.nodeId] })
])

/**
 * The local styles of the site's headers and footers (the site's header and footer as trees, 30 October 2026), by the
 * part's id, under the tree id `part-<id>`. They go with the part.
 */
export const websitePartStyles = pgTable('website_part_styles', {
  part: uuid('part').notNull().references(() => websiteParts.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  /** `{ rules }`: a `LocalStyle` as `validateStyles` gave it back. */
  style: jsonb('style').$type<{ rules: unknown[] }>().notNull()
}, t => [
  primaryKey({ columns: [t.part, t.nodeId] })
])

/**
 * A page's own styles as its last publish put them live (WS-AI U1): the compiled CSS takes pages' own styles from
 * here, so a change in `website_local_styles` reaches the site only when its page is published (server/design.ts).
 */
export const websitePublishedLocalStyles = pgTable('website_published_local_styles', {
  treeId: uuid('tree_id').notNull().references(() => websitePages.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  style: jsonb('style').$type<{ rules: unknown[] }>().notNull()
}, t => [
  primaryKey({ columns: [t.treeId, t.nodeId] })
])

/** A header's or footer's own styles as its last publish put them live, as a page's are (`website_published_local_styles`). */
export const websitePublishedPartStyles = pgTable('website_published_part_styles', {
  part: uuid('part').notNull().references(() => websiteParts.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  style: jsonb('style').$type<{ rules: unknown[] }>().notNull()
}, t => [
  primaryKey({ columns: [t.part, t.nodeId] })
])

/** Redirects of the site (decision 0013). One per old path. */
export const websiteRedirects = pgTable('website_redirects', {
  id: id(),
  fromPath: text('from_path').notNull().unique(),
  toPath: text('to_path').notNull(),
  status: integer('status').notNull().default(301),
  /** `manual`, `page` (a moved page), `item` (a moved item page), `plugin` (item pages of a switched-off plugin). */
  source: text('source').notNull().default('manual'),
  note: text('note'),
  /**
   * Where this redirect pointed before a plugin was switched off and its item page (this path) was redirected too:
   * re-pointed to keep redirects chain-free, and put back when the plugin is switched on again.
   */
  repointedFrom: text('repointed_from'),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt()
}, t => [
  index('website_redirects_to_path_idx').on(t.toPath)
])

/** The accessibility check's last report of each page, from its last publish (decision 0016): its warnings. */
export const websiteAccessibility = pgTable('website_accessibility', {
  pageId: uuid('page_id').primaryKey().references(() => websitePages.id, { onDelete: 'cascade' }),
  warnings: jsonb('warnings').$type<unknown[]>().notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * A page's interactions (decision 0015, editor plan C7): its tree's `Interaction`s as `validateTreeInteractions` gave
 * them back, kept beside the tree as its local styles are. Saving the page removes those that name nodes it no longer
 * shows; deleting it removes them (on delete cascade).
 */
export const websitePageInteractions = pgTable('website_page_interactions', {
  pageId: uuid('page_id').primaryKey().references(() => websitePages.id, { onDelete: 'cascade' }),
  interactions: jsonb('interactions').$type<unknown[]>().notNull(),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** A component's own interactions (C7), under the tree id `component-<name>`. They go with the component. */
export const websiteComponentInteractions = pgTable('website_component_interactions', {
  component: text('component').primaryKey().references(() => websiteComponents.name, { onDelete: 'cascade', onUpdate: 'cascade' }),
  interactions: jsonb('interactions').$type<unknown[]>().notNull(),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * What a page's last publish made of its interactions and its components' (`pageInteractions`, C7): the JSON the
 * site writes into the page. A page published without any has no row.
 */
export const websitePublishedInteractions = pgTable('website_published_interactions', {
  pageId: uuid('page_id').primaryKey().references(() => websitePages.id, { onDelete: 'cascade' }),
  page: jsonb('page').$type<unknown>().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * A header's or footer's interactions (its Motion tab), under the tree id `part-<id>`, kept as a page's are. They go
 * with the part.
 */
export const websitePartInteractions = pgTable('website_part_interactions', {
  part: uuid('part').primaryKey().references(() => websiteParts.id, { onDelete: 'cascade' }),
  interactions: jsonb('interactions').$type<unknown[]>().notNull(),
  updatedBy: teamMemberReference('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * What a header's or footer's last publish made of its interactions and its components' (`pageInteractions`): the
 * JSON a page carries with the part. A part published without any has no row.
 */
export const websitePublishedPartInteractions = pgTable('website_published_part_interactions', {
  part: uuid('part').primaryKey().references(() => websiteParts.id, { onDelete: 'cascade' }),
  page: jsonb('page').$type<unknown>().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow()
})

export const websiteTables = {
  websiteTheme,
  websiteStyles,
  websiteLocalStyles,
  websiteComponents,
  websiteComponentStyles,
  websitePartStyles,
  websitePublishedLocalStyles,
  websitePublishedPartStyles,
  websiteRedirects,
  websiteAccessibility,
  websitePageInteractions,
  websiteComponentInteractions,
  websitePublishedInteractions,
  websitePartInteractions,
  websitePublishedPartInteractions
}
