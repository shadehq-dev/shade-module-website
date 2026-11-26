import { asNodeTree, summarizeChanges, type TreeChange, type TreeNode } from '@shadestack/tree'
import type { ChangeText, ValueChange, ValueChanges } from '@shadestack/plugin-sdk/server'

/*
 * What changed between two versions of a page's tree, for SHADE's version history, reviews and AI changes (the
 * `changes` of the json field check `website:tree`, SHADE decision 0008): node by node (`summarizeChanges`, editor plan
 * C8), as plain data SHADE shows as it is. Each text is said by the plugin's admin text (`website.…`) where there is one.
 */

/** A node's kind in words (`website.history.nodes.*`, as the editor's History panel says it). */
const NODES: Record<TreeNode['type'], string> = {
  text: 'Text',
  if: 'Show if',
  each: 'Repeat',
  island: 'Interactive part',
  embed: 'Embedded HTML',
  slot: 'Slot',
  component: 'Component',
  element: 'Element'
}

/** A node's own fields in words (`website.changes.fields.*`); attributes, properties and values go by their own names. */
const FIELDS: Record<string, string> = {
  tag: 'element type',
  classes: 'style',
  events: 'actions',
  condition: 'condition',
  source: 'what it repeats',
  item: 'item name',
  index: 'position name',
  key: 'key',
  variant: 'variant',
  component: 'component',
  render: 'where it runs',
  locks: 'locks',
  html: 'HTML',
  name: 'name',
  state: 'values'
}

/** The node a change is about: an element's tag, a component's name, or what it is. */
function labelOf(change: TreeChange): ChangeText {
  const node = change.node
  if (node.type === 'element') return { message: `<${node.tag ?? ''}>` }
  if (node.type === 'component') return { message: node.component ?? '' }
  return { message: NODES[node.type], key: `website.history.nodes.${node.type}` }
}

/** A changed field (`diffTrees`' dotted names): `value.nl` is the text in nl, `attributes.href` the href, `props.title` the title. */
function fieldOf(field: string): ChangeText {
  const [base, key] = field.split('.') as [string, string | undefined]
  if (base === 'value') return key ? { message: `text (${key})`, key: 'website.changes.fields.valueIn', params: { language: key } } : { message: 'text', key: 'website.changes.fields.value' }
  if ((base === 'attributes' || base === 'props' || base === 'state') && key) return { message: key }
  const words = FIELDS[base]
  return words ? { message: words, key: `website.changes.fields.${base}` } : { message: base }
}

function valueChange(change: TreeChange): ValueChange {
  return {
    kind: change.kind,
    label: labelOf(change),
    ...(change.node.text ? { excerpt: change.node.text } : {}),
    ...(change.kind === 'changed' ? { details: (change.fields ?? []).map(fieldOf) } : {})
  }
}

/**
 * The changes from `before` to `after` (stored trees, or the empty tree), each node's words in `locale` where it has
 * them, with the note that a site's styles and animations aren't in versions.
 */
export function treeChanges(before: unknown, after: unknown, { locale }: { locale?: string }): ValueChanges {
  const { changes, more } = summarizeChanges(asNodeTree(before), asNodeTree(after), locale)
  return {
    changes: changes.map(valueChange),
    more,
    note: { message: 'Styles and animations are kept with the site, not in versions: publishing puts their latest state live.', key: 'website.changes.note' }
  }
}
