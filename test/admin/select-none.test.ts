import { readdirSync, readFileSync } from 'node:fs'
import { TAGS } from '@shadestack/tree/html'
import { describe, expect, it } from 'vitest'
import { attributesOf } from '../../admin/editor.ts'
import { attributeItems, fromSelect, NONE, toSelect, withNone } from '../../admin/select-none.ts'

// Nuxt UI's select throws when an item's value is '' (it keeps '' for clearing to the placeholder).
describe('the "none" choice of a select', () => {
  it('puts a none item with a value that is not empty first', () => {
    const items = withNone('Nowhere', [{ label: 'state.answer', value: 'answer' }])
    expect(items).toEqual([{ label: 'Nowhere', value: NONE }, { label: 'state.answer', value: 'answer' }])
    expect(NONE).not.toBe('')
  })

  it('maps the empty value to the none item and back', () => {
    for (const empty of ['', undefined, null]) expect(toSelect(empty)).toBe(NONE)
    expect(fromSelect(toSelect(''))).toBe('')
    expect(toSelect('here')).toBe('here')
    expect(fromSelect('here')).toBe('here')
    expect(toSelect(' ')).toBe(' ')
  })

  it('gives every attribute of every element a select without an empty value', () => {
    for (const tag of Object.keys(TAGS)) {
      for (const [name, spec] of attributesOf(tag)) {
        const values = attributeItems(spec, 'None').map(item => item.value)
        expect(values, `<${tag} ${name}>`).not.toContain('')
        expect(values[0]).toBe(NONE)
      }
    }
  })

  it('leaves no item with an empty value in the admin\'s components', () => {
    const dir = new URL('../../admin/', import.meta.url)
    const offenders = readdirSync(dir).filter(file => file.endsWith('.vue')).filter(file => /\{\s*label:[^{}]*value:\s*''\s*\}/.test(readFileSync(new URL(file, dir), 'utf8')))
    expect(offenders).toEqual([])
  })
})
