import { describe, expect, it } from 'vitest'
import { treeChanges } from '../../server/changes.ts'

const heading = (words: Record<string, string>) => ({ id: 'h', type: 'element', tag: 'h1', attributes: {}, children: [{ id: 't', type: 'text', value: { kind: 'literal', value: words } }] })
const tree = (...nodes: unknown[]) => ({ version: 2, nodes })
const note = { message: 'Styles and animations are kept with the site, not in versions: publishing puts their latest state live.', key: 'website.changes.note' }

// What SHADE's version history, reviews and AI changes list for a page's tree (editor plan C8, SHADE decision 0005).
describe('treeChanges', () => {
  it('lists a tree\'s changes node by node, with words in the language asked for and the fields by their texts', () => {
    expect(treeChanges(tree(heading({ nl: 'Welkom', en: 'Welcome' })), tree(heading({ nl: 'Hallo', en: 'Welcome' })), { locale: 'en' })).toEqual({
      changes: [{ kind: 'changed', label: { message: 'Text', key: 'website.history.nodes.text' }, excerpt: 'Welcome', details: [{ message: 'text (nl)', key: 'website.changes.fields.valueIn', params: { language: 'nl' } }] }],
      more: 0,
      note
    })
  })

  it('lists an added subtree once, by its top node, and reads a missing tree as an empty one', () => {
    expect(treeChanges(null, tree(heading({ nl: 'Hallo' })), {}).changes).toEqual([{ kind: 'added', label: { message: '<h1>' }, excerpt: 'Hallo' }])
    expect(treeChanges(tree(heading({ nl: 'Hallo' })), tree(), {}).changes).toEqual([{ kind: 'removed', label: { message: '<h1>' }, excerpt: 'Hallo' }])
    expect(treeChanges(tree(heading({ nl: 'Hallo' })), tree(heading({ nl: 'Hallo' })), {}).changes).toEqual([])
  })

  it('names attributes by their own names and other fields by their texts', () => {
    const link = (href: string, tag = 'a') => ({ id: 'a', type: 'element', tag, attributes: { href: { kind: 'literal', value: href } }, children: [] })
    expect(treeChanges(tree(link('/a')), tree(link('/b', 'button')), {}).changes[0]!.details).toEqual([
      { message: 'href' },
      { message: 'element type', key: 'website.changes.fields.tag' }
    ])
  })
})
