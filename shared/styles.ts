import type { StyleSheet } from '@shadestack/styles'

/**
 * The site's styles as the editor and the Styles screen read them (`GET /styles`), with the sheet's revision: when it was
 * last saved (ISO 8601), or null while nothing was saved yet. Saving (`PUT /styles`) sends the revision it was based on
 * and is refused with CONFLICT when someone saved since.
 */
export type SavedStyleSheet = StyleSheet & { revision: string | null }

/** The sheet and its revision apart: the sheet is what is edited, the revision what the next save is based on. */
export function splitRevision({ revision, ...sheet }: SavedStyleSheet): { sheet: StyleSheet, revision: string | null } {
  return { sheet, revision }
}
