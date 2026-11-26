import { describe, expect, it } from 'vitest'
import { emptyStyleSheet } from '@shadestack/styles'
import { createExpressionChecker, findNode, insertNode, SCHEMA_VERSION, updateNode, validateTree, WIDGETS, type NodeTree, type TreeNode, type WidgetName } from '@shadestack/tree'
import { animationsFromClipboard, attributesOf, clipboardText, ELEMENT_KINDS, flagOf, History, insertOperation, listOfRow, moveOperation, moveTarget, nodesFromClipboard, outline, stylesFromClipboard, rangeOf, rowIcon, rowSummary, settingSection, tagChoices, textOf, topSelected, updateOperation, widgetEntries, withNewIds } from '../../admin/editor.ts'
import { ownStylesOf, withCopiedStyles } from '../../shared/copying.ts'
import en from '../../admin/locales/en.json'
import nl from '../../admin/locales/nl.json'

/*
 * The website editor's structure (editor plan C2, C3) without Vue: the panel's rows, the selection, keyboard moves, what
 * the canvas is sent, undo and redo, the clipboard, the elements the picker offers and the settings a tag has. The
 * nesting rules are the tree's operations' (their tests).
 */

const text = (id: string, value: Record<string, string>): TreeNode => ({ id, type: 'text', value: { kind: 'literal', value } })
const element = (id: string, tag: string, children?: TreeNode[]): TreeNode => ({ id, type: 'element', tag, ...(children ? { children } : {}) } as TreeNode)
const tree: NodeTree = {
  version: SCHEMA_VERSION,
  nodes: [
    element('title', 'h1', [text('title-text', { nl: 'Welkom', en: 'Welcome' })]),
    element('sec', 'section', [element('box', 'div', [element('c1', 'p', [text('txt', { nl: 'Hallo' })]), element('c2', 'div', [])])]),
    element('end', 'hr')
  ]
}

describe('the structure panel\'s rows', () => {
  it('lists every node in page order with its tag, depth and parent', () => {
    expect(outline(tree).map(row => [row.id, row.type, row.depth, row.parentId, row.index])).toEqual([
      ['title', 'h1', 0, null, 0], ['title-text', 'text', 1, 'title', 0], ['sec', 'section', 0, null, 1], ['box', 'div', 1, 'sec', 0],
      ['c1', 'p', 2, 'box', 0], ['txt', 'text', 3, 'c1', 0], ['c2', 'div', 2, 'box', 1], ['end', 'hr', 0, null, 2]
    ])
    expect(outline(tree).find(row => row.id === 'c2')!.hasChildren).toBe(false)
  })

  it('leaves out what is inside a collapsed element', () => {
    expect(outline(tree, new Set(['box', 'title'])).map(row => row.id)).toEqual(['title', 'sec', 'box', 'end'])
  })

  it('names a node by its text in the language asked for, else the first it has', () => {
    expect(textOf(findNode(tree, 'title')!.node, 'en')).toBe('Welcome')
    expect(textOf(findNode(tree, 'sec')!.node, 'en')).toBe('Hallo')
    expect(textOf(element('long', 'p', [text('t', { nl: 'a'.repeat(80) })]), 'nl')).toHaveLength(60)
  })

  it('keeps the texts of different blocks apart, but not a word split over inline elements', () => {
    const hero = element('hero', 'section', [
      element('h', 'h2', [text('h-text', { nl: 'FIETSENMAKER IN NOORD EN ZUID' })]),
      element('p', 'p', [element('b', 'strong', [text('b-text', { nl: 'Fiets' })]), text('p-text', { nl: 'en vandaag gebracht' })]),
      element('d', 'div', [text('d1', { nl: 'Morgen' }), element('br', 'br'), text('d2', { nl: 'klaar' })])
    ])
    expect(textOf(hero, 'nl', 100)).toBe('FIETSENMAKER IN NOORD EN ZUID Fietsen vandaag gebracht Morgen klaar')
  })
})

/** A page with an If (with an Otherwise) and an Each over the posts (editor plan C4). */
const logic: NodeTree = {
  version: SCHEMA_VERSION,
  nodes: [
    { id: 'when', type: 'if', condition: { kind: 'literal', value: true }, then: [element('yes', 'p', [text('yes-text', { nl: 'Ja' })])], else: [element('no', 'p')] },
    {
      id: 'posts',
      type: 'each',
      source: { kind: 'literal', value: { source: 'collection:posts' } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] },
      children: [{ id: 'post-title', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'post', keys: ['title'] } } }]
    } as TreeNode
  ]
}

describe('the structure of If and Each', () => {
  it('shows each of their lists as a row, empty ones too, with what each list holds below it', () => {
    expect(outline(logic).map(row => [row.id, row.type, row.depth, row.list])).toEqual([
      ['when', 'if', 0, 'children'], ['when:then', 'list', 1, 'then'], ['yes', 'p', 2, 'then'], ['yes-text', 'text', 3, 'children'], ['when:else', 'list', 1, 'else'], ['no', 'p', 2, 'else'],
      ['posts', 'each', 0, 'children'], ['posts:children', 'list', 1, 'children'], ['post-title', 'text', 2, 'children'], ['posts:empty', 'list', 1, 'empty']
    ])
    expect(listOfRow('posts:empty')).toEqual({ nodeId: 'posts', list: 'empty' })
    expect(listOfRow('posts')).toBeNull()
    // A list's row is no node: it is never acted on.
    expect(topSelected(logic, new Set(['when:else', 'no']))).toEqual(['no'])
    expect(textOf(findNode(logic, 'posts')!.node, 'nl')).toBe('= post.title')
  })

  it('moves within a list, out of it, and into an If\'s first list', () => {
    expect(moveTarget(logic, 'no', 'out')).toEqual({ parentId: null, list: 'children', index: 1 })
    expect(moveTarget(logic, 'posts', 'in')).toEqual({ parentId: 'when', list: 'then', index: 1 })
    const copy = withNewIds(findNode(logic, 'when')!.node) as TreeNode
    expect(outline({ version: SCHEMA_VERSION, nodes: [copy] }).filter(row => row.type !== 'list' && findNode(logic, row.id))).toEqual([])
  })
})

describe('the selection', () => {
  it('acts on the selected nodes in page order, without those inside another selected one', () => {
    expect(topSelected(tree, new Set(['end', 'txt', 'sec', 'title']))).toEqual(['title', 'sec', 'end'])
    expect(topSelected(tree, new Set(['ghost']))).toEqual([])
  })

  it('selects a range in page order from the anchor, either way', () => {
    const rows = outline(tree)
    expect(rangeOf(rows, 'box', 'txt')).toEqual(['box', 'c1', 'txt'])
    expect(rangeOf(rows, 'end', 'c2')).toEqual(['c2', 'end'])
    expect(rangeOf(rows, 'ghost', 'end')).toEqual(['end'])
  })
})

describe('keyboard moves', () => {
  it('go up and down among siblings, out of the parent, and into the element before', () => {
    expect(moveTarget(tree, 'sec', 'up')).toEqual({ parentId: null, list: 'children', index: 0 })
    expect(moveTarget(tree, 'sec', 'down')).toEqual({ parentId: null, list: 'children', index: 2 })
    expect(moveTarget(tree, 'box', 'out')).toEqual({ parentId: null, list: 'children', index: 2 })
    expect(moveTarget(tree, 'end', 'in')).toEqual({ parentId: 'sec', list: 'children', index: 1 })
  })

  it('go nowhere past an end, out of the top level, into nothing or into a text', () => {
    expect(moveTarget(tree, 'title', 'up')).toBeNull()
    expect(moveTarget(tree, 'end', 'down')).toBeNull()
    expect(moveTarget(tree, 'title', 'out')).toBeNull()
    expect(moveTarget(tree, 'title', 'in')).toBeNull()
    expect(moveTarget(tree, 'ghost', 'up')).toBeNull()
    const texts: NodeTree = { version: SCHEMA_VERSION, nodes: [element('p', 'p', [text('a', { nl: 'a' }), text('b', { nl: 'b' })])] }
    expect(moveTarget(texts, 'b', 'in')).toBeNull()
  })
})

describe('what the canvas is sent', () => {
  it('names a node and where it now stands, in the lists the tree\'s operations use', () => {
    expect(insertOperation(tree, 'txt')).toEqual({ op: 'insert', node: text('txt', { nl: 'Hallo' }), position: { parentId: 'c1', list: 'children', index: 0 } })
    expect(moveOperation(tree, 'end')).toEqual({ op: 'move', id: 'end', position: { parentId: null, list: 'children', index: 2 } })
    expect(() => moveOperation(tree, 'ghost')).toThrow()
  })

  it('updates a node with its own fields, never what it holds', () => {
    const changed = updateNode(tree, 'sec', { tag: 'article' })
    expect(updateOperation(changed, 'sec')).toEqual({ op: 'update', id: 'sec', patch: { tag: 'article' } })
    expect(updateOperation(tree, 'txt')).toEqual({ op: 'update', id: 'txt', patch: { value: { kind: 'literal', value: { nl: 'Hallo' } } } })
  })
})

describe('undo and redo', () => {
  const step = (id: string): NodeTree => ({ version: SCHEMA_VERSION, nodes: [element(id, 'hr')] })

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

  it('forgets every step when cleared: the page read again is not undone into its older states', () => {
    const history = new History()
    history.record(step('a'))
    history.undo(step('b'))
    history.clear()
    expect([history.canUndo, history.canRedo]).toEqual([false, false])
  })
})

describe('the clipboard', () => {
  it('carries copied nodes as JSON another tab can read back', () => {
    const nodes = [findNode(tree, 'title')!.node, findNode(tree, 'end')!.node]
    expect(nodesFromClipboard(clipboardText(nodes))).toEqual(nodes)
  })

  it('carries the animations that go with copied nodes, and only what is shaped like one', () => {
    const fade = { id: 'fade', trigger: { on: 'load' }, targets: ['title'], animation: { kind: 'keyframes', keyframes: [], timing: { duration: { kind: 'time', value: 300, unit: 'ms' } } } }
    const glow = { id: 'glow', trigger: { on: 'pointer', node: 'title' } }
    const text = clipboardText([findNode(tree, 'title')!.node], {}, [fade, glow] as never)
    expect(animationsFromClipboard(text)).toEqual([fade, glow])
    expect(animationsFromClipboard(clipboardText([findNode(tree, 'title')!.node]))).toEqual([])
    const odd = JSON.stringify({ kind: 'shade:nodes', v: 1, nodes: [{}], animations: [null, { id: 1 }, { id: 'a', trigger: { on: 'load' }, targets: [3], animation: {} }, { id: 'b', trigger: { on: 'load' }, targets: [], animation: { kind: 'timeline', steps: [{ targets: 'x' }] } }, glow] })
    expect(animationsFromClipboard(odd)).toEqual([glow])
    expect(animationsFromClipboard('Sky days')).toEqual([])
  })

  it('takes nothing else: other text, another kind, no nodes, too many', () => {
    expect(nodesFromClipboard('Sky days')).toBeNull()
    expect(nodesFromClipboard('{"kind":"other","v":1,"nodes":[{}]}')).toBeNull()
    expect(nodesFromClipboard('{"kind":"shade:nodes","v":1,"nodes":[]}')).toBeNull()
    expect(nodesFromClipboard(clipboardText(Array.from({ length: 101 }, (_, index) => element(`e${index}`, 'hr'))))).toBeNull()
    expect(nodesFromClipboard('{"kind":"shade:nodes",')).toBeNull()
  })

  it('pastes under new ids, so a copy never takes another node\'s id or its styles', () => {
    const copy = withNewIds(findNode(tree, 'sec')!.node) as TreeNode
    const ids = outline({ version: SCHEMA_VERSION, nodes: [copy] }).map(row => row.id)
    expect(ids).toHaveLength(5)
    expect(ids.filter(id => findNode(tree, id))).toEqual([])
    expect(() => insertNode(tree, copy, { parentId: null, index: 3 })).not.toThrow()
    expect(withNewIds('not a node')).toBe('not a node')
  })

  it('renews the ids inside the slots of a component instance and the fallback of a slot', () => {
    const slotted: NodeTree = {
      version: SCHEMA_VERSION,
      nodes: [
        { id: 'card', type: 'component', component: 'card', slots: { body: [element('inner', 'p', [{ id: 'inner-text', type: 'text', value: { kind: 'literal', value: { nl: 'Tekst' } } }])] } },
        { id: 'holder', type: 'slot', name: 'body', fallback: [element('spare', 'p')] }
      ] as TreeNode[]
    }
    for (const id of ['card', 'holder']) {
      const copy = withNewIds(findNode(slotted, id)!.node) as TreeNode
      const ids = outline({ version: SCHEMA_VERSION, nodes: [copy] }).map(row => row.id)
      expect(ids.length).toBeGreaterThan(1)
      expect(ids.filter(one => findNode(slotted, one))).toEqual([])
      // A slot stands only in a component's own tree, so only the instance is inserted into this one.
      if (id === 'card') expect(() => insertNode(slotted, copy, { parentId: null, index: 2 })).not.toThrow()
    }
  })
})

describe('the element picker and the settings', () => {
  it('offers elements a page saved with them takes, their text in the site\'s default language', () => {
    const expressions = createExpressionChecker({
      sources: () => ({ kind: 'object', fields: { id: { kind: 'text' }, title: { kind: 'text' } } }),
      visitor: { kind: 'object', fields: { signedIn: { kind: 'boolean' }, name: { kind: 'optional', type: { kind: 'text' } } } }
    })
    for (const kind of ELEMENT_KINDS) {
      const node = kind.create('nl', 'Woord', { source: { name: 'collection:posts', field: 'title' } })
      // A list item stands in a list; the others anywhere a page's top level may hold them.
      const holder = kind.kind === 'listItem' ? [element('list', 'ul', [node])] : ['text', 'bold', 'code', 'icon'].includes(kind.kind) ? [element('p', 'p', [node])] : [node]
      const checked = validateTree({ version: SCHEMA_VERSION, nodes: holder }, { languages: { default: 'nl' }, expressions, components: name => WIDGETS[name as WidgetName] })
      expect(checked.ok, `${kind.kind}: ${JSON.stringify(checked.ok ? null : checked.issues)}`).toBe(true)
    }
    // An Each needs a source to loop over.
    expect(() => ELEMENT_KINDS.find(kind => kind.kind === 'each')!.create('nl', 'Woord', {})).toThrow()
  })

  it('names every widget, its properties and its slots in both languages, as the tree has them', () => {
    for (const texts of [en, nl]) {
      const missing: string[] = []
      const label = (key: string) => {
        const found = key.split('.').reduce<unknown>((at, part) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[part] : undefined), texts)
        if (typeof found !== 'string') missing.push(key)
        return String(found)
      }
      const entries = widgetEntries(label)
      expect(missing).toEqual([])
      for (const [name, widget] of Object.entries(WIDGETS)) {
        expect(Object.keys(entries[name]!.props)).toEqual(Object.keys(widget.props))
        expect(Object.keys(entries[name]!.slots)).toEqual(Object.keys(widget.slots))
      }
    }
    // The icon's name is the same in every language.
    expect(widgetEntries(key => key)['shade:icon']!.props.name).toMatchObject({ type: 'text', translatable: false, required: true })
  })

  it('switches a tag within its family, and lists the attributes a tag takes', () => {
    expect(tagChoices('h2')).toContain('h1')
    expect(tagChoices('section')).toContain('div')
    expect(tagChoices('img')).toEqual(['img'])
    expect(attributesOf('a').map(([name]) => name)).toEqual(expect.arrayContaining(['href', 'target', 'id', 'aria-label', 'aria-current']))
    // A live region's role on the elements that take one, never on a link.
    expect(attributesOf('div').map(([name]) => name)).toContain('role')
    expect(attributesOf('a').map(([name]) => name)).not.toContain('role')
    expect(attributesOf('img').map(([name]) => name)).toEqual(expect.arrayContaining(['src', 'alt']))
    // A video's file, its poster and its captions come from the media library (or an address), each of its kind.
    const video = Object.fromEntries(attributesOf('video'))
    expect(video.src).toEqual({ kind: 'media', accept: ['video/*'] })
    expect(video.poster).toEqual({ kind: 'image' })
    expect(Object.fromEntries(attributesOf('track')).src).toEqual({ kind: 'media', accept: ['text/vtt'] })
  })
})

describe('the structure rows\' icons and words', () => {
  it('gives each kind of row an icon, one for all headings, and a plain one for the rest', () => {
    expect(rowIcon('h1')).toBe(rowIcon('h6'))
    expect(rowIcon('h2')).toBe('i-lucide-heading')
    expect(rowIcon('text')).toBe('i-lucide-type')
    expect(rowIcon('list')).toBe('i-lucide-corner-down-right')
    expect(rowIcon('a')).toBe('i-lucide-link')
    expect(rowIcon('details')).toBe('i-lucide-square')
  })

  it('names a text by its words, an element by its classes, a folded element by its text, and nothing else', () => {
    const text: TreeNode = { id: 't', type: 'text', value: { kind: 'literal', value: { nl: 'Welkom' } } }
    const heading: TreeNode = { id: 'h', type: 'element', tag: 'h1', children: [text] }
    const name = (id: string) => ({ 'big-title': 'Big title' })[id] ?? id
    expect(rowSummary(text, false, 'nl', name)).toBe('Welkom')
    // Unfolded, its text row says it already; folded, the row says it.
    expect(rowSummary(heading, false, 'nl', name)).toBe('')
    expect(rowSummary(heading, true, 'nl', name)).toBe('Welkom')
    expect(rowSummary({ ...heading, classes: ['big-title'] }, false, 'nl', name)).toBe('Big title')
  })
})

describe('the settings\' sections', () => {
  it('keeps the usual attributes in the main list and the rare ones in Accessibility and Advanced', () => {
    expect(settingSection('href')).toBe('main')
    expect(settingSection('alt')).toBe('main')
    expect(settingSection('aria-label')).toBe('accessibility')
    expect(settingSection('aria-current')).toBe('accessibility')
    expect(settingSection('id')).toBe('advanced')
    expect(settingSection('hreflang')).toBe('advanced')
    // Every attribute a link takes has a place, and its address stays first in sight.
    expect(attributesOf('a').map(([name]) => settingSection(name))).toContain('main')
  })

  it('offers Decorative (aria-hidden) on every element, under Accessibility, as a switch that sets it to true or takes it out', () => {
    for (const tag of ['div', 'p', 'span', 'section', 'h2', 'img']) expect(attributesOf(tag).map(([name]) => name), tag).toContain('aria-hidden')
    expect(settingSection('aria-hidden')).toBe('accessibility')
    const hidden = Object.fromEntries(attributesOf('span'))['aria-hidden']!
    expect(flagOf(hidden)).toBe('true')
    // Other lists of values stay choices; aria-current, which data may set, among them.
    for (const [name, spec] of attributesOf('a')) if (name !== 'aria-hidden') expect(flagOf(spec), name).toBeNull()
  })
})

describe('copying nodes with their own styles (WS1)', () => {
  const ink = { rules: [{ declarations: { color: { kind: 'color', hex: '#0b6e4f' } } }] } as never
  const sheet = (local: Record<string, Record<string, unknown>>) => ({ ...emptyStyleSheet(), local }) as never

  it('gives each copy the own styles of its original, by the ids the copy took', () => {
    const copied = new Map<string, string>()
    const copy = withNewIds({ id: 'a', type: 'element', tag: 'section', children: [{ id: 'b', type: 'element', tag: 'p', children: [] }] }, copied) as TreeNode
    expect([...copied.keys()].sort()).toEqual(['a', 'b'])
    const styled = withCopiedStyles(sheet({ page: { a: ink } }), 'page', { a: ink }, copied)!
    expect(Object.keys(styled.local!.page!).sort()).toEqual([copied.get('a')!, 'a'].sort())
    expect(copy.id).toBe(copied.get('a'))
    // Nothing styled: nothing changes.
    expect(withCopiedStyles(sheet({}), 'page', {}, copied)).toBeUndefined()
  })

  it('takes only the styles of the copied nodes, and carries them on the clipboard', () => {
    expect(ownStylesOf({ a: ink, b: ink, c: ink }, new Set(['a', 'c']))).toEqual({ a: ink, c: ink })
    const text = clipboardText([{ id: 'a', type: 'element', tag: 'hr' } as TreeNode], { a: ink })
    expect(stylesFromClipboard(text)).toEqual({ a: ink })
    expect(nodesFromClipboard(text)).toHaveLength(1)
    expect(stylesFromClipboard(clipboardText([{ id: 'a', type: 'element', tag: 'hr' } as TreeNode]))).toEqual({})
    expect(stylesFromClipboard('not json')).toEqual({})
  })
})
