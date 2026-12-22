import type { StyleSheet, ValueSpec } from '@shadestack/styles'
import { variableChoices, type VariableChoice } from '../../dash/styles.ts'

/** The variables of the types `spec` may reference, by name. */
export function variablesFor(sheet: StyleSheet, spec: ValueSpec): VariableChoice[] {
  return variableChoices(sheet).filter(variable => spec.vars?.includes(variable.type))
}
