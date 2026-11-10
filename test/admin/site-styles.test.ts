import { describe, expect, it } from 'vitest'
import { emptyStyleSheet, validateStyles, VARIABLE_TYPES, type StyleSheet } from '@shadestack/styles'
import {
  breakpointUses,
  canSwitchBase,
  containerUses,
  keyFor,
  variableUses,
  withBase,
  withBreakpoint,
  withContainerQuery,
  withDarkMode,
  withNewBreakpoint,
  withNewCollection,
  withNewContainer,
  withNewVariable,
  withoutBreakpoint,
  withoutCollection,
  withoutContainer,
  withoutVariable,
  withVariableName,
  withVariableValue
} from '../../admin/site-styles.ts'

const valid = (sheet: StyleSheet) => {
  const result = validateStyles(sheet)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.styles
}
const red = { kind: 'color', hex: '#ff0000' } as const
const theme = { id: 'theme', modes: ['light' as const], variables: [{ name: 'color-primary', type: 'color' as const, values: { light: red } }] }

/** A sheet with a brand collection (light and dark), a card class using it at the tablet, and a local style using it. */
function site(): StyleSheet {
  let sheet: StyleSheet = { ...emptyStyleSheet(), variables: [theme] }
  sheet = withNewCollection(sheet, 'Brand', true).sheet
  sheet = withNewVariable(sheet, 'brand', 'Accent', 'color').sheet
  sheet = withNewVariable(sheet, 'brand', 'Accent soft', 'color').sheet
  sheet = withVariableValue(sheet, 'accent-soft', 'light', { kind: 'var', name: 'accent' })
  return {
    ...sheet,
    classes: [{ id: 'card', name: 'Card', container: 'inline-size', rules: [{ breakpoint: 'tablet', declarations: { 'color': { kind: 'var', name: 'accent' }, 'box-shadow': { kind: 'shadow', layers: [{ x: { kind: 'length', value: 0, unit: 'px' }, y: { kind: 'length', value: 2, unit: 'px' }, color: { kind: 'var', name: 'accent' } }] } } }] }],
    local: { page: { title: { rules: [{ declarations: { 'background-color': { kind: 'var', name: 'color-primary' } } }] } } }
  }
}

describe('variables', () => {
  it('make collections with a dark mode, and variables that start valid in every mode of every type', () => {
    const sheet = valid(site())
    expect(sheet.variables[1]).toMatchObject({ id: 'brand', label: 'Brand', modes: ['light', 'dark'] })
    expect(sheet.variables[1]!.variables.map(variable => variable.name)).toEqual(['accent', 'accent-soft'])
    let all: StyleSheet = withNewCollection(emptyStyleSheet(), 'All', true).sheet
    for (const type of VARIABLE_TYPES) all = withNewVariable(all, 'all', `A ${type}`, type).sheet
    valid(all)
  })

  it('are renamed with every reference to them, however deep', () => {
    const renamed = valid(withVariableName(site(), 'accent', 'brand-accent'))
    expect(renamed.variables[1]!.variables.map(variable => variable.name)).toEqual(['brand-accent', 'accent-soft'])
    expect(JSON.stringify(renamed)).not.toContain('"name":"accent"')
    expect(variableUses(renamed, 'brand-accent')).toEqual([{ kind: 'class', id: 'card', name: 'Card' }, { kind: 'variable', name: 'accent-soft' }])
    expect(() => withVariableName(site(), 'accent', 'accent-soft')).toThrow(/Another variable/)
    expect(() => withVariableName(site(), 'accent', 'Not OK')).toThrow(/can't be a variable name/)
    expect(() => withVariableName(site(), 'accent', 'shade-accent')).toThrow(/can't be a variable name/)
    expect(() => withVariableName(site(), 'color-primary', 'primary')).toThrow(/Theme screen/)
  })

  it('are removed only when nothing uses them, and the theme\'s never', () => {
    expect(variableUses(site(), 'color-primary')).toEqual([{ kind: 'local', treeId: 'page', nodeId: 'title' }])
    expect(() => withoutVariable(site(), 'accent')).toThrow(/still used/)
    expect(valid(withoutVariable(site(), 'accent-soft')).variables[1]!.variables.map(variable => variable.name)).toEqual(['accent'])
    expect(() => withoutCollection(site(), 'brand')).toThrow(/still used/)
    expect(() => withoutCollection(site(), 'theme')).toThrow(/Theme screen/)
    // Its own variables using each other don't keep a collection.
    const unused = withoutVariable({ ...site(), classes: [] }, 'accent-soft')
    expect(withoutCollection(unused, 'brand').variables.map(collection => collection.id)).toEqual(['theme'])
  })

  it('lose their dark values when the dark mode goes, and start dark as light when it comes', () => {
    let sheet = withVariableValue(site(), 'accent', 'dark', { kind: 'color', hex: '#00ff00' })
    sheet = valid(withDarkMode(sheet, 'brand', false))
    expect(sheet.variables[1]!.modes).toEqual(['light'])
    expect(sheet.variables[1]!.variables[0]!.values).toEqual({ light: { kind: 'color', hex: '#000000' } })
    expect(valid(withDarkMode(sheet, 'brand', true)).variables[1]!.modes).toEqual(['light', 'dark'])
  })
})

describe('breakpoints and container queries', () => {
  it('are added, changed and removed only when no rule uses them', () => {
    let sheet = valid(withNewBreakpoint(site(), 'Wide screen', 1440))
    expect(sheet.breakpoints.at(-1)).toEqual({ id: 'wide-screen', label: 'Wide screen', width: 1440 })
    sheet = valid(withBreakpoint(sheet, 'wide-screen', { width: 1600, label: 'Wide' }))
    expect(sheet.breakpoints.at(-1)).toEqual({ id: 'wide-screen', label: 'Wide', width: 1600 })
    expect(breakpointUses(sheet, 'tablet')).toEqual([{ kind: 'class', id: 'card', name: 'Card' }])
    expect(() => withoutBreakpoint(sheet, 'tablet')).toThrow(/still used/)
    expect(withoutBreakpoint(sheet, 'desktop').breakpoints.map(point => point.id)).toEqual(['tablet', 'wide-screen'])

    sheet = valid(withNewContainer(sheet, 'Card wide', 'card', 480))
    expect(sheet.containers).toEqual([{ id: 'card-wide', label: 'Card wide', container: 'card', minWidth: 480 }])
    sheet = valid(withContainerQuery(sheet, 'card-wide', { minWidth: null, maxWidth: 600 }))
    expect(sheet.containers![0]).toEqual({ id: 'card-wide', label: 'Card wide', container: 'card', maxWidth: 600 })
    expect(containerUses(sheet, 'card-wide')).toEqual([])
    expect(withoutContainer(sheet, 'card-wide')).not.toHaveProperty('containers')
  })

  it('let the starting point switch only while no rule is set at a breakpoint', () => {
    expect(canSwitchBase(site())).toBe(false)
    expect(() => withBase(site(), 'desktop-first')).toThrow(/can no longer be switched/)
    const plain = { ...site(), classes: [] }
    expect(canSwitchBase(plain)).toBe(true)
    expect(valid(withBase(plain, 'desktop-first')).base).toBe('desktop-first')
  })

  it('get ids from their names that the styles take', () => {
    expect(keyFor('Tablet wide', [])).toBe('tablet-wide')
    expect(keyFor('Tablet', ['tablet'])).toBe('tablet-2')
    expect(keyFor('2 columns', [], undefined, 'screen')).toBe('screen-2-columns')
    expect(keyFor('', [], undefined, 'screen')).toBe('screen')
    expect(keyFor('constructor', [], undefined, 'screen')).toBe('screen-constructor')
  })
})
