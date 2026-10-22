import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, teamMemberReference, type ThemeTokens } from '@shadestack/plugin-sdk/server'
import type { StyleSheet } from '@shadestack/styles'
import type { ComponentInterface, NodeTree } from '@shadestack/tree'
import { websitePages } from './collections.generated.sql'

/*
 * The website plugin's own tables (decision 0013), beside its collections' generated ones: the theme, the site's
 * styles (decision 0015) and the local styles of its trees, the component library (editor plan C5 fills it), redirects
 * (decision 0013), the site's deploy log, and the accessibility report of each published page (decision 0016).
 */

/** Single row (id = 1). Missing row means `DEFAULT_THEME` and no custom CSS. */
export const websiteTheme = pgTable('website_theme', {
  id: integer('id').primaryKey().default(1),
  tokens: jsonb('tokens').$type<ThemeTokens>().notNull(),
  /** The client's own CSS, layered on top of the theme (decision 0013). */
  customCss: text('custom_css').notNull().default(''),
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
 * The component library (decision 0014: components are data, editor plan C5): a stored node tree with its property
 * defaults, by the name instances use. Read on publish: the accessibility check renders instances with it, and
 * `validateTree` checks the page against its interfaces.
 */
export const websiteComponents = pgTable('website_components', {
  name: text('name').primaryKey(),
  tree: jsonb('tree').$type<NodeTree>().notNull(),
  /** Its typed properties, slots and variants (`ComponentInterface` without what its tree says of itself). */
  interface: jsonb('interface').$type<Pick<ComponentInterface, 'props' | 'slots' | 'variants'>>().notNull(),
  defaults: jsonb('defaults').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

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

/** The site's deploy log: one row per call of its deploy webhook (a gathered burst of rebuild requests). */
export const websiteDeploys = pgTable('website_deploys', {
  id: id(),
  /** `pending`, `sent` or `failed`. */
  status: text('status', { enum: ['pending', 'sent', 'failed'] }).notNull().default('pending'),
  reasons: jsonb('reasons').$type<string[]>().notNull(),
  responseStatus: integer('response_status'),
  error: text('error'),
  requestedById: teamMemberReference('requested_by_id'),
  createdAt: createdAt(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** The builder's report of the build that took this deploy (null: not reported, or a builder that never does). */
  buildStatus: text('build_status', { enum: ['succeeded', 'failed'] }),
  buildError: text('build_error'),
  builtAt: timestamp('built_at', { withTimezone: true })
}, t => [
  index('website_deploys_created_at_idx').on(t.createdAt)
])

/** The accessibility check's last report of each page, from its last publish (decision 0016): its warnings. */
export const websiteAccessibility = pgTable('website_accessibility', {
  pageId: uuid('page_id').primaryKey().references(() => websitePages.id, { onDelete: 'cascade' }),
  warnings: jsonb('warnings').$type<unknown[]>().notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow()
})

export const websiteTables = { websiteTheme, websiteStyles, websiteLocalStyles, websiteComponents, websiteRedirects, websiteDeploys, websiteAccessibility }
