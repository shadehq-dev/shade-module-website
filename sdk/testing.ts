/*
 * `@shadestack/plugin-website/sdk/testing`: for the tests of a plugin that gives this one starter components
 * (`contributes: { website: { starters } }`; in the plugin SDK's testing entry until 7 November 2026, step 7 of moving
 * the editor's engine out of core). For tests only: a plugin's shipped code never imports it.
 */
import { findVisitorRoute, findVisitorSocket } from '@shadestack/plugin-sdk/server'
import { emptyStyleSheet, themeVariables, validateStyles, type LocalStyle, type StyleSheet } from '@shadestack/styles'
import { describeComponent, validateComponent, WIDGETS, type ComponentDefinition, type ComponentInterface, type ComponentRules, type TypeEnvironment, type WidgetName } from '@shadestack/tree'
import { treeTypes } from '../server/bindings.ts'
import { DEFAULT_THEME } from '../shared/theme.ts'

/** A component as a plugin writes one in code (a starter it gives the website editor): its definition and its elements' own styles. */
export interface ComponentInCode {
  name: string
  /** Its definition; properties, slots and variants may carry labels and more, which this check leaves be. */
  component: Omit<ComponentDefinition, 'defaults' | 'variants' | 'slots'> & Partial<Pick<ComponentDefinition, 'defaults' | 'variants' | 'slots'>>
  /** Its elements' own styles, by node id. */
  local?: Readonly<Record<string, unknown>>
}

export interface CheckComponentOptions {
  /** The site's languages its texts must fit; default English with Dutch, the languages a starter is written in. */
  languages?: { default: string, others?: readonly string[] }
  /** Other components it uses (the starters it requires), checked with it. */
  uses?: readonly ComponentInCode[]
  /** The types its bindings read besides its own properties (the site, the page, data sources' items). */
  types?: TypeEnvironment
  /** The plugins' visitor routes its islands call, and what they answer. */
  visitorRoutes?: ComponentRules['visitorRoutes']
  /** The plugins' sockets for visitors its islands listen to. */
  visitorSockets?: ComponentRules['visitorSockets']
  /** The site's styles its own styles are checked in (the variables they read); default an empty sheet. */
  styles?: StyleSheet
}

/** A component's interface as a library describes it: its properties and slots, and its shape from its tree. */
function interfaceOf(component: ComponentInCode['component'], lookup: (name: string) => ComponentInterface | undefined): ComponentInterface | undefined {
  const tree = component.tree as { nodes?: unknown } | null
  if (!tree || !Array.isArray(tree.nodes)) return undefined
  const shape = describeComponent(tree as never, { components: lookup })
  // Where each slot stands, from its tree; which components it takes, as declared.
  const slots = Object.fromEntries(Object.entries(shape.slots).map(([name, slot]) => {
    const allow = component.slots?.[name]?.allow
    return [name, { ...slot, ...(allow ? { allow } : {}) }]
  }))
  return { ...shape, props: component.props, slots }
}

/**
 * Its definition (`validateComponent`: properties, defaults, variants, its tree as a component's, its slots) with the
 * components it uses, and its elements' own styles (`validateStyles`), each problem as `path: message`. What only an
 * instance knows (forms, a data source's settings) is left to the editor when the component is added.
 */
function checkInCode(component: ComponentInCode, options: CheckComponentOptions): string[] {
  const library = new Map<string, ComponentInterface>()
  const lookup = (name: string): ComponentInterface | undefined => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : library.get(name)
  for (const used of options.uses ?? []) {
    const described = interfaceOf(used.component, lookup)
    if (described) library.set(used.name, described)
  }
  const result = validateComponent({ defaults: {}, variants: {}, slots: {}, ...component.component }, {
    name: component.name,
    languages: options.languages ?? { default: 'en', others: ['nl'] },
    components: lookup,
    ...(options.types ? { types: options.types } : {}),
    ...(options.visitorRoutes ? { visitorRoutes: options.visitorRoutes } : {}),
    ...(options.visitorSockets ? { visitorSockets: options.visitorSockets } : {})
  })
  const problems = result.ok ? [] : result.issues.map(issue => `${issue.path}: ${issue.message}`)
  if (component.local && Object.keys(component.local).length) {
    const styles = validateStyles({ ...(options.styles ?? emptyStyleSheet()), local: { [`component-${component.name}`]: component.local as Record<string, LocalStyle> } })
    if (!styles.ok) problems.push(...styles.issues.map(issue => `${issue.path}: ${issue.message}`))
  }
  return problems
}

/**
 * What is wrong with a component written in code (a starter a plugin gives the website editor), as the editor would
 * refuse it when an admin adds it (SHADE's review rendering 3): `expect(checkComponent(starter, { uses: STARTERS
 * })).toEqual([])`. It reads what the loaded plugins give, as the editor does: their data sources' items and their
 * visitor routes' answers, with the site and the page (`treeTypes` of a page without fields of its own), so load the
 * plugin first (`loadPlugins([plugin])` from `@shadestack/plugin-sdk/testing`); its styles read the default theme's
 * variables, as a new site has them.
 */
export function checkComponent(component: ComponentInCode, options: CheckComponentOptions = {}): string[] {
  const styles = { ...emptyStyleSheet(), variables: [themeVariables(DEFAULT_THEME)] }
  return checkInCode(component, { types: treeTypes([]), visitorRoutes: findVisitorRoute, visitorSockets: findVisitorSocket, styles, ...options })
}
