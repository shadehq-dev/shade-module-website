import { slugify } from '@shadestack/plugin-sdk/shared'
import {
  ABSOLUTE_UNITS,
  AREA_NAME,
  breakpointsInOrder,
  CLASS_ID,
  DEFAULT_FLUID_RANGE,
  islandKey,
  isObjectMember,
  isReserved,
  PROPERTIES,
  RESERVED_AREA_NAMES,
  RESERVED_CLASS_PREFIXES,
  supportsKey,
  type IslandCondition,
  type LengthUnit,
  type MediaCondition,
  type PropertyGroup,
  type PropertySpec,
  type PseudoElement,
  type SingleValue,
  type State,
  type StateNumberValue,
  type StyleRule,
  type StyleSheet,
  type StyleSource,
  type StyleValue,
  type SupportsCondition,
  type VariableType,
  type ValueSpec
} from '@shadestack/styles'

/*
 * The style panel's own logic (editor plan C3, decision 0015), apart from its screens so it can be tested: which rule
 * a change goes to, changing one declaration of a class or of a node's local styles, new classes, the screens the
 * editor previews, and the kinds of value each property takes. Every function gives a new sheet and leaves the one it
 * was given alone, so the editor's history keeps each step; the editor runs `validateStyles` on the result.
 */

/**
 * Where a change goes besides its source: its condition (the breakpoint, null for the base, or a container query, a
 * visitor's setting, a feature test or an island's state; at most one of them is set), the state, the pseudo-element.
 */
export interface RuleContext {
  breakpoint: string | null
  container: string | null
  media: MediaCondition | null
  supports: SupportsCondition | null
  island: IslandCondition | null
  state: State | null
  pseudo: PseudoElement | null
}

const sameTest = (sheet: StyleSheet, a: SupportsCondition | undefined, b: SupportsCondition | null) =>
  a === undefined || b === null ? a === undefined && b === null : supportsKey(sheet, a) === supportsKey(sheet, b)

const sameContext = (sheet: StyleSheet, rule: StyleRule, context: RuleContext) =>
  (rule.breakpoint ?? null) === context.breakpoint && (rule.container ?? null) === context.container
  && (rule.media ?? null) === context.media && sameTest(sheet, rule.supports, context.supports)
  && (rule.island ? islandKey(rule.island) : null) === (context.island ? islandKey(context.island) : null)
  && (rule.state ?? null) === context.state && (rule.pseudo ?? null) === context.pseudo

/** The rules of a class or of a node's local styles; none when it has none (yet). */
export function rulesOf(sheet: StyleSheet, source: StyleSource): readonly StyleRule[] {
  if (source.kind === 'class') return sheet.classes.find(item => item.id === source.id)?.rules ?? []
  return sheet.local?.[source.treeId]?.[source.nodeId]?.rules ?? []
}

/** The source's rule for exactly this context, if it has one. */
export function ruleFor(sheet: StyleSheet, source: StyleSource, context: RuleContext): StyleRule | undefined {
  return rulesOf(sheet, source).find(rule => sameContext(sheet, rule, context))
}

/**
 * The sheet with `property` set to `value` (null: cleared) in `source`'s rule for `context`. The rule is made when
 * needed and goes when it is left empty; a node's local styles are made the same way and go when they have no rule
 * left. A class must exist (`withNewClass`).
 */
export function withDeclaration(sheet: StyleSheet, source: StyleSource, context: RuleContext, property: string, value: StyleValue | null): StyleSheet {
  const rules = [...rulesOf(sheet, source)]
  const at = rules.findIndex(rule => sameContext(sheet, rule, context))
  const declarations = { ...(at < 0 ? {} : rules[at]!.declarations) }
  if (value === null) delete declarations[property]
  else declarations[property] = value
  const rule: StyleRule = {
    ...(context.breakpoint ? { breakpoint: context.breakpoint } : {}),
    ...(context.container ? { container: context.container } : {}),
    ...(context.media ? { media: context.media } : {}),
    ...(context.supports ? { supports: context.supports } : {}),
    ...(context.island ? { island: context.island } : {}),
    ...(context.state ? { state: context.state } : {}),
    ...(context.pseudo ? { pseudo: context.pseudo } : {}),
    declarations
  }
  if (!Object.keys(declarations).length) {
    if (at >= 0) rules.splice(at, 1)
  } else if (at < 0) {
    rules.push(rule)
  } else {
    rules[at] = rule
  }
  if (source.kind === 'class') {
    if (!sheet.classes.some(item => item.id === source.id)) throw new Error(`There is no class "${source.id}"`)
    return { ...sheet, classes: sheet.classes.map(item => (item.id === source.id ? { ...item, rules } : item)) }
  }
  const tree = { ...sheet.local?.[source.treeId] }
  if (rules.length) tree[source.nodeId] = { rules }
  else delete tree[source.nodeId]
  const local = { ...sheet.local }
  if (Object.keys(tree).length) local[source.treeId] = tree
  else delete local[source.treeId]
  const { local: _local, ...rest } = sheet
  return Object.keys(local).length ? { ...rest, local } : rest
}

/**
 * A class id for `name`: its letters and digits, lowercased, with dashes between words (`Button primary` is
 * `button-primary`), never under SHADE's prefixes (`shade-`, `site-`), and numbered when the sheet has it already.
 */
export function classIdFor(sheet: StyleSheet, name: string): string {
  let base = slugify(name, 56) || 'class'
  if (isReserved(base, RESERVED_CLASS_PREFIXES) || isObjectMember(base)) base = `c-${base}`
  const taken = new Set(sheet.classes.map(item => item.id))
  let id = base
  for (let number = 2; taken.has(id); number++) id = `${base}-${number}`
  if (!CLASS_ID.test(id)) throw new Error(`"${name}" can't be a class name`)
  return id
}

/**
 * The class a link added in the editor takes (UI review 6c): a site has no rules for every `a` (decision 0015 point 19,
 * no free selectors), so links look like links through this class: the theme's colour, underlined, thicker on hover.
 * Added to the site's styles the first time a link is added, then the site's to change like any other class.
 */
export const LINK_CLASS = 'link'

/** The sheet with the Link class, added if it has none yet. */
export function withLinkClass(sheet: StyleSheet): StyleSheet {
  if (sheet.classes.some(item => item.id === LINK_CLASS)) return sheet
  // The theme's colour when the site's styles have it (a site's always do), else the text's own.
  const primary = sheet.variables.some(collection => collection.variables.some(variable => variable.name === 'color-primary'))
  return { ...sheet, classes: [...sheet.classes, { id: LINK_CLASS, name: 'Link', rules: [
    { declarations: {
      ...(primary ? { color: { kind: 'var', name: 'color-primary' } } : {}),
      'text-decoration-line': { kind: 'keyword', value: 'underline' },
      'text-underline-offset': { kind: 'length', value: 0.15, unit: 'em' }
    } },
    { state: 'hover', declarations: { 'text-decoration-thickness': { kind: 'length', value: 2, unit: 'px' } } }
  ] }] }
}

/** The sheet with a new class named `name`, last in the cascade, and its id. */
export function withNewClass(sheet: StyleSheet, name: string): { sheet: StyleSheet, id: string } {
  const id = classIdFor(sheet, name)
  return { sheet: { ...sheet, classes: [...sheet.classes, { id, name: name.trim().slice(0, 64) || id, rules: [] }] }, id }
}

/** The sheet with class `id` named `name` (what the editor shows; its id and the elements carrying it stay). */
export function withClassName(sheet: StyleSheet, id: string, name: string): StyleSheet {
  const trimmed = name.trim().slice(0, 64)
  if (!trimmed) return sheet
  return { ...sheet, classes: sheet.classes.map(item => (item.id === id ? { ...item, name: trimmed } : item)) }
}

/** The sheet with class `id` a query container (or not), for container queries on it. */
export function withContainer(sheet: StyleSheet, id: string, container: 'inline-size' | 'size' | null): StyleSheet {
  return {
    ...sheet,
    classes: sheet.classes.map((item) => {
      if (item.id !== id) return item
      const { container: _container, ...rest } = item
      return container ? { ...rest, container } : rest
    })
  }
}

// ─── the screens the editor previews ─────────────────────────────────────────────────────────────

/** A screen the canvas shows: its width (null: the full width) and the breakpoint whose rules it edits (null: the base). */
export interface Viewport {
  id: string
  width: number | null
  breakpoint: string | null
  label?: string | undefined
}

/**
 * The screens to preview, each editing the rules of what applies there (`breakpoint`, as the cascade has it):
 * desktop-first, the full width is the base and each breakpoint follows at its width, widest first; mobile-first, the
 * base is the narrowest screen (the sheet's fluid range starts there) and each breakpoint follows at its width,
 * narrowest first.
 */
export function viewportsOf(sheet: Pick<StyleSheet, 'base' | 'breakpoints' | 'fluid'>): Viewport[] {
  const breakpoints = breakpointsInOrder(sheet).map(point => ({ id: point.id, width: point.width, breakpoint: point.id, label: point.label }))
  if (sheet.base === 'mobile-first') {
    return [{ id: 'base', width: (sheet.fluid ?? DEFAULT_FLUID_RANGE).minViewport, breakpoint: null }, ...breakpoints]
  }
  return [{ id: 'full', width: null, breakpoint: null }, ...breakpoints]
}

// ─── properties and their values ────────────────────────────────────────────────────────────────

/** The panel's sections, in their order, each with its properties in the allow-list's order. */
export const GROUPS: readonly PropertyGroup[] = ['layout', 'flex', 'grid', 'columns', 'size', 'spacing', 'position', 'scroll', 'typography', 'background', 'border', 'effects', 'mask', 'forms']

export function propertiesIn(group: PropertyGroup): string[] {
  return Object.entries(PROPERTIES).filter(([, spec]) => spec.group === group).map(([name]) => name)
}

/** The kinds of single value a property (or a list's item) may take, most usual first. */
export type ValueChoice
  = | 'keyword' | 'length' | 'calc' | 'number' | 'color' | 'var' | 'fluid' | 'font' | 'angle' | 'time' | 'shadow' | 'image'
    | 'gradient' | 'radial-gradient' | 'tracks' | 'placement' | 'ratio' | 'string' | 'areas' | 'area' | 'filter' | 'clip'
    | 'state-number'

export function valueChoices(spec: ValueSpec): ValueChoice[] {
  const choices: ValueChoice[] = []
  if (spec.length) choices.push('length')
  if (spec.number) choices.push('number')
  if (spec.color) choices.push('color')
  if (spec.font) choices.push('font')
  if (spec.shadow || spec.textShadow) choices.push('shadow')
  if (spec.filter) choices.push('filter')
  if (spec.clip) choices.push('clip')
  if (spec.image) choices.push('image')
  if (spec.gradient) choices.push('gradient', 'radial-gradient')
  if (spec.tracks) choices.push('tracks')
  if (spec.placement) choices.push('placement')
  if (spec.areas) choices.push('areas')
  if (spec.area) choices.push('area')
  if (spec.ratio) choices.push('ratio')
  if (spec.angle) choices.push('angle')
  if (spec.time) choices.push('time')
  if (spec.string) choices.push('string')
  if (spec.fluid) choices.push('fluid')
  if (spec.calc) choices.push('calc')
  if (spec.vars?.length) choices.push('var')
  // Every property takes `inherit`, `initial` and `unset`.
  choices.push('keyword')
  return choices
}

// ─── what styles read of an island ───────────────────────────────────────────────────────────────

/** A number state with a range, of the island around the element: what a number from the island may read. */
export interface IslandNumber { name: string, range: { min: number, max: number } }
/** A text state of a fixed set, of the island around the element: what a rule for the island's state may be for. */
export interface IslandChoice { name: string, options: readonly string[] }
/** What styles may read of the island around the element: none outside a client island. */
export interface IslandStyleStates { choices: IslandChoice[], numbers: IslandNumber[] }

/** The states of a client island that styles may read, by name. */
export function islandStyleStates(state: Readonly<Record<string, { type: string, options?: readonly string[] | undefined, range?: { min: number, max: number } | undefined }>> | undefined): IslandStyleStates {
  const entries = Object.entries(state ?? {}).sort(([a], [b]) => a.localeCompare(b))
  return {
    choices: entries.flatMap(([name, item]) => item.type === 'text' && item.options ? [{ name, options: item.options }] : []),
    numbers: entries.flatMap(([name, item]) => item.type === 'number' && item.range ? [{ name, range: item.range }] : [])
  }
}

/**
 * The unit a number from an island is written in for a property, or undefined when the property takes none: none for a
 * property that takes a number that need not be whole, else its first length unit (not `fr`), else degrees for an angle.
 */
export function stateNumberUnit(spec: ValueSpec): { unit: StateNumberValue['unit'], range: { min?: number | undefined, max?: number | undefined } } | undefined {
  if (spec.names) return undefined
  if (spec.number && !spec.number.integer) return { unit: undefined, range: spec.number }
  const unit = spec.length?.units.includes('px') ? 'px' : spec.length?.units.find(item => item !== 'fr')
  if (unit && spec.length) return { unit, range: spec.length }
  return spec.angle ? { unit: 'deg', range: { min: -3600, max: 3600 } } : undefined
}

/** A number from the island's `state`, which the property takes: its range kept to the property's, at rest at its first end. */
export function startingStateNumber(spec: ValueSpec, state: IslandNumber): StateNumberValue | null {
  const fit = stateNumberUnit(spec)
  if (!fit) return null
  const min = clampTo(state.range.min, fit.range)
  const max = clampTo(state.range.max, fit.range)
  if (min >= max) return null
  return { kind: 'state-number', state: state.name, min, max, rest: min, ...(fit.unit ? { unit: fit.unit } : {}) }
}

/**
 * The kinds the panel offers for a property: a turn as an angle, or about an axis (a list of the axis and the angle);
 * another property that takes a list edits its items one by one; else its kinds of single value.
 */
export function choicesOf(spec: ValueSpec, islandNumbers = false): (ValueChoice | 'list')[] {
  if (spec.axis) return ['angle', 'list', 'keyword']
  if (spec.list) return ['list', 'keyword']
  const choices = valueChoices(spec)
  // A number from the island around the element, where it has one and the property takes it; before the keywords.
  return islandNumbers && stateNumberUnit(spec) ? [...choices.slice(0, -1), 'state-number', 'keyword'] : choices
}

/**
 * What a list's item at `index` takes: a turn's axis, then its angle; a third value that is a depth, a length of the
 * depth's units and range; else the property's kinds, one value at a time.
 */
export function itemSpecOf(spec: ValueSpec, index: number): ValueSpec {
  if (spec.axis) return index === 0 ? { keywords: spec.axis } : { angle: true }
  if (index === 2 && spec.depth) return { length: spec.depth }
  const { list: _list, position: _position, depth: _depth, ...rest } = spec
  return rest
}

/**
 * The item added to a list after `items`: a depth of 0px as a third value where the property takes one, else a copy of
 * the last. A turn about an axis starts as one about x by 0 degrees (`startingList`) and takes nothing more.
 */
export function nextItem(spec: ValueSpec, items: readonly SingleValue[]): SingleValue {
  if (items.length === 2 && spec.depth) return { kind: 'length', value: 0, unit: 'px' }
  return items.at(-1)!
}

/** The list a property starts from when "several values" is picked: a turn about x by 0 degrees, else one item. */
export function startingList(spec: ValueSpec, variables: readonly VariableChoice[] = []): StyleValue | null {
  if (spec.axis) return { kind: 'list', items: [{ kind: 'keyword', value: spec.axis[0]! }, { kind: 'angle', value: 0, unit: 'deg' }] }
  const item = startingValue(spec.length ? 'length' : 'keyword', spec, variables)
  return item ? { kind: 'list', items: [item] } : null
}

/** Which kind of choice a value is. */
export function choiceOf(value: SingleValue): ValueChoice {
  return value.kind
}

/** A variable the panel may offer: its name and type. */
export interface VariableChoice { name: string, type: VariableType, label?: string | undefined }

/** Every variable of the sheet, the theme's first: what the panel offers, by the types a property references. */
export function variableChoices(sheet: StyleSheet): VariableChoice[] {
  return sheet.variables.flatMap(collection => collection.variables.map(variable => ({ name: variable.name, type: variable.type, label: variable.label })))
}

const firstUnit = (spec: ValueSpec): LengthUnit => (spec.length?.units.includes('px') ? 'px' : spec.length?.units[0] ?? 'px')
const clampTo = (value: number, range: { min?: number | undefined, max?: number | undefined } | undefined) => Math.min(range?.max ?? Infinity, Math.max(range?.min ?? -Infinity, value))

/** A value of kind `choice` to start from, which the property takes: what the panel sets when that kind is picked. */
export function startingValue(choice: ValueChoice, spec: ValueSpec, variables: readonly VariableChoice[] = []): SingleValue | null {
  const px = (value: number) => ({ kind: 'length' as const, value, unit: 'px' as const })
  switch (choice) {
    case 'keyword': return { kind: 'keyword', value: spec.keywords?.[0] ?? 'initial' }
    case 'length': return { kind: 'length', value: clampTo(0, spec.length), unit: firstUnit(spec) }
    case 'number': return { kind: 'number', value: clampTo(spec.number?.max !== undefined && spec.number.max <= 1 ? 1 : 0, spec.number) }
    case 'color': return { kind: 'color', hex: '#000000' }
    case 'var': return variables[0] ? { kind: 'var', name: variables[0].name } : null
    case 'fluid': return { kind: 'fluid', min: { kind: 'length', value: 1, unit: 'rem' }, max: { kind: 'length', value: 2, unit: 'rem' } }
    case 'font': return { kind: 'font', families: ['system-ui', 'sans-serif'] }
    case 'angle': return { kind: 'angle', value: 0, unit: 'deg' }
    case 'time': return { kind: 'time', value: 200, unit: 'ms' }
    case 'shadow': return { kind: 'shadow', layers: [{ x: px(0), y: px(2), blur: px(8), color: { kind: 'color', hex: '#00000033' } }] }
    case 'image': return { kind: 'image', path: '/' }
    case 'gradient': return { kind: 'gradient', angle: 180, stops: [{ color: { kind: 'color', hex: '#ffffff' } }, { color: { kind: 'color', hex: '#000000' } }] }
    case 'radial-gradient': return { kind: 'radial-gradient', shape: 'circle', stops: [{ color: { kind: 'color', hex: '#ffffff' } }, { color: { kind: 'color', hex: '#000000' } }] }
    case 'calc': {
      // The full size less a margin when the property takes percentages (`calc(100% - 0px)`), else two of its first unit.
      const units = spec.length?.units ?? []
      return { kind: 'calc', left: { kind: 'length', value: 100, unit: units.includes('%') ? '%' : firstUnit(spec) }, operator: '-', right: px(0) }
    }
    case 'tracks': return { kind: 'tracks', tracks: [{ kind: 'length', value: 1, unit: 'fr' }, { kind: 'length', value: 1, unit: 'fr' }] }
    case 'placement': return { kind: 'placement', start: 1, span: 1 }
    case 'ratio': return { kind: 'ratio', width: 16, height: 9 }
    case 'string': return { kind: 'string', value: '' }
    case 'areas': return { kind: 'areas', rows: [['header', 'header'], ['main', 'main']] }
    case 'area': return { kind: 'area', name: 'main' }
    case 'filter': return { kind: 'filter', functions: [{ name: 'blur', radius: px(4) }] }
    case 'clip': return { kind: 'clip', shape: 'inset', top: px(0), right: px(0), bottom: px(0), left: px(0) }
    // It needs the island's state: `startingStateNumber`.
    case 'state-number': return null
  }
}

/** The units a length of `spec` may use: its own list, else the usual ones. */
export const unitsOf = (spec: ValueSpec): readonly LengthUnit[] => spec.length?.units ?? ABSOLUTE_UNITS

/** The units most lengths use, offered first; the rest of a property's units come after them. */
const COMMON_UNITS: readonly LengthUnit[] = ['px', 'rem', 'em', '%', 'vw', 'vh']

/** A property's units in two groups for its menu: the common ones it takes, then the others (empty groups left out). */
export function unitGroups(units: readonly LengthUnit[]): LengthUnit[][] {
  const common = COMMON_UNITS.filter(unit => units.includes(unit))
  const rest = units.filter(unit => !COMMON_UNITS.includes(unit))
  return [common, rest].filter(group => group.length > 0)
}

/**
 * A number after an arrow key in a size or number field: up or down by 1, by 10 with Shift, by 0.1 with Alt (1 for
 * whole numbers), rounded so 0.1 steps don't drift (0.30000000000000004).
 */
export function stepped(value: number, direction: 1 | -1, keys: { shift: boolean, alt: boolean }, integer = false): number {
  const step = keys.shift ? 10 : keys.alt && !integer ? 0.1 : 1
  return Math.round((value + direction * step) * 1000) / 1000
}

/**
 * What a number field's text gives (StyleNumber): the number, kept within `min` and `max`; null for an empty field that
 * may be left empty (`optional`); undefined for what isn't a number (or a whole one, with `integer`), which is put back.
 */
export function typedNumber(text: string, options: { optional?: boolean, integer?: boolean, min?: number, max?: number }): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return options.optional ? null : undefined
  const value = Number(trimmed)
  if (!Number.isFinite(value) || (options.integer && !Number.isInteger(value))) return undefined
  return Math.min(options.max ?? Infinity, Math.max(options.min ?? -Infinity, value))
}

/** At most this many keywords are buttons side by side (as words); more stay a menu. */
const SEGMENTED_MAX = 5
/** Icons are narrower: a property with an icon for every keyword may have this many buttons. */
const SEGMENTED_ICONS_MAX = 8

/** The keywords some properties show as icons (each button still named by its keyword). */
export const KEYWORD_ICONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'text-align': { start: 'i-lucide-text-align-start', end: 'i-lucide-text-align-end', left: 'i-lucide-align-left', right: 'i-lucide-align-right', center: 'i-lucide-text-align-center', justify: 'i-lucide-text-align-justify' },
  'flex-direction': { 'row': 'i-lucide-arrow-right', 'row-reverse': 'i-lucide-arrow-left', 'column': 'i-lucide-arrow-down', 'column-reverse': 'i-lucide-arrow-up' }
}

/** For properties with many keywords, the few used most: these are the buttons, the others are in the menu beside them. */
export const PRIMARY_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  display: ['block', 'flex', 'grid', 'inline', 'none']
}

/**
 * The keywords of a property that only takes keywords, as buttons side by side: its `primary` ones when it has those,
 * else all of them; null when it takes other values too, or has too many (more than 5 words, or more than 8 when
 * `icons` has one for each).
 */
export function segmentedKeywords(spec: ValueSpec, icons: Readonly<Record<string, string>> = {}, primary?: readonly string[]): readonly string[] | null {
  const keywordsOnly = valueChoices(spec).every(choice => choice === 'keyword')
  const keywords = primary?.filter(keyword => spec.keywords?.includes(keyword)) ?? spec.keywords ?? []
  const max = keywords.every(keyword => icons[keyword]) ? SEGMENTED_ICONS_MAX : SEGMENTED_MAX
  return !spec.list && keywordsOnly && keywords.length > 1 && keywords.length <= max ? keywords : null
}

/**
 * A grid area's name as typed (`Header ` is `header`): the name, null for none (empty, or `.`, an empty cell), or
 * undefined when it can't be a name (`@shadestack/styles`' `AREA_NAME`, and none CSS reads as a keyword).
 */
export function areaNameOf(typed: string): string | null | undefined {
  const name = typed.trim().toLowerCase()
  if (name === '' || name === '.') return null
  return AREA_NAME.test(name) && !RESERVED_AREA_NAMES.some(reserved => reserved === name) ? name : undefined
}

/** A short text for a value: what the panel shows of a value set elsewhere. */
export function describeValue(value: StyleValue): string {
  switch (value.kind) {
    case 'length': return `${value.value}${value.unit}`
    case 'number': return String(value.value)
    case 'angle':
    case 'time': return `${value.value}${value.unit}`
    case 'color': return value.hex
    case 'keyword': return value.value
    case 'var': return `--${value.name}`
    case 'fluid': return `${describeValue(value.min)} – ${describeValue(value.max)}`
    case 'font': return value.families.join(', ')
    case 'shadow': return value.layers.map(layer => `${describeValue(layer.x)} ${describeValue(layer.y)}`).join(', ')
    case 'image': return 'mediaId' in value ? 'image' : value.path
    case 'gradient': return `${value.repeating ? '↻ ' : ''}${value.angle}deg`
    case 'radial-gradient': return `${value.repeating ? '↻ ' : ''}${value.shape ?? 'ellipse'}${value.position === 'pointer' ? ' · pointer' : ''}`
    case 'calc': return `${describeValue(value.left)} ${value.operator === '-' ? '−' : '+'} ${describeValue(value.right)}`
    case 'tracks': return value.tracks.map(track => (track.kind === 'minmax' ? `minmax(${describeValue(track.min)}, ${describeValue(track.max)})` : describeValue(track))).join(' ')
    case 'placement': return [value.start, value.end ?? (value.span ? `span ${value.span}` : undefined)].filter(part => part !== undefined).join(' / ')
    case 'ratio': return `${value.width} / ${value.height}`
    case 'string': return JSON.stringify(value.value)
    case 'areas': return value.rows.map(row => row.map(cell => cell ?? '.').join(' ')).join(' / ')
    case 'area': return value.name
    case 'filter': return value.functions.map(item => item.name).join(' ')
    case 'clip': return value.shape
    case 'state-number': return `${value.state} · ${value.min}–${value.max}${value.unit ?? ''}`
    case 'list': return value.items.map(describeValue).join(' ')
  }
}

// ─── grouped sides, and what applies ─────────────────────────────────────────────────────────────

/**
 * Properties set side by side (or corner by corner, or row and column) shown as one row: one field for all of them
 * while linked, one per side when not. `sides` names each in `website.styles.sides`.
 */
export interface SideSet { id: string, properties: readonly string[], sides: readonly string[] }

const FOUR = ['top', 'right', 'bottom', 'left'] as const
const corners = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const
export const SIDE_SETS: readonly SideSet[] = [
  { id: 'margin', properties: FOUR.map(side => `margin-${side}`), sides: FOUR },
  { id: 'padding', properties: FOUR.map(side => `padding-${side}`), sides: FOUR },
  { id: 'inset', properties: FOUR, sides: FOUR },
  { id: 'scroll-padding', properties: FOUR.map(side => `scroll-padding-${side}`), sides: FOUR },
  { id: 'scroll-margin', properties: FOUR.map(side => `scroll-margin-${side}`), sides: FOUR },
  { id: 'border-width', properties: FOUR.map(side => `border-${side}-width`), sides: FOUR },
  { id: 'border-style', properties: FOUR.map(side => `border-${side}-style`), sides: FOUR },
  { id: 'border-color', properties: FOUR.map(side => `border-${side}-color`), sides: FOUR },
  { id: 'radius', properties: ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'], sides: corners },
  { id: 'gap', properties: ['row-gap', 'column-gap'], sides: ['row', 'column'] }
]

/** One row of a group: a property, or a set of sides shown together. */
export type StyleEntry = { kind: 'property', property: string } | { kind: 'sides', set: SideSet, properties: string[] }

/**
 * A group's properties as rows: a set of sides where its first property is, holding those of its properties that are
 * listed (a search may list only some); every other property on its own.
 */
export function entriesOf(properties: readonly string[]): StyleEntry[] {
  const entries: StyleEntry[] = []
  const done = new Set<string>()
  for (const property of properties) {
    if (done.has(property)) continue
    const set = SIDE_SETS.find(item => item.properties.includes(property))
    const listed = set?.properties.filter(item => properties.includes(item)) ?? []
    if (set && listed.length > 1) {
      listed.forEach(item => done.add(item))
      entries.push({ kind: 'sides', set, properties: listed })
    } else {
      entries.push({ kind: 'property', property })
    }
  }
  return entries
}

const keywordOf = (value: StyleValue | null | undefined) => (value?.kind === 'keyword' ? value.value : null)
const FLEX = ['flex', 'inline-flex']
const GRID = ['grid', 'inline-grid']

/**
 * Whether a property does anything given the values that apply to the element (`valueOf`, what the panel shows):
 * a flex container's properties on flex, a grid's on grid, the alignment and gaps on either, the insets on a
 * positioned element, the decoration's details with a decoration, a text outline's colour with its width, a
 * perspective's origin with a perspective, a background image's size and place with one, a mask's with a mask, the
 * column rule with columns, an outline's colour and offset with an outline, a transition's timing with a transition.
 * What isn't listed always applies; an item's own flex or grid properties too (the panel doesn't know the parent).
 */
export function applies(property: string, valueOf: (property: string) => StyleValue | null | undefined): boolean {
  const set = (name: string) => {
    const value = valueOf(name)
    return !!value && keywordOf(value) !== 'none' && keywordOf(value) !== 'normal'
  }
  const display = keywordOf(valueOf('display')) ?? ''
  const rule = APPLIES_WHEN.get(property)
  return rule ? rule({ display, set, valueOf }) : true
}

/** What `applies` knows of the element: its display keyword, whether a property is set (not none or normal), the values. */
interface AppliedValues {
  display: string
  set: (property: string) => boolean
  valueOf: (property: string) => StyleValue | null | undefined
}

/** When a property does anything, for the properties that depend on others. */
type AppliesRule = (values: AppliedValues) => boolean

const onFlex: AppliesRule = ({ display }) => FLEX.includes(display)
const onFlexOrGrid: AppliesRule = ({ display }) => FLEX.includes(display) || GRID.includes(display)
const onGrid: AppliesRule = ({ display }) => GRID.includes(display)
const positioned: AppliesRule = ({ valueOf }) => !!valueOf('position') && keywordOf(valueOf('position')) !== 'static'
const withSet = (property: string): AppliesRule => ({ set }) => set(property)
const withColumns: AppliesRule = ({ set }) => set('column-count') || set('column-width')

/** The rule of each property that depends on others; every other property always applies. */
const APPLIES_WHEN = new Map<string, AppliesRule>([
  ...['flex-direction', 'flex-wrap'].map(property => [property, onFlex] as const),
  ...['justify-content', 'align-items', 'align-content', 'justify-items', 'row-gap', 'column-gap'].map(property => [property, onFlexOrGrid] as const),
  ...['grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'grid-auto-flow'].map(property => [property, onGrid] as const),
  ...['top', 'right', 'bottom', 'left'].map(property => [property, positioned] as const),
  ['text-stroke-color', withSet('text-stroke-width')],
  ['perspective-origin', withSet('perspective')],
  ...['text-decoration-color', 'text-decoration-style', 'text-decoration-thickness', 'text-underline-offset'].map(property => [property, withSet('text-decoration-line')] as const),
  ...['background-size', 'background-position', 'background-repeat'].map(property => [property, withSet('background-image')] as const),
  ...['mask-size', 'mask-position', 'mask-repeat'].map(property => [property, withSet('mask-image')] as const),
  ...['column-rule-width', 'column-rule-style', 'column-rule-color'].map(property => [property, withColumns] as const),
  ...['outline-color', 'outline-offset'].map(property => [property, withSet('outline-style')] as const),
  ...['transition-duration', 'transition-timing-function', 'transition-delay'].map(property => [property, withSet('transition-property')] as const)
])
