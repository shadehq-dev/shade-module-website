import { describe, expect, it } from 'vitest'
import { SCHEMA_VERSION, type NodeTree, type TreeNode } from '@shadestack/tree'
import type { EditorData } from '../shared/data'
import { attributeType, checkerFor, checkFormula, completions, dataTree, formulaOf, liveValue, replaceWord, scopeAt, type LiveValues } from './bindings'

/*
 * The website editor's bindings (editor plan C4) without Vue: the scope where a node stands, the data picker's tree
 * with live values, a formula checked as the save checks it, and the formula bar's autocomplete.
 */

const text = { kind: 'text' } as const
const data: EditorData = {
  types: {
    entry: { kind: 'object', fields: { title: text, seo: { kind: 'object', fields: { description: { kind: 'optional', type: text } } } } },
    site: { kind: 'object', fields: { name: text, url: { kind: 'url' } } },
    sources: { 'collection:posts': { kind: 'object', fields: { id: text, title: text, date: { kind: 'optional', type: { kind: 'date' } } } } }
  },
  sources: [{ name: 'collection:posts', label: 'Posts', parameters: [] }],
  site: { name: 'Voorbeeld', url: 'https://example.org' }
}

const tree: NodeTree = {
  version: SCHEMA_VERSION,
  nodes: [{
    id: 'posts',
    type: 'each',
    source: { kind: 'literal', value: { source: 'collection:posts' } },
    item: 'post',
    index: 'at',
    key: { type: 'path', root: 'post', keys: ['id'] },
    children: [{ id: 'title', type: 'text', value: { kind: 'literal', value: { nl: 'x' } } }],
    empty: [{ id: 'none', type: 'text', value: { kind: 'literal', value: { nl: 'Niets' } } }]
  } as TreeNode]
}

const values: LiveValues = { entry: { title: 'Nieuws', seo: {} }, site: data.site, items: { posts: { id: 'p1', title: 'Eerste bericht', date: '2026-10-01' } } }

describe('the scope', () => {
  it('holds the page, the site and the item of each loop a node stands in, not in its empty list', () => {
    expect(scopeAt(tree, 'title').items.map(item => item.name)).toEqual(['post'])
    expect(scopeAt(tree, 'none').items).toEqual([])
    expect(scopeAt(tree, 'posts').roots).toEqual(['entry', 'site'])
  })

  it('lists what may be read, with live values, for the data picker', () => {
    const entries = dataTree(scopeAt(tree, 'title'), data, values)
    expect(entries.map(entry => entry.path)).toEqual(['entry', 'site', 'post', 'at'])
    expect(entries[0]!.children.map(entry => [entry.path, entry.value])).toEqual([['entry.title', 'Nieuws'], ['entry.seo', undefined]])
    expect(entries[2]!.children.find(entry => entry.path === 'post.title')).toMatchObject({ type: 'text', value: 'Eerste bericht' })
  })
})

describe('the formula bar', () => {
  const checker = checkerFor(data)
  const place = (id: string) => ({ expected: 'content' as const, scope: scopeAt(tree, id) })

  it('checks a formula as the save does, and says where it is wrong', () => {
    const ok = checkFormula('upper(post.title)', place('title'), checker)
    if (!ok.ok) throw new Error(ok.problems[0]!.message)
    expect(formulaOf(ok.expression)).toBe('upper(post.title)')

    const unknown = checkFormula('post.price', place('title'), checker)
    expect(unknown).toMatchObject({ ok: false, problems: [{ start: 0, end: 10 }] })
    const outside = checkFormula('post.title', place('none'), checker)
    expect(outside.ok).toBe(false)
    expect(checkFormula('post.', place('title'), checker)).toMatchObject({ ok: false, problems: [{ message: expect.any(String) }] })
  })

  it('shows what a formula gives now', () => {
    const parsed = checkFormula('upper(post.title)', place('title'), checker)
    if (!parsed.ok) throw new Error(parsed.problems[0]!.message)
    expect(liveValue(parsed.expression, scopeAt(tree, 'title'), values, 'nl')).toEqual({ value: 'EERSTE BERICHT' })
    expect(liveValue(parsed.expression, scopeAt(tree, 'title'), { ...values, items: {} }, 'nl')).toHaveProperty('problem')
  })

  it('suggests names in scope and functions for the word being typed, and puts the one chosen in its place', () => {
    const entries = dataTree(scopeAt(tree, 'title'), data, values)
    expect(completions('post.t', 6, entries).map(item => item.insert)).toEqual(['post.title'])
    expect(completions('upp', 3, entries).map(item => item.insert)).toEqual(['upper('])
    expect(completions('', 0, entries)).toEqual([])
    expect(replaceWord('1 + post.t', 10, 'post.title')).toEqual({ text: '1 + post.title', cursor: 14 })
  })

  it('binds only the attributes the save lets be bound', () => {
    expect(attributeType({ kind: 'url', schemes: ['https'] } as never)).toBe('url')
    expect(attributeType({ kind: 'text' } as never)).toBe('text')
    expect(attributeType({ kind: 'enum', values: ['a'] } as never)).toBeNull()
  })
})
