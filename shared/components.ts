import * as z from 'zod'
import { ClassId, Name, SourceName, type NodeTree, type PROPERTY_TYPES } from '@shadestack/tree'

/*
 * A component of the website's library as the editor and the server speak of it (editor plan C5): its tree, its typed
 * properties, slots and variants with their names in the editor, and where it is used.
 */

/**
 * A component's name, as instances use it: lowercase words with dashes (`price-card`), never `shade:`'s; at most 54
 * characters, as its local styles' tree id, `component-<name>`, has at most 64.
 */
export const ComponentKey = z.string().min(1).max(54).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'A name such as card or price-card')
/** A variant's name: as a component's own (`raised`). */
const VariantKey = ComponentKey
const Label = z.string().trim().min(1).max(80)

/** The property types an editor may give a component: all but `data`, which only code's node types take. */
export const COMPONENT_PROPERTY_TYPES = ['text', 'richtext', 'number', 'toggle', 'choice', 'link', 'image', 'source', 'class'] as const satisfies readonly Exclude<(typeof PROPERTY_TYPES)[number], 'data'>[]

const PropertyInput = z.strictObject({
  type: z.enum(COMPONENT_PROPERTY_TYPES),
  label: Label,
  choices: z.array(z.string().min(1).max(80)).min(1).max(50).optional(),
  translatable: z.boolean().optional(),
  required: z.boolean().optional(),
  /** For a data source property: the one source it takes, whose items its tree reads (`post.title`). */
  source: SourceName.optional()
})

/** A component as the editor saves it: its tree, its properties, slots and variants with their names in the editor. */
export const ComponentInput = z.strictObject({
  label: Label,
  tree: z.unknown(),
  props: z.record(Name, PropertyInput).refine(props => Object.keys(props).length <= 32, 'A component has at most 32 properties').default({}),
  slots: z.record(Name, z.strictObject({ label: Label, allow: z.array(ComponentKey).max(50).optional() })).refine(slots => Object.keys(slots).length <= 8, 'A component has at most 8 slots').default({}),
  variants: z.record(VariantKey, z.strictObject({ label: Label, classes: z.array(ClassId).max(16).optional() })).refine(variants => Object.keys(variants).length <= 16, 'A component has at most 16 variants').default({}),
  defaultVariant: VariantKey.optional(),
  defaults: z.record(Name, z.json()).default({})
})
export type ComponentInput = z.infer<typeof ComponentInput>

/** A component as the editor reads it. */
export interface LibraryEntry extends Omit<ComponentInput, 'tree'> {
  name: string
  tree: NodeTree
  updatedAt: string
}

/** Where a component is used: a page or a header or footer (its draft, live or waiting version) or another component, and what of it it sets. */
export interface ComponentUse {
  kind: 'page' | 'part' | 'component'
  id: string
  label: string
  props: string[]
  slots: string[]
  variants: string[]
}


/**
 * What the editor and the tools send to make a component of nodes of a page (WS1): the tree they are in and their ids,
 * and the tree's animations as the sender has them, when the ones of the moved nodes should go along.
 */
export const MakeComponentInput = z.strictObject({
  label: Label,
  tree: z.unknown(),
  interactions: z.array(z.unknown()).optional(),
  nodeIds: z.array(z.string().regex(/^[A-Za-z][\w-]{0,63}$/)).min(1).max(100)
})
