import { describe, expect, it } from 'vitest'
import { emptyStyleSheet, PROPERTIES, propertySpec, STATES, validateStyles, type StyleSheet, type StyleSource, type StyleValue } from '@shadestack/styles'
import en from '../../admin/locales/en.json'
import nl from '../../admin/locales/nl.json'
import { applies, areaNameOf, choicesOf, classIdFor, describeValue, entriesOf, GROUPS, islandStyleStates, itemSpecOf, KEYWORD_ICONS, nextItem, propertiesIn, ruleFor, segmentedKeywords, SIDE_SETS, startingList, startingStateNumber, startingValue, stepped, typedNumber, unitGroups, valueChoices, viewportsOf, withClassName, withContainer, withDeclaration, withLinkClass, withNewClass, LINK_CLASS, type RuleContext } from '../../admin/styles.ts'
import { variablesFor } from '../testing/style-variables.ts'

const base: RuleContext = { breakpoint: null, container: null, media: null, supports: null, island: null, state: null, pseudo: null }
const local: StyleSource = { kind: 'local', treeId: 'page-1', nodeId: 'title' }
const red = { kind: 'color', hex: '#ff0000' } as const
const valid = (sheet: StyleSheet) => {
  const result = validateStyles(sheet)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.styles
}

describe('changing one declaration', () => {
  it('makes a node\'s local styles and its rule when needed, and takes them away when they are left empty', () => {
    const sheet = emptyStyleSheet()
    const styled = withDeclaration(sheet, local, base, 'color', red)
    expect(styled.local).toEqual({ 'page-1': { title: { rules: [{ declarations: { color: red } }] } } })
    expect(sheet.local).toBeUndefined()
    valid(styled)

    const hover = withDeclaration(styled, local, { ...base, breakpoint: 'tablet', state: 'hover' }, 'color', { kind: 'color', hex: '#00ff00' })
    expect(ruleFor(hover, local, { ...base, breakpoint: 'tablet', state: 'hover' })).toEqual({ breakpoint: 'tablet', state: 'hover', declarations: { color: { kind: 'color', hex: '#00ff00' } } })
    valid(hover)

    const cleared = withDeclaration(withDeclaration(hover, local, base, 'color', null), local, { ...base, breakpoint: 'tablet', state: 'hover' }, 'color', null)
    expect(cleared.local).toBeUndefined()
  })

  it('changes a class that exists, and refuses one that doesn\'t', () => {
    const { sheet, id } = withNewClass(emptyStyleSheet(), 'Button primary')
    expect(id).toBe('button-primary')
    const styled = withDeclaration(sheet, { kind: 'class', id }, { ...base, pseudo: 'before' }, 'content', { kind: 'string', value: '→' })
    expect(styled.classes[0]).toEqual({ id, name: 'Button primary', rules: [{ pseudo: 'before', declarations: { content: { kind: 'string', value: '→' } } }] })
    valid(styled)
    expect(() => withDeclaration(sheet, { kind: 'class', id: 'nope' }, base, 'color', red)).toThrow(/no class/)
  })

  it('writes to the rule for a visitor\'s setting or a feature test, one per test whatever the order of its keys', () => {
    const forced = withDeclaration(emptyStyleSheet(), local, { ...base, media: 'forced-colors' }, 'color', red)
    expect(ruleFor(forced, local, { ...base, media: 'forced-colors' })).toEqual({ media: 'forced-colors', declarations: { color: red } })
    expect(ruleFor(forced, local, base)).toBeUndefined()
    valid(forced)

    const grid = { property: 'display', value: { kind: 'keyword', value: 'grid' } } as const
    const tested = withDeclaration(forced, local, { ...base, supports: grid }, 'display', { kind: 'keyword', value: 'grid' })
    const again = withDeclaration(tested, local, { ...base, supports: { value: { value: 'grid', kind: 'keyword' }, property: 'display' } }, 'color', red)
    expect(again.local?.['page-1']?.title?.rules).toEqual([
      { media: 'forced-colors', declarations: { color: red } },
      { supports: grid, declarations: { display: { kind: 'keyword', value: 'grid' }, color: red } }
    ])
    expect(ruleFor(again, local, { ...base, supports: { ...grid, not: true } })).toBeUndefined()
    valid(again)
  })

  it('writes to the rule for an island\'s state, one per state and option, with a state of the element too', () => {
    const site = { ...base, island: { state: 'picked', is: 'site' } }
    const picked = withDeclaration(emptyStyleSheet(), local, { ...site, state: 'hover' }, 'color', red)
    const again = withDeclaration(picked, local, { ...site, island: { is: 'site', state: 'picked' }, state: 'hover' }, 'opacity', { kind: 'number', value: 0.5 })
    expect(again.local?.['page-1']?.title?.rules).toEqual([{ island: { state: 'picked', is: 'site' }, state: 'hover', declarations: { color: red, opacity: { kind: 'number', value: 0.5 } } }])
    expect(ruleFor(again, local, site)).toBeUndefined()
    expect(ruleFor(again, local, { ...site, island: { state: 'picked', is: 'all' }, state: 'hover' })).toBeUndefined()
    valid(again)
  })
})

describe('what styles read of an island', () => {
  it('lists a client island\'s fixed sets and numbers with a range, by name', () => {
    expect(islandStyleStates(undefined)).toEqual({ choices: [], numbers: [] })
    expect(islandStyleStates({
      size: { type: 'number', range: { min: 0, max: 96 } },
      picked: { type: 'text', options: ['all', 'site'] },
      count: { type: 'number' },
      query: { type: 'text' }
    })).toEqual({ choices: [{ name: 'picked', options: ['all', 'site'] }], numbers: [{ name: 'size', range: { min: 0, max: 96 } }] })
  })

  it('starts a number from the island in a unit the property takes, within its range, or offers none', () => {
    const size = { name: 'size', range: { min: -10, max: 200 } }
    expect(startingStateNumber(propertySpec('width')!, size)).toEqual({ kind: 'state-number', state: 'size', min: 0, max: 200, rest: 0, unit: 'px' })
    expect(startingStateNumber(propertySpec('opacity')!, size)).toEqual({ kind: 'state-number', state: 'size', min: 0, max: 1, rest: 0 })
    expect(startingStateNumber(propertySpec('rotate')!, size)).toMatchObject({ unit: 'deg', min: -10, max: 200 })
    expect(startingStateNumber(propertySpec('z-index')!, size)).toBeNull()
    expect(startingStateNumber(propertySpec('opacity')!, { name: 'size', range: { min: 2, max: 3 } })).toBeNull()
    expect(choicesOf(propertySpec('width')!, true)).toContain('state-number')
    expect(choicesOf(propertySpec('width')!)).not.toContain('state-number')
    expect(choicesOf(propertySpec('z-index')!, true)).not.toContain('state-number')
    for (const property of ['width', 'opacity', 'rotate', 'font-size', 'letter-spacing']) {
      const value = startingStateNumber(propertySpec(property)!, size)!
      valid(withDeclaration(emptyStyleSheet(), local, base, property, value))
    }
  })
})

describe('classes', () => {
  it('get ids from their names, never under SHADE\'s prefixes, numbered when taken', () => {
    const sheet = withNewClass(emptyStyleSheet(), 'Card').sheet
    expect(classIdFor(sheet, 'Card')).toBe('card-2')
    expect(classIdFor(sheet, 'Kaart groot')).toBe('kaart-groot')
    expect(classIdFor(sheet, 'Café')).toBe('cafe')
    expect(classIdFor(sheet, 'shade-hero')).toBe('c-shade-hero')
    expect(classIdFor(sheet, 'Site header')).toBe('c-site-header')
    expect(classIdFor(sheet, 'constructor')).toBe('c-constructor')
    expect(classIdFor(sheet, '!!!')).toBe('class')
  })

  it('are renamed and made containers, keeping their id', () => {
    const { sheet, id } = withNewClass(emptyStyleSheet(), 'Card')
    expect(withClassName(sheet, id, '  Big card ').classes[0]).toMatchObject({ id, name: 'Big card' })
    expect(withClassName(sheet, id, '   ')).toBe(sheet)
    const container = withContainer(sheet, id, 'inline-size')
    expect(container.classes[0]!.container).toBe('inline-size')
    expect(withContainer(container, id, null).classes[0]).not.toHaveProperty('container')
    valid(container)
  })
})

describe('the screens the editor previews', () => {
  it('edit the base at the full width desktop-first, and at the narrowest screen mobile-first', () => {
    expect(viewportsOf(emptyStyleSheet('desktop-first')).map(item => [item.id, item.width, item.breakpoint])).toEqual([['full', null, null], ['tablet', 991, 'tablet'], ['mobile', 767, 'mobile']])
    expect(viewportsOf(emptyStyleSheet('mobile-first')).map(item => [item.id, item.width, item.breakpoint])).toEqual([['base', 375, null], ['tablet', 768, 'tablet'], ['desktop', 992, 'desktop']])
  })
})

describe('properties and values', () => {
  it('puts every allowed property in one of the panel\'s sections', () => {
    expect(GROUPS.flatMap(propertiesIn).sort()).toEqual(Object.keys(PROPERTIES).sort())
  })

  it('names every allowed property and section in English and Dutch', () => {
    for (const texts of [en, nl]) {
      expect(Object.keys(texts.website.styles.properties).sort()).toEqual(Object.keys(PROPERTIES).sort())
      expect(Object.keys(texts.website.styles.groups).sort()).toEqual([...GROUPS].sort())
      expect(Object.keys(texts.website.styles.states).sort()).toEqual(['none', ...STATES].sort())
      const kinds = new Set(Object.values(PROPERTIES).flatMap(spec => valueChoices(spec)))
      for (const kind of kinds) expect(texts.website.styles.kinds, kind).toHaveProperty([kind])
    }
  })

  it('starts each kind of value a property takes with one it accepts', () => {
    const sheet = { ...emptyStyleSheet(), variables: [{ id: 'brand', modes: ['light' as const], variables: [{ name: 'brand', type: 'color' as const, values: { light: red } }] }] }
    for (const [property, spec] of Object.entries(PROPERTIES)) {
      expect(valueChoices(spec)).toContain('keyword')
      for (const choice of valueChoices(spec)) {
        if (spec.list && choice !== 'keyword') continue
        const value = startingValue(choice, spec, variablesFor(sheet, spec))
        if (!value) continue
        const context = { ...base, ...(property === 'content' ? { pseudo: 'before' as const } : {}) }
        const result = validateStyles(withDeclaration(sheet, local, context, property, value))
        expect(result.ok, `${property} ${choice}: ${result.ok ? '' : JSON.stringify(result.issues)}`).toBe(true)
      }
    }
  })

  it('offers only the variables of the types a property references', () => {
    const sheet = { ...emptyStyleSheet(), variables: [{ id: 'theme', modes: ['light' as const], variables: [{ name: 'brand', type: 'color' as const, values: { light: red } }, { name: 'gap', type: 'size' as const, values: { light: { kind: 'length' as const, value: 1, unit: 'rem' as const } } }] }] }
    expect(variablesFor(sheet, propertySpec('color')!).map(item => item.name)).toEqual(['brand'])
    expect(variablesFor(sheet, propertySpec('row-gap')!).map(item => item.name)).toEqual(['gap'])
    expect(variablesFor(sheet, propertySpec('display')!)).toEqual([])
  })

  it('describes values briefly', () => {
    expect(describeValue({ kind: 'length', value: 1.5, unit: 'rem' })).toBe('1.5rem')
    expect(describeValue({ kind: 'var', name: 'color-primary' })).toBe('--color-primary')
    expect(describeValue({ kind: 'tracks', tracks: [{ kind: 'length', value: 1, unit: 'fr' }, { kind: 'minmax', min: { kind: 'length', value: 10, unit: 'rem' }, max: { kind: 'keyword', value: 'auto' } }] })).toBe('1fr minmax(10rem, auto)')
    expect(describeValue({ kind: 'list', items: [{ kind: 'keyword', value: 'center' }, { kind: 'length', value: 10, unit: '%' }] })).toBe('center 10%')
    expect(describeValue({ kind: 'calc', left: { kind: 'length', value: 100, unit: '%' }, operator: '-', right: { kind: 'length', value: 96, unit: 'px' } })).toBe('100% − 96px')
    expect(describeValue({ kind: 'radial-gradient', shape: 'circle', repeating: true, stops: [] })).toBe('↻ circle')
    expect(describeValue({ kind: 'areas', rows: [['header', 'header'], [null, 'main']] })).toBe('header header / . main')
    expect(describeValue({ kind: 'filter', functions: [{ name: 'blur', radius: { kind: 'length', value: 4, unit: 'px' } }, { name: 'sepia', amount: 1 }] })).toBe('blur sepia')
    expect(describeValue({ kind: 'clip', shape: 'polygon', points: [] })).toBe('polygon')
  })

  it('offers sums of sizes where a property takes them, and radial gradients beside linear ones', () => {
    expect(valueChoices(propertySpec('width')!)).toContain('calc')
    expect(valueChoices(propertySpec('font-size')!)).not.toContain('calc')
    expect(valueChoices(propertySpec('background-image')!)).toEqual(expect.arrayContaining(['gradient', 'radial-gradient']))
    expect(startingValue('calc', propertySpec('width')!)).toEqual({ kind: 'calc', left: { kind: 'length', value: 100, unit: '%' }, operator: '-', right: { kind: 'length', value: 0, unit: 'px' } })
    expect(GROUPS).toContain('forms')
    expect(propertiesIn('forms')).toEqual(['accent-color', 'resize'])
  })

  it('offers a text shadow as a shadow, and reads a typed grid area\'s name', () => {
    expect(valueChoices(propertySpec('text-shadow')!)).toEqual(['shadow', 'var', 'keyword'])
    expect(valueChoices(propertySpec('clip-path')!)).toEqual(['clip', 'keyword'])
    expect(valueChoices(propertySpec('grid-template-areas')!)).toEqual(['areas', 'keyword'])
    expect(areaNameOf(' Header ')).toBe('header')
    expect(areaNameOf('')).toBeNull()
    expect(areaNameOf('.')).toBeNull()
    for (const typed of ['auto', 'span', '1a', 'a b', 'a"', 'a;}']) expect(areaNameOf(typed), typed).toBeUndefined()
  })
})

describe('the value controls', () => {
  it('offers the usual units first, the rest after, and leaves out an empty group', () => {
    expect(unitGroups(['px', 'rem', 'em', 'ch', 'vw', 'svh', '%'])).toEqual([['px', 'rem', 'em', '%', 'vw'], ['ch', 'svh']])
    expect(unitGroups(['ch', 'ex'])).toEqual([['ch', 'ex']])
    expect(unitGroups(['px'])).toEqual([['px']])
  })

  it('steps a number by 1, 10 with Shift and 0.1 with Alt, without drifting, and only whole numbers when asked', () => {
    const keys = (shift = false, alt = false) => ({ shift, alt })
    expect(stepped(4, 1, keys())).toBe(5)
    expect(stepped(4, -1, keys(true))).toBe(-6)
    expect(stepped(0.2, 1, keys(false, true))).toBe(0.3)
    expect(stepped(1, 1, keys(false, true), true)).toBe(2)
  })

  it('takes a typed number within its min and max, null for an optional empty field, and nothing for what is not one', () => {
    expect(typedNumber(' 4 ', {})).toBe(4)
    expect(typedNumber('1.5', { min: 0, max: 1 })).toBe(1)
    expect(typedNumber('-3', { min: 0, max: 1 })).toBe(0)
    expect(typedNumber('', { optional: true })).toBeNull()
    expect(typedNumber('', {})).toBeUndefined()
    expect(typedNumber('abc', {})).toBeUndefined()
    expect(typedNumber('1.5', { integer: true })).toBeUndefined()
  })

  it('shows short keyword lists as buttons, longer ones only when each has an icon, and never mixed kinds or lists', () => {
    expect(segmentedKeywords(propertySpec('position')!)).toEqual(['static', 'relative', 'absolute', 'fixed', 'sticky'])
    expect(segmentedKeywords(propertySpec('display')!)).toBeNull()
    // Six keywords: buttons only with an icon for each.
    expect(segmentedKeywords(propertySpec('text-align')!)).toBeNull()
    expect(segmentedKeywords(propertySpec('text-align')!, KEYWORD_ICONS['text-align'])).toHaveLength(6)
    // A size takes lengths too: no buttons.
    expect(segmentedKeywords(propertySpec('width')!)).toBeNull()
    // Every icon names a keyword the property takes.
    for (const [property, icons] of Object.entries(KEYWORD_ICONS)) {
      expect(propertySpec(property)!.keywords).toEqual(expect.arrayContaining(Object.keys(icons)))
    }
  })
})

describe('3D transforms in the panel', () => {
  const rotate = propertySpec('rotate')!
  const translate = propertySpec('translate')!

  it('offers a turn as an angle or about an axis, starting about x by 0 degrees, and its two items typed by place', () => {
    expect(choicesOf(rotate)).toEqual(['angle', 'list', 'keyword'])
    expect(choicesOf(translate)).toEqual(['list', 'keyword'])
    const start = startingList(rotate)!
    expect(start).toEqual({ kind: 'list', items: [{ kind: 'keyword', value: 'x' }, { kind: 'angle', value: 0, unit: 'deg' }] })
    expect(itemSpecOf(rotate, 0)).toEqual({ keywords: ['x', 'y', 'z'] })
    expect(itemSpecOf(rotate, 1)).toEqual({ angle: true })
    // What it starts from is valid as it is.
    expect(validateStyles({ ...emptyStyleSheet(), classes: [{ id: 'tilt', name: 'Tilt', rules: [{ declarations: { rotate: start } }] }] }).ok).toBe(true)
  })

  it('offers colour variables as items of a transition\'s properties, to fade the variables themselves', () => {
    const transition = propertySpec('transition-property')!
    expect(choicesOf(itemSpecOf(transition, 0))).toEqual(['var', 'keyword'])
    expect(itemSpecOf(transition, 0).vars).toEqual(['color'])
    const sheet = { ...emptyStyleSheet(), variables: [{ id: 'c', modes: ['light' as const], variables: [{ name: 'glow', type: 'color' as const, values: { light: { kind: 'color' as const, hex: '#fff' } } }] }] }
    const styled = withDeclaration(sheet, local, base, 'transition-property', { kind: 'list', items: [{ kind: 'var', name: 'glow' }, { kind: 'keyword', value: 'opacity' }] })
    expect(validateStyles(styled).ok).toBe(true)
  })

  it('adds a depth of 0px as the third value of a move, never a percentage, and nothing past it', () => {
    const items = [{ kind: 'length', value: -50, unit: '%' }, { kind: 'length', value: 0, unit: 'px' }] as const
    expect(nextItem(translate, [...items])).toEqual({ kind: 'length', value: 0, unit: 'px' })
    expect(itemSpecOf(translate, 2)).toEqual({ length: translate.depth })
    expect(itemSpecOf(translate, 2).length!.units).not.toContain('%')
    expect(itemSpecOf(translate, 0).length!.units).toContain('%')
    expect(itemSpecOf(translate, 0)).not.toHaveProperty('depth')
    expect(validateStyles({ ...emptyStyleSheet(), classes: [{ id: 'near', name: 'Near', rules: [{ declarations: { translate: { kind: 'list', items: [...items, nextItem(translate, [...items])] } } }] }] }).ok).toBe(true)
  })

  it('lists the mask as a section of its own after the effects, its image a gradient only, which goes in and out of the sheet', () => {
    expect(propertiesIn('mask')).toEqual(['mask-image', 'mask-size', 'mask-position', 'mask-repeat'])
    expect(GROUPS.indexOf('mask')).toBe(GROUPS.indexOf('effects') + 1)
    expect(choicesOf(PROPERTIES['mask-image']!)).toEqual(['gradient', 'radial-gradient', 'keyword'])
    expect(choicesOf(PROPERTIES['mask-size']!)).toEqual(choicesOf(PROPERTIES['background-size']!))
    const glow: StyleValue = { kind: 'radial-gradient', shape: 'circle', position: { x: 30, y: 40 }, stops: [{ color: { kind: 'var', name: 'color-primary' } }, { color: { kind: 'color', hex: '#0000' }, at: 100 }] }
    const source: StyleSource = { kind: 'local', treeId: 'page-1', nodeId: 'words' }
    const masked = withDeclaration(emptyStyleSheet(), source, base, 'mask-image', glow)
    expect(ruleFor(masked, source, base)?.declarations['mask-image']).toEqual(glow)
    expect(withDeclaration(masked, source, base, 'mask-image', null)).toEqual(emptyStyleSheet())
  })

  it('lists the perspective, its origin, children in 3D and the back side with the effects; the origin with a perspective', () => {
    expect(propertiesIn('effects')).toEqual(expect.arrayContaining(['perspective', 'perspective-origin', 'transform-style', 'backface-visibility']))
    expect(applies('perspective-origin', () => undefined)).toBe(false)
    expect(applies('perspective-origin', name => (name === 'perspective' ? { kind: 'length', value: 1200, unit: 'px' } : undefined))).toBe(true)
    expect(applies('perspective-origin', name => (name === 'perspective' ? { kind: 'keyword', value: 'none' } : undefined))).toBe(false)
    expect(segmentedKeywords(propertySpec('transform-style')!)).toEqual(['flat', 'preserve-3d'])
    expect(segmentedKeywords(propertySpec('backface-visibility')!)).toEqual(['visible', 'hidden'])
  })
})

describe('sides and what applies', () => {
  it('shows a set of sides as one row where its first property is, and a lone side on its own', () => {
    const entries = entriesOf(['display', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'opacity'])
    expect(entries.map(entry => (entry.kind === 'sides' ? `sides:${entry.set.id}` : entry.property))).toEqual(['display', 'sides:margin', 'opacity'])
    // A search that lists one side shows it as a property; two make a row of those two.
    expect(entriesOf(['margin-top'])).toEqual([{ kind: 'property', property: 'margin-top' }])
    expect(entriesOf(['row-gap', 'column-gap'])).toMatchObject([{ kind: 'sides', set: { id: 'gap' }, properties: ['row-gap', 'column-gap'] }])
    // Every set names properties the styles know, and a side for each.
    for (const set of SIDE_SETS) {
      expect(set.properties.every(property => propertySpec(property))).toBe(true)
      expect(set.sides).toHaveLength(set.properties.length)
    }
  })

  it('lists a property only where it does something, by the values that apply', () => {
    const values = (applied: Record<string, StyleValue>) => (property: string) => applied[property] ?? null
    const keyword = (value: string): StyleValue => ({ kind: 'keyword', value })
    const block = values({ display: keyword('block') })
    expect(applies('flex-direction', block)).toBe(false)
    expect(applies('justify-content', block)).toBe(false)
    expect(applies('flex-direction', values({ display: keyword('flex') }))).toBe(true)
    expect(applies('justify-content', values({ display: keyword('grid') }))).toBe(true)
    expect(applies('grid-template-columns', values({ display: keyword('flex') }))).toBe(false)
    // Offsets need a position other than static; a decoration's details a decoration; and so on.
    expect(applies('top', values({}))).toBe(false)
    expect(applies('top', values({ position: keyword('static') }))).toBe(false)
    expect(applies('top', values({ position: keyword('sticky') }))).toBe(true)
    expect(applies('text-decoration-color', values({ 'text-decoration-line': keyword('none') }))).toBe(false)
    expect(applies('text-decoration-color', values({ 'text-decoration-line': keyword('underline') }))).toBe(true)
    // A text outline's colour needs its width.
    expect(applies('text-stroke-color', values({}))).toBe(false)
    expect(applies('text-stroke-color', values({ 'text-stroke-width': { kind: 'length', value: 2, unit: 'px' } }))).toBe(true)
    // A mask's size, place and repeat need a mask.
    const fade: StyleValue = { kind: 'gradient', angle: 180, stops: [{ color: { kind: 'color', hex: '#000' } }, { color: { kind: 'color', hex: '#0000' } }] }
    for (const property of ['mask-size', 'mask-position', 'mask-repeat']) {
      expect(applies(property, values({})), property).toBe(false)
      expect(applies(property, values({ 'mask-image': keyword('none') })), property).toBe(false)
      expect(applies(property, values({ 'mask-image': fade })), property).toBe(true)
    }
    // An item's own flex properties, and anything not listed, always apply.
    expect(applies('flex-grow', block)).toBe(true)
    expect(applies('opacity', block)).toBe(true)
  })

  it('lists each property that depends on another only with that one set, to something other than none or normal', () => {
    const values = (applied: Record<string, StyleValue>) => (property: string) => applied[property] ?? null
    const keyword = (value: string): StyleValue => ({ kind: 'keyword', value })
    const image: StyleValue = { kind: 'image', path: '/hero.png' }
    const length: StyleValue = { kind: 'length', value: 12, unit: 'rem' }
    const cases: [string[], Record<string, StyleValue>, Record<string, StyleValue>][] = [
      [['flex-direction', 'flex-wrap'], { display: keyword('inline-flex') }, { display: keyword('inline-grid') }],
      [['align-items', 'align-content', 'justify-items', 'row-gap', 'column-gap'], { display: keyword('inline-grid') }, { display: keyword('inline') }],
      [['grid-template-rows', 'grid-template-areas', 'grid-auto-flow'], { display: keyword('grid') }, { display: keyword('flex') }],
      [['right', 'bottom', 'left'], { position: keyword('absolute') }, { position: keyword('static') }],
      [['text-decoration-style', 'text-decoration-thickness', 'text-underline-offset'], { 'text-decoration-line': keyword('underline') }, { 'text-decoration-line': keyword('none') }],
      [['background-size', 'background-position', 'background-repeat'], { 'background-image': image }, { 'background-image': keyword('none') }],
      [['column-rule-width', 'column-rule-style', 'column-rule-color'], { 'column-count': { kind: 'number', value: 2 } }, {}],
      [['column-rule-width', 'column-rule-style', 'column-rule-color'], { 'column-width': length }, { 'column-count': keyword('normal') }],
      [['outline-color', 'outline-offset'], { 'outline-style': keyword('solid') }, { 'outline-style': keyword('none') }],
      [['transition-duration', 'transition-timing-function', 'transition-delay'], { 'transition-property': keyword('all') }, { 'transition-property': keyword('none') }]
    ]
    for (const [properties, on, off] of cases) {
      for (const property of properties) {
        expect(applies(property, values(on)), `${property} with ${JSON.stringify(on)}`).toBe(true)
        expect(applies(property, values(off)), `${property} with ${JSON.stringify(off)}`).toBe(false)
      }
    }
  })
})

describe('the Link class (UI review 6c)', () => {
  it('is added once, valid, with the theme\'s colour, an underline and a thicker one on hover', () => {
    const sheet = withLinkClass(emptyStyleSheet())
    const link = sheet.classes.find(item => item.id === LINK_CLASS)!
    expect(link.name).toBe('Link')
    expect(link.rules.map(rule => rule.state ?? 'base')).toEqual(['base', 'hover'])
    expect(validateStyles(sheet).ok).toBe(true)
    expect(withLinkClass(sheet)).toBe(sheet)
    // With the theme's variables, in its colour.
    const themed = withLinkClass({ ...emptyStyleSheet(), variables: [{ id: 'theme', modes: ['light'], variables: [{ name: 'color-primary', type: 'color', values: { light: { kind: 'color', hex: '#1d4ed8' } } }] }] } as StyleSheet)
    expect(themed.classes[0]!.rules[0]!.declarations.color).toEqual({ kind: 'var', name: 'color-primary' })
    expect(validateStyles(themed)).toMatchObject({ ok: true })
  })
})
