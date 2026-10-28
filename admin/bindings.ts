import { createRuntime, describeType, evaluate, FUNCTIONS, parseFormula, printFormula, type ExpressionType, type Span } from '@shadestack/expressions'
import { BINDABLE_ATTRIBUTES, type AttributeSpec } from '@shadestack/tree/html'
import { createExpressionChecker, findNode, type EachNode, type Expression, type ExpressionChecker, type ExpressionPlace, type NodeTree, type Scope, type ValueType } from '@shadestack/tree'
import type { EditorData } from '../shared/data'

/*
 * The website editor's bindings (editor plan C4), without Vue: what a node may read where it stands, the data picker's
 * tree of it with live values, a formula checked as the save checks it, what it shows now, and the formula bar's
 * autocomplete. A page reads its own fields (`entry`), the site (`site`) and the item of each Each it stands in.
 */

type ObjectType = EditorData['types']['entry']

/** The scope a node's own values are read in: the page's fields, the site, and each Each it stands in (not in `empty`). */
export function scopeAt(tree: NodeTree, id: string): Scope {
  const found = findNode(tree, id)
  const scope: Scope = { roots: ['entry', 'site'], items: [], state: [] }
  if (!found) return scope
  // Each ancestor leads down through a list: an Each's item is in scope in its `children`, not in its `empty`.
  return found.ancestors.reduce<Scope>((outer, { node, list }) => node.type === 'each' && list === 'children' ? scopeInside(node, outer) : outer, scope)
}

/** The scope inside an Each (its key, its items' nodes): its item and position added. */
export function scopeInside(each: EachNode, outer: Scope): Scope {
  return { ...outer, items: [...outer.items, { name: each.item, index: each.index, nodeId: each.id, from: each.source, scope: outer }] }
}

/** The checker the save uses, from the editor's data: the page's fields, the site, each source's items. */
export function checkerFor(data: EditorData): ExpressionChecker {
  return createExpressionChecker({
    entry: data.types.entry,
    site: data.types.site,
    sources: source => Object.hasOwn(data.types.sources, source.source) ? data.types.sources[source.source] : undefined
  })
}

const ATTRIBUTE_TYPES: Partial<Record<AttributeSpec['kind'], ValueType>> = { text: 'text', string: 'text', url: 'url', image: 'image', number: 'number', boolean: 'boolean' }

/** The value type an attribute's binding must give (as the save checks it), or null when it can't be bound. */
export function attributeType(spec: AttributeSpec): ValueType | null {
  return BINDABLE_ATTRIBUTES.has(spec.kind) ? ATTRIBUTE_TYPES[spec.kind] ?? null : null
}

// ─── the formula bar ─────────────────────────────────────────────────────────────────────────────

/** A problem with a formula, and the part of it (characters `start` to `end`) to underline. */
export interface FormulaProblem extends Span {
  message: string
}

export type FormulaCheck = { ok: true, expression: Expression } | { ok: false, problems: FormulaProblem[] }

/** A formula typed in the bar, parsed and checked where it stands (`place`), as the save checks it. */
export function checkFormula(text: string, place: ExpressionPlace, checker: ExpressionChecker): FormulaCheck {
  const parsed = parseFormula(text)
  if (!parsed.ok) return { ok: false, problems: [parsed.problem] }
  const found = checker(parsed.expression, place)
  if (!found) return { ok: true, expression: parsed.expression }
  const whole = { start: 0, end: text.length }
  const list = typeof found === 'string' ? [{ message: found }] : Array.isArray(found) ? found : [found as { message: string, at?: string }]
  return { ok: false, problems: list.map(problem => ({ message: problem.message, ...(problem.at !== undefined ? parsed.spans[problem.at] ?? whole : whole) })) }
}

/** An expression as the bar shows it. */
export const formulaOf = (expression: Expression): string => printFormula(expression as never)

// ─── the data picker ─────────────────────────────────────────────────────────────────────────────

/** One name in the data picker: its path (`post.title`), its type in words, its live value, and what it holds. */
export interface DataEntry {
  path: string
  name: string
  /** `text`, `list of images`… (`describeType`). */
  type: string
  /** Its value now, shortened, or undefined when there is none to show. */
  value?: string
  children: DataEntry[]
}

/** What the scope's names hold now: `entry` and `site`, and the first item of each loop (by its Each's id). */
export interface LiveValues {
  entry: Record<string, unknown>
  site: Record<string, unknown>
  items: Record<string, Record<string, unknown> | undefined>
}

/** A value shortened for a label: text as it is, a list by its length; nothing, and records (an image, a link), as nothing. */
export function shortValue(value: unknown, max = 40): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return `[${value.length}]`
  if (typeof value === 'object') return undefined
  const text = String(value).replace(/\s+/g, ' ')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

const MAX_DEPTH = 4

function entriesOf(type: ExpressionType, path: string, value: unknown, depth: number): DataEntry[] {
  const own = type.kind === 'optional' ? type.type : type
  if (own.kind !== 'object' || depth > MAX_DEPTH) return []
  return Object.entries(own.fields).map(([name, field]) => {
    const inner = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined
    const shown = shortValue(inner)
    return { path: `${path}.${name}`, name, type: describeType(field), ...(shown !== undefined ? { value: shown } : {}), children: entriesOf(field, `${path}.${name}`, inner, depth + 1) }
  })
}

/** The data picker's tree for `scope`: the page's fields, the site, then each loop's item (outermost first). */
export function dataTree(scope: Scope, data: EditorData, values: LiveValues): DataEntry[] {
  const roots: DataEntry[] = []
  const root = (name: string, type: ObjectType, value: unknown) => roots.push({ path: name, name, type: describeType(type), children: entriesOf(type, name, value, 1) })
  if (scope.roots.includes('entry')) root('entry', data.types.entry, values.entry)
  if (scope.roots.includes('site')) root('site', data.types.site, values.site)
  for (const item of scope.items) {
    const type = item.from.kind === 'literal' && Object.hasOwn(data.types.sources, item.from.value.source) ? data.types.sources[item.from.value.source] : undefined
    if (type) root(item.name, type, values.items[item.nodeId])
    if (item.index) roots.push({ path: item.index, name: item.index, type: 'number', value: '0', children: [] })
  }
  return roots
}

/** What `expression` shows now with the live values, shortened, or why it can't say (no item yet, a function's refusal). */
export function liveValue(expression: Expression, scope: Scope, values: LiveValues, locale: string, timeZone?: string): { value: string } | { problem: string } {
  const names: Record<string, unknown> = { entry: values.entry, site: values.site }
  for (const item of scope.items) {
    names[item.name] = values.items[item.nodeId] ?? null
    if (item.index) names[item.index] = 0
  }
  try {
    const value = evaluate(expression, names, createRuntime({ locale, ...(timeZone ? { timeZone } : {}) }))
    return { value: shortValue(value, 120) ?? '' }
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) }
  }
}

// ─── autocomplete ────────────────────────────────────────────────────────────────────────────────

/** One suggestion: what it puts in, and how the menu says it. */
export interface Completion {
  insert: string
  label: string
  detail: string
}

/** Every path in the picker's tree, depth first. */
function pathsOf(entries: readonly DataEntry[]): DataEntry[] {
  return entries.flatMap(entry => [entry, ...pathsOf(entry.children)])
}

/**
 * Suggestions for the word ending at `cursor` in `text` (a path like `entry.ti`, or a function's name): the names in
 * scope that start with it, then the functions. The word is replaced by the one chosen (`replaceWord`). At most `max`.
 */
export function completions(text: string, cursor: number, entries: readonly DataEntry[], max = 8): Completion[] {
  const word = /[A-Za-z_$][\w$.]*$/.exec(text.slice(0, cursor))?.[0] ?? ''
  if (!word) return []
  const lower = word.toLowerCase()
  const paths = pathsOf(entries)
    .filter(entry => entry.path.toLowerCase().startsWith(lower) && entry.path !== word)
    .map(entry => ({ insert: entry.path, label: entry.path, detail: entry.value !== undefined ? `${entry.type} · ${entry.value}` : entry.type }))
  const functions = word.includes('.')
    ? []
    : [...FUNCTIONS.values()].filter(fn => fn.name.toLowerCase().startsWith(lower)).map(fn => ({ insert: `${fn.name}(`, label: fn.signature, detail: fn.description }))
  return [...paths, ...functions].slice(0, max)
}

/** `text` with the word ending at `cursor` replaced by `insert`, and where the cursor goes after it. */
export function replaceWord(text: string, cursor: number, insert: string): { text: string, cursor: number } {
  const word = /[A-Za-z_$][\w$.]*$/.exec(text.slice(0, cursor))?.[0] ?? ''
  const start = cursor - word.length
  return { text: text.slice(0, start) + insert + text.slice(cursor), cursor: start + insert.length }
}
