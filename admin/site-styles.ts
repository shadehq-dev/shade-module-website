import {
  CLASS_ID,
  isObjectMember,
  KEY,
  VARIABLE_NAME,
  VARIABLE_SPECS,
  type Breakpoint,
  type ContainerQuery,
  type Mode,
  type StyleRule,
  type StyleSheet,
  type StyleValue,
  type Variable,
  type VariableCollection,
  type VariableType
} from '@shadestack/styles'
import { startingValue, valueChoices } from './styles.ts'

/*
 * The Site styles screen's own logic (editor plan C3, decision 0015), apart from its screen so it can be tested: the
 * site's variable collections and their variables, its breakpoints and container queries, where each is used, and
 * renaming a variable with every reference to it. Every function gives a new sheet and leaves the one it was given
 * alone. Removing what is still used is refused by the screen (it lists the uses) and by `validateStyles` on save; the
 * theme's collection (`theme`) is the Theme screen's and never changed here.
 */

/** The theme's collection: shown, never changed here (the Theme screen changes it). */
export const THEME_COLLECTION = 'theme'

/** Where something is used: a class's rules, a node's local styles (by page and node), or another variable's value. */
export type StyleUse
  = | { kind: 'class', id: string, name: string }
    | { kind: 'local', treeId: string, nodeId: string }
    | { kind: 'variable', name: string }

/** Each class and node's local styles with its rules, as a use. */
function sources(sheet: StyleSheet): { use: StyleUse, rules: readonly StyleRule[] }[] {
  return [
    ...sheet.classes.map(item => ({ use: { kind: 'class' as const, id: item.id, name: item.name }, rules: item.rules })),
    ...Object.entries(sheet.local ?? {}).flatMap(([treeId, nodes]) => Object.entries(nodes).map(([nodeId, style]) => ({ use: { kind: 'local' as const, treeId, nodeId }, rules: style.rules })))
  ]
}

/** Whether `value`, or anything inside it (a shadow's colour, a gradient's stop, a list's item), is `var(--name)`. */
function refersTo(value: unknown, name: string): boolean {
  if (Array.isArray(value)) return value.some(item => refersTo(item, name))
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (record.kind === 'var' && record.name === name) return true
  return Object.values(record).some(item => refersTo(item, name))
}

/** Where variable `name` is used: in rules, and in other variables' values. */
export function variableUses(sheet: StyleSheet, name: string): StyleUse[] {
  const uses: StyleUse[] = sources(sheet).filter(({ rules }) => rules.some(rule => refersTo(rule.declarations, name))).map(({ use }) => use)
  for (const collection of sheet.variables) {
    for (const variable of collection.variables) {
      if (variable.name !== name && refersTo(variable.values, name)) uses.push({ kind: 'variable', name: variable.name })
    }
  }
  return uses
}

/** Where breakpoint `id` is used: the classes and local styles with a rule at it. */
export function breakpointUses(sheet: StyleSheet, id: string): StyleUse[] {
  return sources(sheet).filter(({ rules }) => rules.some(rule => rule.breakpoint === id)).map(({ use }) => use)
}

/** Where container query `id` is used: the classes and local styles with a rule under it. */
export function containerUses(sheet: StyleSheet, id: string): StyleUse[] {
  return sources(sheet).filter(({ rules }) => rules.some(rule => rule.container === id)).map(({ use }) => use)
}

/**
 * Whether the site's starting point (desktop-first or mobile-first) may be switched: only while no rule is set at a
 * breakpoint, since switching turns what every breakpoint means around.
 */
export function canSwitchBase(sheet: StyleSheet): boolean {
  return !sources(sheet).some(({ rules }) => rules.some(rule => rule.breakpoint !== undefined))
}

/** The sheet starting from the other end. Its breakpoints are kept; refused while rules use them (`canSwitchBase`). */
export function withBase(sheet: StyleSheet, base: StyleSheet['base']): StyleSheet {
  if (base === sheet.base) return sheet
  if (!canSwitchBase(sheet)) throw new Error('Styles are set at breakpoints: the starting point can no longer be switched')
  return { ...sheet, base }
}

/** An id for `label` that `pattern` takes (`Tablet wide` is `tablet-wide`), numbered when `taken` has it. */
export function keyFor(label: string, taken: Iterable<string>, pattern: RegExp = KEY, fallback = 'item'): string {
  const max = pattern === VARIABLE_NAME ? 60 : 28
  let base = label.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max)
  if (!/^[a-z]/.test(base)) base = `${fallback}${base ? `-${base}` : ''}`.slice(0, max)
  if (isObjectMember(base)) base = `${fallback}-${base}`
  const used = new Set(taken)
  let id = base
  for (let number = 2; used.has(id); number++) id = `${base}-${number}`
  return id
}

// ─── breakpoints and container queries ──────────────────────────────────────────────────────────

/** The sheet with a new breakpoint named `label` at `width` pixels. */
export function withNewBreakpoint(sheet: StyleSheet, label: string, width: number): StyleSheet {
  const id = keyFor(label, sheet.breakpoints.map(point => point.id), KEY, 'screen')
  return { ...sheet, breakpoints: [...sheet.breakpoints, { id, label: label.trim() || id, width }] }
}

/** The sheet with breakpoint `id` changed (its label, its width); its id, which rules name, stays. */
export function withBreakpoint(sheet: StyleSheet, id: string, patch: Partial<Pick<Breakpoint, 'label' | 'width'>>): StyleSheet {
  return { ...sheet, breakpoints: sheet.breakpoints.map(point => (point.id === id ? { ...point, ...patch } : point)) }
}

/** The sheet without breakpoint `id`; refused while rules use it (`breakpointUses`). */
export function withoutBreakpoint(sheet: StyleSheet, id: string): StyleSheet {
  if (breakpointUses(sheet, id).length) throw new Error(`The breakpoint "${id}" is still used`)
  return { ...sheet, breakpoints: sheet.breakpoints.filter(point => point.id !== id) }
}

/** The sheet with a new container query on class `container`, named `label`, for widths from `minWidth` (and to `maxWidth`). */
export function withNewContainer(sheet: StyleSheet, label: string, container: string, minWidth?: number, maxWidth?: number): StyleSheet {
  if (!CLASS_ID.test(container)) throw new Error(`"${container}" is not a class`)
  const id = keyFor(label, (sheet.containers ?? []).map(item => item.id), KEY, 'container')
  const query: ContainerQuery = { id, label: label.trim() || id, container, ...(minWidth === undefined ? {} : { minWidth }), ...(maxWidth === undefined ? {} : { maxWidth }) }
  return { ...sheet, containers: [...(sheet.containers ?? []), query] }
}

/** The sheet with container query `id` changed; a width given as null is taken out. */
export function withContainerQuery(sheet: StyleSheet, id: string, patch: { label?: string, container?: string, minWidth?: number | null, maxWidth?: number | null }): StyleSheet {
  return {
    ...sheet,
    containers: (sheet.containers ?? []).map((item) => {
      if (item.id !== id) return item
      const next: ContainerQuery = { ...item }
      if (patch.label !== undefined) next.label = patch.label
      if (patch.container !== undefined) next.container = patch.container
      for (const key of ['minWidth', 'maxWidth'] as const) {
        if (patch[key] === null) delete next[key]
        else if (patch[key] !== undefined) next[key] = patch[key]
      }
      return next
    })
  }
}

/** The sheet without container query `id`; refused while rules use it (`containerUses`). */
export function withoutContainer(sheet: StyleSheet, id: string): StyleSheet {
  if (containerUses(sheet, id).length) throw new Error(`The container query "${id}" is still used`)
  const containers = (sheet.containers ?? []).filter(item => item.id !== id)
  const { containers: _containers, ...rest } = sheet
  return containers.length ? { ...rest, containers } : rest
}

// ─── variables ──────────────────────────────────────────────────────────────────────────────────

const allVariableNames = (sheet: StyleSheet) => sheet.variables.flatMap(collection => collection.variables.map(variable => variable.name))
const mapCollection = (sheet: StyleSheet, id: string, change: (collection: VariableCollection) => VariableCollection): StyleSheet => {
  if (id === THEME_COLLECTION) throw new Error('The theme\'s variables are changed on the Theme screen')
  return { ...sheet, variables: sheet.variables.map(collection => (collection.id === id ? change(collection) : collection)) }
}

/** The sheet with a new collection named `label`, with a dark mode or not. */
export function withNewCollection(sheet: StyleSheet, label: string, dark: boolean): { sheet: StyleSheet, id: string } {
  const id = keyFor(label, sheet.variables.map(collection => collection.id), KEY, 'collection')
  const modes: Mode[] = dark ? ['light', 'dark'] : ['light']
  return { sheet: { ...sheet, variables: [...sheet.variables, { id, label: label.trim() || id, modes, variables: [] }] }, id }
}

/** The sheet with collection `id` renamed (its label; its id stays). */
export function withCollectionLabel(sheet: StyleSheet, id: string, label: string): StyleSheet {
  const trimmed = label.trim()
  return trimmed ? mapCollection(sheet, id, collection => ({ ...collection, label: trimmed })) : sheet
}

/** The sheet with collection `id`'s dark mode on (its variables start dark as light) or off (their dark values go). */
export function withDarkMode(sheet: StyleSheet, id: string, dark: boolean): StyleSheet {
  return mapCollection(sheet, id, (collection) => {
    if (dark === collection.modes.includes('dark')) return collection
    if (dark) return { ...collection, modes: ['light', 'dark'] }
    return { ...collection, modes: ['light'], variables: collection.variables.map(variable => ({ ...variable, values: { light: variable.values.light! } })) }
  })
}

/** The sheet without collection `id`; refused while any of its variables is used outside it. */
export function withoutCollection(sheet: StyleSheet, id: string): StyleSheet {
  if (id === THEME_COLLECTION) throw new Error('The theme\'s variables are changed on the Theme screen')
  const collection = sheet.variables.find(item => item.id === id)
  if (!collection) return sheet
  const own = new Set(collection.variables.map(variable => variable.name))
  const used = collection.variables.some(variable => variableUses(sheet, variable.name).some(use => !(use.kind === 'variable' && own.has(use.name))))
  if (used) throw new Error(`A variable of "${collection.label ?? id}" is still used`)
  return { ...sheet, variables: sheet.variables.filter(item => item.id !== id) }
}

/** A value a new variable of `type` starts with, which the type takes. */
export function startingVariableValue(type: VariableType): StyleValue {
  const spec = VARIABLE_SPECS[type]
  const choice = valueChoices(spec).find(item => item !== 'var' && item !== 'keyword') ?? 'keyword'
  return startingValue(choice, spec) ?? { kind: 'keyword', value: spec.keywords?.[0] ?? 'none' }
}

/** The sheet with a new variable named after `label` in collection `id`, of `type`, and its name (`--<name>`). */
export function withNewVariable(sheet: StyleSheet, id: string, label: string, type: VariableType): { sheet: StyleSheet, name: string } {
  const name = keyFor(label, allVariableNames(sheet), VARIABLE_NAME, type)
  const value = startingVariableValue(type)
  const next = mapCollection(sheet, id, collection => ({
    ...collection,
    variables: [...collection.variables, { name, type, label: label.trim() || name, values: Object.fromEntries(collection.modes.map(mode => [mode, value])) as Variable['values'] }]
  }))
  return { sheet: next, name }
}

/** The sheet with variable `name`'s value in `mode` (in its own collection). */
export function withVariableValue(sheet: StyleSheet, name: string, mode: Mode, value: StyleValue): StyleSheet {
  const collection = sheet.variables.find(item => item.variables.some(variable => variable.name === name))
  if (!collection) throw new Error(`There is no variable "--${name}"`)
  return mapCollection(sheet, collection.id, item => ({
    ...item,
    variables: item.variables.map(variable => (variable.name === name ? { ...variable, values: { ...variable.values, [mode]: value } } : variable))
  }))
}

/** The sheet with variable `name`'s label (what the editor shows) changed. */
export function withVariableLabel(sheet: StyleSheet, name: string, label: string): StyleSheet {
  const collection = sheet.variables.find(item => item.variables.some(variable => variable.name === name))
  const trimmed = label.trim()
  if (!collection || !trimmed) return sheet
  return mapCollection(sheet, collection.id, item => ({ ...item, variables: item.variables.map(variable => (variable.name === name ? { ...variable, label: trimmed } : variable)) }))
}

/** `value` with every `var(--from)` in it, however deep, made `var(--to)`. */
function renamed<T>(value: T, from: string, to: string): T {
  if (Array.isArray(value)) return value.map(item => renamed(item, from, to)) as T
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  if (record.kind === 'var' && record.name === from) return { ...record, name: to } as T
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, renamed(item, from, to)])) as T
}

/**
 * The sheet with variable `from` named `to` (its custom property `--to`), and every reference to it rewritten: in
 * classes, local styles and other variables' values (decision 0015). Refused for a name another variable has, one
 * that isn't a variable name, or one under SHADE's prefix.
 */
export function withVariableName(sheet: StyleSheet, from: string, to: string): StyleSheet {
  if (from === to) return sheet
  if (!VARIABLE_NAME.test(to) || to.startsWith('shade-')) throw new Error(`"${to}" can't be a variable name: lowercase letters, digits and dashes, starting with a letter`)
  if (allVariableNames(sheet).includes(to)) throw new Error(`Another variable is called "--${to}"`)
  const collection = sheet.variables.find(item => item.variables.some(variable => variable.name === from))
  if (!collection) throw new Error(`There is no variable "--${from}"`)
  if (collection.id === THEME_COLLECTION) throw new Error('The theme\'s variables are changed on the Theme screen')
  const variables = sheet.variables.map(item => ({
    ...item,
    variables: item.variables.map(variable => ({ ...(variable.name === from ? { ...variable, name: to } : variable), values: renamed(variable.values, from, to) }))
  }))
  const classes = sheet.classes.map(item => ({ ...item, rules: renamed(item.rules, from, to) }))
  return { ...sheet, variables, classes, ...(sheet.local ? { local: renamed(sheet.local, from, to) } : {}) }
}

/** The sheet without variable `name`; refused while it is used (`variableUses`). */
export function withoutVariable(sheet: StyleSheet, name: string): StyleSheet {
  if (variableUses(sheet, name).length) throw new Error(`The variable "--${name}" is still used`)
  const collection = sheet.variables.find(item => item.variables.some(variable => variable.name === name))
  if (!collection) return sheet
  return mapCollection(sheet, collection.id, item => ({ ...item, variables: item.variables.filter(variable => variable.name !== name) }))
}
