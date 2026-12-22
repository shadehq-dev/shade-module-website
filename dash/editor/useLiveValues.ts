import type { Readable, Writable } from './context.ts'
import { propertyTypes, walkNodes, type NodeTree } from '@shadestack/tree'
import type { EditorData } from '../../shared/data.ts'
import type { LiveValues } from '../bindings.ts'
import type { ComponentMeta } from '../ComponentPanel.vue'

export interface LiveValuesOptions {
  draft: Writable<NodeTree>
  /** The page's entry as last read or saved. */
  entry: Writable<{ data: Record<string, unknown> } | null | undefined>
  editorData: Writable<EditorData | null | undefined>
  isComponent: Readable<boolean>
  /** A component's own settings, as they stand in the editor. */
  meta: Writable<ComponentMeta | null>
  /** The language the settings panel edits text in. */
  locale: Writable<string>
  /** A text of the site, in the admin's language (`useLabel`). */
  label: (text: string) => string
}

/** What the Data tab shows its formulas with: the first published items of each source, the template's item, the sample properties. */
export function useLiveValues(options: LiveValuesOptions) {
  const { draft, entry, editorData, isComponent, meta, locale, label } = options

  /** The first published items of each source an Each loops over, by the source and its settings as JSON. */
  const samples = new Map<string, Promise<Record<string, unknown>[]>>()
  /** The first item of each Each's source, by the Each's id. */
  const firstItems = shallowRef<Record<string, Record<string, unknown> | undefined>>({})

  function sampleOf(source: { source: string, parameters?: Record<string, unknown> | undefined }): Promise<Record<string, unknown>[]> {
    const key = JSON.stringify([source.source, source.parameters ?? {}])
    if (!samples.has(key)) {
      samples.set(key, $fetch<Record<string, unknown>[]>('/api/packages/website/data/items', { query: { source: source.source, parameters: JSON.stringify(source.parameters ?? {}) } }).catch(() => []))
    }
    return samples.get(key)!
  }

  watch(() => draft.value, async (tree) => {
    const loops: { id: string, source: { source: string, parameters?: Record<string, unknown> | undefined } }[] = []
    walkNodes(tree, (node) => {
      if (node.type === 'each' && node.source.kind === 'literal') loops.push({ id: node.id, source: node.source.value })
    })
    const found = await Promise.all(loops.map(async loop => [loop.id, (await sampleOf(loop.source))[0]] as const))
    if (tree === draft.value) firstItems.value = Object.fromEntries(found)
  }, { immediate: true })

  /** The collection this page is the item template of (decision website:0001), as its source: its `entry` is each item. */
  const templateSource = computed(() => {
    const collection = entry.value?.data.templateFor
    return typeof collection === 'string' && collection ? `collection:${collection}` : null
  })
  /** The template's newest published item, which the Data tab shows its formulas with. */
  const templateItem = shallowRef<Record<string, unknown> | undefined>()
  watch(templateSource, async (source) => {
    templateItem.value = source ? (await sampleOf({ source }))[0] : undefined
  }, { immediate: true })
  /** What bindings read here: on a template, `entry` is the item's type (as the save checks it). */
  const bindingData = computed<EditorData | null>(() => {
    const data = editorData.value
    const source = templateSource.value
    if (!data) return null
    // A component's own tree reads its properties (C5), as they stand in the editor.
    if (isComponent.value && meta.value) {
      const own = Object.fromEntries(Object.entries(meta.value.props).map(([prop, { label: _label, ...property }]) => [prop, property]))
      // A source property's items are its source's (C5b).
      const items = Object.fromEntries(Object.entries(own).flatMap(([prop, property]) => (property.source && data.types.sources[property.source] ? [[prop, data.types.sources[property.source]!]] : [])))
      return { ...data, types: { ...data.types, props: propertyTypes(own, items) } }
    }
    if (!source) return data
    return { ...data, types: { ...data.types, entry: data.types.sources[source] ?? { kind: 'object', fields: {} } } }
  })
  /** A component's properties as its formulas show them now: their defaults (a text in the language edited), else their names. */
  const sampleProps = computed<Record<string, unknown>>(() => Object.fromEntries(Object.entries(meta.value?.props ?? {}).map(([prop, property]) => {
    const value = meta.value!.defaults[prop]
    if (value === undefined) return [prop, property.type === 'text' ? property.label : null]
    return [prop, value && typeof value === 'object' && !Array.isArray(value) && property.type === 'text' ? (value as Record<string, unknown>)[locale.value] ?? '' : value]
  })))
  /** The label of the collection this page is the template of, for the Data tab. */
  const templateLabel = computed(() => {
    const source = templateSource.value
    const found = source ? editorData.value?.sources.find(candidate => candidate.name === source) : undefined
    return found ? label(found.label) : null
  })

  /** What `entry`, `site` and each loop's item hold now: the page as last saved (a template's newest item), the site, each source's first item. */
  const liveValues = computed<LiveValues>(() => {
    const { content: _content, ...fields } = entry.value?.data ?? {}
    return { entry: templateSource.value ? templateItem.value ?? {} : fields, site: editorData.value?.site ?? {}, page: editorData.value?.page ?? { languages: [] }, items: firstItems.value, ...(isComponent.value ? { props: sampleProps.value } : {}) }
  })

  return { bindingData, templateLabel, liveValues }
}
