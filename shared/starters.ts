import * as z from 'zod'
import { SourceName } from '@shadestack/tree'

/*
 * The starter components (editor plan C5b) as the Components screen speaks of them: the former blocks rebuilt from
 * elements, which an admin adds to the library when they choose.
 */

/** A starter, in the admin's language. */
export interface StarterInfo {
  name: string
  label: string
  /** The starters added with it, when the library lacks them: the components its slots take (`faq-item`). */
  requires?: string[]
  /** Whether it loops over a data source, chosen when it is added; then it can be added once per source. */
  source?: boolean
  /** Whether it is built from a published form, chosen when it is added; then it can be added once per form (C5c). */
  form?: boolean
  /** Whether the library has it already (never for one with a source: it is added once per source). */
  added?: boolean
  /** The plugin that gives it, when another plugin does (SHADE decision 0009), and what it is for, in the admin's language. */
  plugin?: string
  description?: string
}

/** Adding a starter: the admin's language for its labels, for List and Cards the data source they show, for Form its form. */
export const AddStarterInput = z.strictObject({
  locale: z.string().trim().min(2).max(35).regex(/^[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8})*$/, 'A language tag such as en or nl-BE').default('en'),
  source: SourceName.optional(),
  form: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'The id of a form').optional()
})
export type AddStarterInput = z.input<typeof AddStarterInput>

/** A text: its key in the giving plugin's locale files (`locales/<language>.json`), written `{ $t: 'starters.cart.title' }`. */
const Words = z.strictObject({ $t: z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+$/, 'A text key such as starters.cart.title') })

/**
 * A starter another plugin gives the editor (`contributes: { website: { starters: [...] } }`, SHADE decision 0009): a
 * component as data, added to the library when an admin chooses, like the website's own starters. Its `name` starts
 * with the giving plugin's (`appointments-booking`), so plugins never take each other's names. Its texts, in the tree,
 * its properties' defaults and its labels, are keys in its own locale files (`{ $t: 'starters.cart.title' }`): when it is added, each of
 * the site's languages takes its own text, or the English. Its tree, styles and classes are checked when it is added, as any
 * component's, so a plugin can't give what an admin couldn't build.
 */
export const ContributedStarter = z.strictObject({
  name: z.string().min(1).max(54).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'A name such as appointments-booking'),
  label: Words,
  description: Words,
  /** Its contributed starters it holds in its slots, added with it when the library lacks them. */
  requires: z.array(z.string().max(54)).max(8).optional(),
  component: z.strictObject({
    tree: z.unknown(),
    props: z.record(z.string(), z.strictObject({ type: z.string(), label: Words }).loose()).default({}),
    slots: z.record(z.string(), z.strictObject({ label: Words, allow: z.array(z.string()).optional() })).default({}),
    variants: z.record(z.string(), z.strictObject({ label: Words, classes: z.array(z.string()).optional() })).default({}),
    defaultVariant: z.string().optional(),
    defaults: z.record(z.string(), z.json()).default({})
  }),
  /** Its elements' own styles, by node id (`@shadestack/styles`' `LocalStyle`). */
  local: z.record(z.string(), z.unknown()).default({}),
  /** Its variants' classes (`StyleClass`), added to the site's styles when it lacks them. */
  classes: z.array(z.unknown()).max(32).default([])
})
export type ContributedStarter = z.infer<typeof ContributedStarter>

/** What the website plugin accepts under `starters`: a plugin's starters. */
export const ContributedStarters = z.array(ContributedStarter).max(20)
