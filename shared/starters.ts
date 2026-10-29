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
}

/** Adding a starter: the admin's language for its labels, for List and Cards the data source they show, for Form its form. */
export const AddStarterInput = z.strictObject({
  locale: z.enum(['en', 'nl']).default('en'),
  source: SourceName.optional(),
  form: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'The id of a form').optional()
})
export type AddStarterInput = z.input<typeof AddStarterInput>
