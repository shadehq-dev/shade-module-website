import { describe, expect, it } from 'vitest'
import { SCHEMA_VERSION, type NodeTree, type TreeNode } from '@shadestack/tree'
import { blocksFromClipboard, clipboardText, History, insertOperation, moveOperation, moveTarget, outline, rangeOf, topSelected } from './editor'

/*
 * The website editor's structure (editor plan C2) without Vue: the panel's rows, the selection, keyboard moves, what
 * the canvas is sent, undo and redo, and the clipboard. The blocks' own rules are core's operations' (their tests).
 */

const block = (id: string, component: string, children?: TreeNode[]): TreeNode =>
  ({ id, type: 'component', component, props: {}, ...(children ? { slots: { children } } : {}) } as TreeNode)
const tree: NodeTree = {
  version: SCHEMA_VERSION,
  nodes: [
    block('hero', 'hero'),
    block('sec', 'section', [block('cols', 'columns', [block('c1', 'column', [block('txt', 'rich-text')]), block('c2', 'column', [])])]),
    block('end', 'spacer')
  ]
}

describe('the structure panel\'s rows', () => {
  it('lists every block in page order with its depth, parent and the types above it', () => {
    expect(outline(tree).map(row => [row.id, row.depth, row.parentId, row.index])).toEqual([
      ['hero', 0, null, 0], ['sec', 0, null, 1], ['cols', 1, 'sec', 0], ['c1', 2, 'cols', 0], ['txt', 3, 'c1', 0], ['c2', 2, 'cols', 1], ['end', 0, null, 2]
    ])
    expect(outline(tree).find(row => row.id === 'txt')!.ancestors).toEqual(['section', 'columns', 'column'])
    expect(outline(tree).find(row => row.id === 'c2')!.hasChildren).toBe(false)
  })

  it('leaves out the blocks inside a collapsed one', () => {
    expect(outline(tree, new Set(['cols'])).map(row => row.id)).toEqual(['hero', 'sec', 'cols', 'end'])
  })
})

describe('the selection', () => {
  it('acts on the selected blocks in page order, without those inside another selected one', () => {
    expect(topSelected(tree, new Set(['end', 'txt', 'sec', 'hero']))).toEqual(['hero', 'sec', 'end'])
    expect(topSelected(tree, new Set(['ghost']))).toEqual([])
  })

  it('selects a range in page order from the anchor, either way', () => {
    const rows = outline(tree)
    expect(rangeOf(rows, 'cols', 'txt')).toEqual(['cols', 'c1', 'txt'])
    expect(rangeOf(rows, 'end', 'c2')).toEqual(['c2', 'end'])
    expect(rangeOf(rows, 'ghost', 'end')).toEqual(['end'])
  })
})

describe('keyboard moves', () => {
  it('go up and down among siblings, out of the parent, and into the block before', () => {
    expect(moveTarget(tree, 'sec', 'up')).toEqual({ parentId: null, index: 0 })
    expect(moveTarget(tree, 'sec', 'down')).toEqual({ parentId: null, index: 2 })
    expect(moveTarget(tree, 'cols', 'out')).toEqual({ parentId: null, index: 2 })
    expect(moveTarget(tree, 'end', 'in')).toEqual({ parentId: 'sec', index: 1 })
  })

  it('go nowhere past an end, out of the top level or into nothing', () => {
    expect(moveTarget(tree, 'hero', 'up')).toBeNull()
    expect(moveTarget(tree, 'end', 'down')).toBeNull()
    expect(moveTarget(tree, 'hero', 'out')).toBeNull()
    expect(moveTarget(tree, 'hero', 'in')).toBeNull()
    expect(moveTarget(tree, 'ghost', 'up')).toBeNull()
  })
})

describe('what the canvas is sent', () => {
  it('names a block and where it now stands, in the lists the tree\'s operations use', () => {
    expect(insertOperation(tree, 'txt')).toEqual({ op: 'insert', node: block('txt', 'rich-text'), position: { parentId: 'c1', list: 'slot:children', index: 0 } })
    expect(moveOperation(tree, 'end')).toEqual({ op: 'move', id: 'end', position: { parentId: null, list: 'children', index: 2 } })
    expect(() => moveOperation(tree, 'ghost')).toThrow()
  })
})

describe('undo and redo', () => {
  const step = (id: string): NodeTree => ({ version: SCHEMA_VERSION, nodes: [block(id, 'spacer')] })

  it('go back and forth over whole trees, and a new change clears what could be redone', () => {
    const history = new History()
    const [a, b, c] = [step('a'), step('b'), step('c')]
    history.record(a)
    history.record(b)
    expect(history.undo(c)).toBe(b)
    expect(history.undo(b)).toBe(a)
    expect(history.undo(a)).toBeNull()
    expect(history.redo(a)).toBe(b)
    expect(history.canRedo).toBe(true)
    history.record(b)
    expect(history.canRedo).toBe(false)
  })

  it('keeps at most its limit of steps', () => {
    const history = new History(2)
    for (const id of ['a', 'b', 'c']) history.record(step(id))
    expect(history.undo(step('now'))!.nodes[0]!.id).toBe('c')
    expect(history.undo(step('c'))!.nodes[0]!.id).toBe('b')
    expect(history.undo(step('b'))).toBeNull()
  })
})

describe('the clipboard', () => {
  it('carries copied blocks as JSON another tab can read back', () => {
    const nodes = [block('hero', 'hero'), block('end', 'spacer')]
    expect(blocksFromClipboard(clipboardText(nodes))).toEqual(nodes)
  })

  it('takes nothing else: other text, another kind, no blocks, too many', () => {
    expect(blocksFromClipboard('Sky days')).toBeNull()
    expect(blocksFromClipboard('{"kind":"other","v":1,"nodes":[{}]}')).toBeNull()
    expect(blocksFromClipboard('{"kind":"shade:blocks","v":1,"nodes":[]}')).toBeNull()
    expect(blocksFromClipboard(clipboardText(Array.from({ length: 101 }, (_, index) => block(`b${index}`, 'spacer'))))).toBeNull()
    expect(blocksFromClipboard('{"kind":"shade:blocks",')).toBeNull()
  })
})
