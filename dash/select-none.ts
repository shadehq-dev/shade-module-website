import type { AttributeSpec } from '@shadestack/tree/html'

/*
 * The "none" choice of the admin's selects. Nuxt UI's select (Reka UI underneath) refuses an item whose value is the
 * empty string: it keeps '' for clearing the select to its placeholder, and throws when an item carries it. So the
 * item for none (no form, any key, no default, nowhere, …) carries NONE instead, and each select maps its model at
 * its edge: `toSelect` turns the empty value (or no value) into NONE, `fromSelect` turns NONE back into ''.
 */

/** The value of a select's "none" item; never a name, id, key or attribute value the admin offers. */
export const NONE = '__none'

export interface SelectItem { label: string, value: string }

/** A select's items with a "none" item first, labelled `label`. */
export const withNone = (label: string, items: readonly SelectItem[]): SelectItem[] => [{ label, value: NONE }, ...items]

/** The select's model for `value`: NONE when it is empty or missing. */
export const toSelect = (value: string | null | undefined): string => (value === undefined || value === null || value === '' ? NONE : value)

/** The value a select gives back: '' for the "none" item, any other as it is. */
export const fromSelect = (value: string): string => (value === NONE ? '' : value)

/** The items of an attribute's select in the element settings: none, then each value of an enumerated attribute. */
export const attributeItems = (spec: AttributeSpec, noneLabel: string): SelectItem[] => withNone(noneLabel, spec.kind === 'enum' ? spec.values.map(value => ({ label: value, value })) : [])
