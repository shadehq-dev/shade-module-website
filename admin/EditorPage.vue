<script setup lang="ts">
import { childrenIn, createNodeId, duplicateNode, editProblems, findNode, idsIn, insertNode, listNames, mayChangeField, moveNode, propertyTypes, removeNode, updateNode, walkNodes, type ComponentInterface, type EditorRole, type ListName, type NodePatch, type NodeTree, type TreeNode, type TreeRules } from '@shadestack/tree'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, type BridgePayload, type CanvasOperation, type EditorToCanvasMessage, type PreviewLink } from '@shadestack/plugin-sdk/shared'
import { validateTreeInteractions, type Interaction } from '@shadestack/interactions'
import { compileStyles, emptyStyleSheet, validateStyles, type StyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../shared/collections'
import { ComponentKey, type LibraryEntry } from '../shared/components'
import type { EditorData } from '../shared/data'
import type { LiveValues } from './bindings'
import { clipboardText, componentKind, componentSelection, embedKind, freeSlotName, History, insertOperation, listOfRow, listsOf, moveOperation, moveTarget, nodesFromClipboard, outline, rangeOf, slotKind, textOf, topSelected, updateOperation, withNewIds, type ElementKind, type KindContext, type MoveDirection, type NodePosition } from './editor'
import ComponentPanel, { type ComponentMeta } from './ComponentPanel.vue'
import DataPanel from './DataPanel.vue'
import EmbedSettings from './EmbedSettings.vue'
import InstanceSettings from './InstanceSettings.vue'
import LockSettings from './LockSettings.vue'
import MotionPanel from './MotionPanel.vue'
import DraftAccessibility from './DraftAccessibility.vue'
import HistoryPanel from './HistoryPanel.vue'
import { previewOf } from './motion'
import ElementPicker from './ElementPicker.vue'
import ElementSettings from './ElementSettings.vue'
import StructurePanel, { type DropZone } from './StructurePanel.vue'
import StylePanel from './StylePanel.vue'
import { viewportsOf } from './styles'

/**
 * The website editor (editor plan C1 to C3, decision 0021), in the whole window (a full-screen page, with its own header
 * and a way back to the pages): a page's draft on the site's own edit route, in an iframe,
 * at the width of each of the site's breakpoints and in each colour mode, beside the structure panel of its elements
 * and the settings of the selected one. A page is built from HTML elements and text (C3): they are added (the element
 * picker: inside the selected element when it may hold it, else after it), moved (dragged in the panel, or with Alt
 * and the arrow keys), copied, cut, pasted (as JSON on the clipboard, so between pages too), duplicated and removed, one
 * or several at a time, and changed in the settings panel (an element's tag and attributes, a text's words, in the
 * language chosen), and styled in the style panel (the element's own styles or its classes, at the screen previewed,
 * decision 0015), and bound to data in the Data tab (editor plan C4: a text, an attribute, an If's condition, an Each's
 * source; If and Each come from the picker too), with undo and redo over all of it; each change to the tree goes to the
 * canvas as a patch, and the styles
 * as the CSS they compile to. Save makes a new draft version (refused, and said so, when someone saved the page
 * meanwhile), then saves the site's styles, which go live when a page is next published. For those who may change
 * pages; others see the page, its structure and its styles. The canvas link needs the Preview address.
 *
 * The same editor builds a library component (editor plan C5, `/plugins/website/components/<name>/edit`, admins): its
 * own tree on the canvas, alone on a page that hosts it, with the Component tab (shown while nothing is selected) for its
 * properties, slots and variants, its formulas reading `props`, its local styles under `component-<name>`; Save keeps
 * the component. On a page, components come from the picker, their properties are filled in Settings (or from data),
 * their slots are rows of the structure panel; an admin makes a component of the selected elements ("Make a
 * component"), which takes their place and their own styles.
 *
 * On a page, what may be changed follows the editor's role (editor plan C6, decision 0022): a designer
 * (`website.pages.design`) changes anything and sets the selected node's locks (Settings); a builder
 * (`website.pages.build`) adds, moves and removes components; anyone else who may change the page changes texts, media
 * and properties. A change beyond the role, or past a lock of the saved page, is refused as it is made, with what the
 * save would say (`editProblems`); fields that can't change are read-only.
 *
 * An element is animated in the Motion tab (editor plan C7, designers with `website.styles.update`): the tree's
 * interactions are part of the undo history, checked as typed (`validateTreeInteractions` against the draft and the
 * styles), previewed on the canvas (`play`), and saved first, against the draft tree, so the page's islands may play
 * one the same save adds.
 *
 * A page is published from here too (editor plan C8): Publish saves first and publishes the draft, or, for whoever may
 * not publish, Submit for review sends it to a reviewer. A refused publish opens Accessibility with what it said;
 * there the check runs on the draft and an issue selects its element. History lists the page's versions with what
 * changed since each, outlines it on the canvas, shows a version there instead of the draft (read-only meanwhile)
 * and restores one.
 */
const { t, te } = useI18n()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()
const label = useLabel()
const id = computed(() => String(route.params.id ?? ''))
/** The component being edited (C5), or null for a page. */
const componentName = computed(() => (route.params.name ? String(route.params.name) : null))
const isComponent = computed(() => componentName.value !== null)
/** A header or footer (the site's header and footer as trees), opened at its own route: an entry like a page. */
const isPart = computed(() => !isComponent.value && route.path.startsWith('/plugins/website/parts/'))
/** The collection of the entry being edited: pages, or headers and footers. */
const collection = computed(() => (isPart.value ? PARTS : PAGES))
/** The tree id its local styles are kept under (decision 0015): the page's id, `component-<name>` or `part-<id>`. */
const treeId = computed(() => (isComponent.value ? `component-${componentName.value}` : isPart.value ? `part-${id.value}` : id.value))
/** A version History shows on the canvas instead of the draft (C8): nothing changes meanwhile. */
const showing = shallowRef<{ id: string, tree: NodeTree } | null>(null)
const editable = computed(() => !showing.value && (isComponent.value ? can('website.components.manage') : can(`collections.${collection.value}.update`)))
/** The editor's role on this page (C6); a component's own tree is a designer's. */
const role = computed<EditorRole>(() => (isComponent.value || can('website.pages.design') ? 'design' : can('website.pages.build') ? 'build' : 'content'))
const { languages, codes, load: loadLanguages, nameOf } = useLanguages()
await loadLanguages().catch(() => null)
/** The site's default language: new text is written in it, as every text needs it. */
const defaultLocale = computed(() => languages.value?.default ?? 'nl')
/** The language the settings panel edits text in. */
const locale = ref(defaultLocale.value)
const localeItems = computed(() => codes.value.map(code => ({ label: nameOf(code), value: code })))

interface PageEntry { id: string, data: Record<string, unknown> & { title?: string, content?: NodeTree }, meta: { latestVersionId: string | null } }

const { data: entry, error: pageError, refresh: refreshEntry } = await useFetch<PageEntry>(() => `/api/collections/${collection.value}/${id.value}`, { immediate: !isComponent.value })
const { data: component, error: componentError } = await useFetch<LibraryEntry>(() => `/api/plugins/website/components/${componentName.value}`, { immediate: isComponent.value })
const entryError = computed(() => pageError.value ?? componentError.value)
/** The component library: what the picker offers, what instances are, their slots and their properties. */
const { data: library, refresh: refreshLibrary } = await useFetch<LibraryEntry[]>('/api/plugins/website/components', { default: () => [] })
const libraryByName = computed<Record<string, LibraryEntry>>(() => Object.fromEntries(library.value.map(item => [item.name, item])))
/** A component's slots, by its name, for the structure panel. */
const slotsOf = (name: string) => Object.keys(libraryByName.value[name]?.slots ?? {})
/**
 * The tree's rules for the editor's operations: a component's own tree may hold slots; instances are checked against
 * the library (their properties, slots and variants).
 */
const rules = computed<TreeRules>(() => ({
  kind: isComponent.value ? 'component' : 'page',
  components: (name) => {
    const found = libraryByName.value[name]
    if (!found || name === componentName.value) return undefined
    return {
      props: Object.fromEntries(Object.entries(found.props).map(([prop, { label: _label, ...property }]) => [prop, property])),
      slots: Object.fromEntries(Object.entries(found.slots).map(([slot, { label: _label, ...rest }]) => [slot, rest])),
      variants: Object.keys(found.variants)
    } as ComponentInterface
  }
}))
const { data: styles, error: stylesError } = await useFetch<StyleSheet>('/api/plugins/website/styles', { default: () => emptyStyleSheet() })
/** Styles may be changed only once they were read: saving an empty stand-in would replace the site's. */
const stylesEditable = computed(() => editable.value && !stylesError.value && (role.value === 'design' || !current.value?.locks?.styles))

/** What the header and the tab call it: the page's title, or the component's name. */
const subjectTitle = computed(() => (isComponent.value ? component.value?.label ?? componentName.value ?? '' : entry.value?.data.title || t('website.editor.untitled')))
useSeoMeta({ title: () => t('website.editor.title', { page: subjectTitle.value }) })

/** What bindings may read (the types the save checks them with), the data sources and the site's values (editor plan C4). */
const { data: editorData } = await useFetch<EditorData>('/api/plugins/website/data')

const EMPTY: NodeTree = { version: 2, nodes: [] }
/** The tree as last saved (or read), and the editor's draft of it. */
const saved = shallowRef<NodeTree>((isComponent.value ? component.value?.tree : entry.value?.data.content) ?? EMPTY)
const draft = shallowRef<NodeTree>(saved.value)
/** The site's styles as last saved (or read), and the editor's draft of them. */
const savedSheet = shallowRef<StyleSheet>(styles.value)
const sheet = shallowRef<StyleSheet>(savedSheet.value)
const treeDirty = computed(() => draft.value !== saved.value)
const stylesDirty = computed(() => sheet.value !== savedSheet.value)
/** The tree's interactions as last saved (or read), and the editor's draft of them (C7). */
// A header or footer has no animations yet (they are a page's or a component's, C7).
const { data: storedInteractions } = await useFetch<Interaction[]>(() => `/api/plugins/website/interactions/${treeId.value}`, { default: () => [], immediate: !isPart.value })
const savedInteractions = shallowRef<readonly Interaction[]>(storedInteractions.value)
const interactions = shallowRef<readonly Interaction[]>(savedInteractions.value)
const interactionsDirty = computed(() => interactions.value !== savedInteractions.value)
/** What saving them would say, by the interaction's index: checked against the draft tree and styles as they change. */
const interactionIssues = computed(() => {
  const result = validateTreeInteractions(treeId.value, interactions.value, { trees: id => (id === treeId.value ? draft.value : undefined), styles: sheet.value })
  if (result.ok) return []
  return result.issues.map(issue => ({ index: Number(/^trees\.[^.]+\.(\d+)/.exec(issue.path)?.[1] ?? -1), message: issue.message }))
})
/** The animations an island's "Play an animation" may name: those that start when an action plays them (C7). */
const playable = computed(() => interactions.value.filter(item => item.trigger.on === 'action').map(item => ({ id: item.id, label: item.label ?? item.id })))
/** The interaction whose targets a click in the structure panel adds or takes off, or null (C7). */
const picking = ref<string | null>(null)
/** The site's classes, for a component's class properties (C5b). */
const classItems = computed(() => sheet.value.classes.map(item => ({ label: item.name, value: item.id })))
/** A component's own settings as last saved, and the editor's draft of them (not in the undo history). */
const metaOf = (from: LibraryEntry | null | undefined): ComponentMeta | null => (from
  ? {
      label: from.label,
      props: from.props,
      slotLabels: Object.fromEntries(Object.entries(from.slots).map(([slot, { label: slotLabel }]) => [slot, slotLabel])),
      variants: from.variants,
      ...(from.defaultVariant ? { defaultVariant: from.defaultVariant } : {}),
      defaults: from.defaults
    }
  : null)
const savedMeta = shallowRef<ComponentMeta | null>(metaOf(component.value))
const meta = shallowRef<ComponentMeta | null>(savedMeta.value)
const metaDirty = computed(() => meta.value !== savedMeta.value)
/** The slots a component's tree places, in order. */
const placedSlots = computed(() => {
  const names: string[] = []
  walkNodes(draft.value, (node) => {
    if (node.type === 'slot' && !names.includes(node.name)) names.push(node.name)
  })
  return names
})
const dirty = computed(() => treeDirty.value || stylesDirty.value || metaDirty.value || interactionsDirty.value)
useUnsavedGuard(dirty)

// ─── the viewport: the site's breakpoints, and its colour modes ─────────────────────────────────

/** The screens the canvas previews (`viewportsOf`): each edits the styles of the breakpoint that applies there. */
const viewports = computed(() => viewportsOf(sheet.value).map(item => ({
  ...item,
  label: item.breakpoint ? `${item.label ?? item.breakpoint} · ${item.width}px` : item.width ? t('website.editor.smallest', { width: item.width }) : t('website.editor.fullWidth')
})))
const viewport = ref(viewports.value[0]!.id)
const frameWidth = computed(() => viewports.value.find(item => item.id === viewport.value)?.width ?? null)
/** The breakpoint whose rules the style panel changes: the one of the screen previewed. */
const editingBreakpoint = computed(() => viewports.value.find(item => item.id === viewport.value)?.breakpoint ?? null)

/** A mode switch only when the site's variables have a dark mode: the visitor's own, light or dark. */
const hasDark = computed(() => sheet.value.variables.some(collection => collection.modes.includes('dark')))
const modeItems = computed(() => [
  { label: t('website.editor.modes.visitor'), value: 'visitor' },
  { label: t('website.editor.modes.light'), value: 'light' },
  { label: t('website.editor.modes.dark'), value: 'dark' }
])
const mode = ref<'visitor' | 'light' | 'dark'>('visitor')

// ─── the canvas ──────────────────────────────────────────────────────────────────────────────────

const frame = useTemplateRef<HTMLIFrameElement>('frame')
const link = ref<PreviewLink | null>(null)
const linkError = ref<string | null>(null)
const renderError = ref<string | null>(null)
const siteOrigin = computed(() => (link.value ? new URL(link.value.url).origin : ''))
/** The draft's revision: each change makes a new one, and the canvas says which one it shows. */
const revision = ref(0)

async function fetchLink(): Promise<PreviewLink | null> {
  try {
    linkError.value = null
    const path = isComponent.value ? `/api/plugins/website/components/${componentName.value}/canvas` : isPart.value ? `/api/plugins/website/parts/${id.value}/canvas` : `/api/plugins/website/pages/${id.value}/canvas`
    return await $fetch<PreviewLink>(path, { method: 'POST' })
  } catch (error) {
    linkError.value = apiErrorMessage(error)
    return null
  }
}

/** Posts to the canvas with its own origin as the target (never '*'), as plain data. */
function send(message: BridgePayload<EditorToCanvasMessage>) {
  if (!siteOrigin.value) return
  frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({ ...message, source: 'shade', v: CANVAS_PROTOCOL_VERSION })), siteOrigin.value)
}

/** Tells the canvas about a change: its operations as a patch, or (`null`: an undo, a redo, a save) the whole tree. */
function sendChange(operations: CanvasOperation[] | null) {
  const base = revision.value
  revision.value++
  if (operations?.length) send({ type: 'patch', base, revision: revision.value, operations })
  else send({ type: 'tree', tree: showing.value?.tree ?? draft.value, revision: revision.value })
}

const { cache: mediaCache, load: loadMedia } = useMedia()
/** The media library images the styles use (background images), by id. */
function imagesIn(styles: StyleSheet): string[] {
  const ids = new Set<string>()
  JSON.stringify(styles, (key, value: unknown) => {
    if (key === 'mediaId' && typeof value === 'string') ids.add(value)
    return value
  })
  return [...ids]
}

/**
 * Sends the canvas the styles as they compile now (unsaved changes too), in place of the CSS the last publish
 * compiled. Background images are looked up in the media library first; one that is gone is left out.
 */
async function sendStyles() {
  const styles = sheet.value
  await Promise.all(imagesIn(styles).filter(mediaId => !mediaCache.value[mediaId]).map(loadMedia))
  if (styles !== sheet.value) return
  const result = compileStyles(styles, { resolveMedia: mediaId => mediaCache.value[mediaId]?.url ?? null })
  if (result.ok) send({ type: 'styles', css: result.css })
}
watch(sheet, () => void sendStyles())

// The token lasts 10 minutes: a new one before it ends, sent to the canvas for its next renders.
let renew: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  link.value = await fetchLink()
  renew = setInterval(async () => {
    const next = await fetchLink()
    if (next) send({ type: 'token', token: next.token })
  }, 8 * 60_000)
})
onBeforeUnmount(() => clearInterval(renew))

// ─── live values, for the Data tab ───────────────────────────────────────────────────────────────

/** The first published items of each source an Each loops over, by the source and its settings as JSON. */
const samples = new Map<string, Promise<Record<string, unknown>[]>>()
/** The first item of each Each's source, by the Each's id. */
const firstItems = shallowRef<Record<string, Record<string, unknown> | undefined>>({})

function sampleOf(source: { source: string, parameters?: Record<string, unknown> | undefined }): Promise<Record<string, unknown>[]> {
  const key = JSON.stringify([source.source, source.parameters ?? {}])
  if (!samples.has(key)) {
    samples.set(key, $fetch<Record<string, unknown>[]>('/api/plugins/website/data/items', { query: { source: source.source, parameters: JSON.stringify(source.parameters ?? {}) } }).catch(() => []))
  }
  return samples.get(key)!
}

watch(draft, async (tree) => {
  const loops: { id: string, source: { source: string, parameters?: Record<string, unknown> | undefined } }[] = []
  walkNodes(tree, (node) => {
    if (node.type === 'each' && node.source.kind === 'literal') loops.push({ id: node.id, source: node.source.value })
  })
  const found = await Promise.all(loops.map(async loop => [loop.id, (await sampleOf(loop.source))[0]] as const))
  if (tree === draft.value) firstItems.value = Object.fromEntries(found)
}, { immediate: true })

/** The collection this page is the item template of (decision 0013), as its source: its `entry` is each item. */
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

// ─── the structure and the selection ─────────────────────────────────────────────────────────────

const collapsed = ref<Set<string>>(new Set())
const rows = computed(() => outline(draft.value, collapsed.value, slotsOf))
const selected = ref<Set<string>>(new Set())
/** Where a Shift click's range starts. */
let anchor: string | null = null

/** An element's name in the panel: what it is (`website.editor.tags.<tag>`), else its tag. */
const tagLabel = (tag: string) => (te(`website.editor.tags.${tag}`) ? t(`website.editor.tags.${tag}`) : `<${tag}>`)

/** A row's name: an element's tag, a text, an If, an Each or an island, or a list of an If or Each (`website.editor.lists.<type>.<list>`). */
function rowLabel(row: { id: string, type: string, list: ListName }): string {
  if (row.type === 'text' || row.type === 'if' || row.type === 'each' || row.type === 'embed') return t(`website.editor.elements.${row.type}`)
  if (row.type === 'island') {
    const island = findNode(draft.value, row.id)?.node
    return t(`website.editor.elements.${island?.type === 'island' && island.render === 'server' ? 'serverIsland' : 'clientIsland'}`)
  }
  if (row.type === 'component') {
    const instance = findNode(draft.value, row.id)?.node
    return instance?.type === 'component' ? libraryByName.value[instance.component]?.label ?? instance.component : row.type
  }
  if (row.type === 'slot') {
    const slot = findNode(draft.value, row.id)?.node
    return t('website.editor.slot', { name: slot?.type === 'slot' ? meta.value?.slotLabels[slot.name] ?? slot.name : '' })
  }
  if (row.type === 'list') {
    const owner = findNode(draft.value, listOfRow(row.id)!.nodeId)?.node
    // An instance's slot: its name in the library.
    if (owner?.type === 'component') return libraryByName.value[owner.component]?.slots[row.list.slice(5)]?.label ?? row.list.slice(5)
    return t(`website.editor.lists.${owner?.type ?? 'if'}.${row.list}`)
  }
  return tagLabel(row.type)
}

const labels = computed(() => Object.fromEntries(rows.value.map((row) => {
  const node = row.type === 'list' ? null : findNode(draft.value, row.id)?.node
  const summary = node && node.type !== 'if' && node.type !== 'each' && node.type !== 'island' ? textOf(node, locale.value) : ''
  return [row.id, { label: rowLabel(row), ...(summary ? { summary } : {}), ...(node?.locks ? { locked: true } : {}) }]
})))

/** The selected node and the elements it stands in, outermost first. */
const path = computed(() => {
  const last = [...selected.value].at(-1)
  const found = last ? findNode(draft.value, last) : null
  if (!found) return []
  return [...found.ancestors.map(step => step.node), found.node].map(node => ({ id: node.id, label: labels.value[node.id]?.label ?? node.id }))
})

/** The one selected node, whose settings the panel shows. */
const current = computed<TreeNode | null>(() => (selected.value.size === 1 ? findNode(draft.value, [...selected.value][0]!)?.node ?? null : null))
/** A list of an If or an Each, when its row is the one selected: what is added goes there. */
const currentList = computed(() => (selected.value.size === 1 ? listOfRow([...selected.value][0]!) : null))
/** The side panel's tab: a node's settings, an element's style, or what it reads (an If and an Each have only that). */
const panel = ref<'settings' | 'style' | 'data' | 'motion'>('settings')
const panelTabs = computed(() => [
  { label: t('website.editor.settings.tab'), value: 'settings' },
  ...(current.value?.type === 'element' ? [{ label: t('website.styles.tab'), value: 'style' }] : []),
  { label: t('website.data.tab'), value: 'data' },
  // Animations are a page's (C7); a header or footer has none yet.
  ...(current.value?.type === 'element' && !isPart.value ? [{ label: t('website.motion.tab'), value: 'motion' }] : [])
])
/** Animations are a designer's, saved with the styles' permission (decision 0022). */
const motionEditable = computed(() => editable.value && role.value === 'design' && can('website.styles.update') && !stylesError.value)
const logicNode = computed(() => current.value?.type === 'if' || current.value?.type === 'each' || current.value?.type === 'island')
/** The attribute (or `value`, a text's) the Data tab starts at, after the settings' bind button. */
const dataFocus = ref<string | null>(null)

function bind(name: string) {
  dataFocus.value = name
  panel.value = 'data'
}
watch(() => current.value?.id, () => {
  dataFocus.value = null
  if ((panel.value === 'style' || panel.value === 'motion') && current.value?.type !== 'element') panel.value = 'settings'
})

/** Selects `ids` here and on the canvas (the last one outlined there). */
function select(ids: string[]) {
  selected.value = new Set(ids)
  const last = ids.at(-1) ?? null
  if (ids.length === 1) anchor = last
  // A list's row outlines its If or Each on the canvas.
  const shown = last ? listOfRow(last)?.nodeId ?? last : null
  send({ type: 'select', id: shown, ...(shown && labels.value[shown] ? { label: labels.value[shown]!.label } : {}) })
  if (shown) send({ type: 'scroll-to', id: shown })
}

function onSelect(rowId: string, how: 'only' | 'toggle' | 'range') {
  // Picking an animation's targets (C7): an element's row adds it, or takes it off; the selection stays.
  if (picking.value) {
    const node = findNode(draft.value, rowId)?.node
    if (node?.type !== 'element') return
    const id = picking.value
    changeInteractions(interactions.value.map(item => item.id !== id
      ? item
      : { ...item, targets: item.targets.includes(rowId) ? item.targets.length > 1 ? item.targets.filter(target => target !== rowId) : item.targets : [...item.targets, rowId] }))
    return
  }
  if (how === 'range' && anchor) return select(rangeOf(rows.value, anchor, rowId))
  if (how === 'toggle') {
    const next = new Set(selected.value)
    if (next.has(rowId)) next.delete(rowId)
    else next.add(rowId)
    selected.value = next
    const last = [...next].at(-1) ?? null
    send({ type: 'select', id: last, ...(last && labels.value[last] ? { label: labels.value[last]!.label } : {}) })
    return
  }
  select([rowId])
}

function fold(rowId: string) {
  const next = new Set(collapsed.value)
  if (next.has(rowId)) next.delete(rowId)
  else next.add(rowId)
  collapsed.value = next
}

// ─── changes, undo and redo ──────────────────────────────────────────────────────────────────────

/** What one step of the history holds: the tree and the styles, so undo takes back either. */
interface EditorState { tree: NodeTree, sheet: StyleSheet, interactions: readonly Interaction[] }
const history = new History<EditorState>()
/** Bumped on every change, so the undo and redo buttons follow the history. */
const steps = ref(0)
const canUndo = computed(() => steps.value >= 0 && history.canUndo)
const canRedo = computed(() => steps.value >= 0 && history.canRedo)

interface Change {
  tree: NodeTree
  /** What the canvas is sent; null sends it the whole tree. */
  operations: CanvasOperation[] | null
  /** What is selected after it. */
  select?: string[]
  /** The styles after it, when it changes them. */
  sheet?: StyleSheet
  /** The tree's interactions after it, when it changes them (C7). */
  interactions?: readonly Interaction[]
}

/**
 * Makes a change: kept for undo, sent to the canvas. What the page's rules or the styles' checks (`validateStyles`)
 * refuse is said, and changes nothing.
 */
function change(run: (tree: NodeTree) => Change): boolean {
  if (!editable.value) return false
  const before = draft.value
  let result: Change
  let styles = sheet.value
  try {
    result = run(before)
    // Beyond the role, or past a lock of the saved page: refused as the save would refuse it (C6).
    const problem = result.tree !== before && role.value !== 'design' ? editProblems(saved.value, result.tree, role.value)[0] : undefined
    if (problem) throw new Error(t(`website.locks.problems.${problem.code}`, { field: problem.field ?? '' }))
    if (result.sheet && result.sheet !== styles) {
      const checked = validateStyles(result.sheet)
      if (!checked.ok) throw new Error(checked.issues[0]!.message)
      styles = checked.styles
    }
  } catch (error) {
    toast.add({ title: t('website.editor.cannotDoThat'), description: error instanceof Error ? error.message : String(error), color: 'warning' })
    return false
  }
  const moved = result.interactions ?? interactions.value
  if (result.tree === before && styles === sheet.value && moved === interactions.value) return false
  history.record({ tree: before, sheet: sheet.value, interactions: interactions.value })
  steps.value++
  if (result.tree !== before) {
    draft.value = result.tree
    sendChange(result.operations)
  }
  sheet.value = styles
  interactions.value = moved
  if (result.select) select(result.select)
  return true
}

/** Puts back a state of the history: the tree (sent whole to the canvas when it differs) and the styles. */
function restore(state: EditorState) {
  steps.value++
  if (state.tree !== draft.value) {
    draft.value = state.tree
    selected.value = new Set([...selected.value].filter(selectedId => findNode(state.tree, selectedId)))
    sendChange(null)
  }
  sheet.value = state.sheet
  interactions.value = state.interactions
}

function undo() {
  const previous = history.undo({ tree: draft.value, sheet: sheet.value, interactions: interactions.value })
  if (previous) restore(previous)
}

function redo() {
  const next = history.redo({ tree: draft.value, sheet: sheet.value, interactions: interactions.value })
  if (next) restore(next)
}

/** A change from the Motion tab to the tree's interactions alone (C7). */
function changeInteractions(next: readonly Interaction[]) {
  if (!motionEditable.value) return
  change(tree => ({ tree, operations: null, interactions: next }))
}

/** Plays one animation on the canvas, from its start, whatever its trigger (C7). */
function previewInteraction(interaction: Interaction) {
  const played = previewOf(interaction, treeId.value, sheet.value)
  if (!played) {
    toast.add({ title: t('website.motion.cannotPreview'), color: 'warning' })
    return
  }
  send({ type: 'play', interactions: played })
}

/**
 * Where `nodes` go: at the end of the selected list of an If or an Each; inside the last selected element (or If, or
 * Each: its first list), at its end, when it may hold them (a section takes a heading); else right after it (a heading
 * after a heading); with nothing selected, at the end of the page. Null when the nesting rules allow neither.
 */
function placeFor(tree: NodeTree, nodes: readonly unknown[]): NodePosition | null {
  const list = currentList.value
  const owner = list ? findNode(tree, list.nodeId)?.node : null
  const last = topSelected(tree, selected.value).at(-1)
  const found = last ? findNode(tree, last) : null
  const fits = (position: NodePosition) => {
    try {
      nodes.reduce<NodeTree>((next, node, offset) => insertNode(next, withNewIds(node) as TreeNode, { ...position, index: position.index + offset }, rules.value), tree)
      return true
    } catch {
      return false
    }
  }
  const into = (node: TreeNode, list: ListName): NodePosition => ({ parentId: node.id, list, index: childrenIn(node, list).length })
  const first = found ? firstList(found.node) : undefined
  const candidates: NodePosition[] = owner && list
    ? [into(owner, list.list)]
    : !found
        ? [{ parentId: null, index: tree.nodes.length }]
        : [...(first ? [into(found.node, first)] : []), { parentId: found.parentId, list: found.list, index: found.index + 1 }]
  return candidates.find(fits) ?? null
}

/** The list something goes into when it goes inside `node`: an element's children, an If's `then`, an instance's first slot. */
function firstList(node: TreeNode): ListName | undefined {
  return node.type === 'component' ? listsOf(node, slotsOf)[0] : listNames(node)[0]
}

/** Inserts `nodes` (new ones, or pasted ones under new ids) where `placeFor` says, and selects them. */
function insertAll(nodes: readonly unknown[]) {
  change((tree) => {
    const position = placeFor(tree, nodes)
    if (!position) throw new Error(t('website.editor.noPlace'))
    const ids: string[] = []
    let next = tree
    nodes.forEach((given, offset) => {
      const node = withNewIds(given) as TreeNode
      next = insertNode(next, node, { ...position, index: position.index + offset }, rules.value)
      ids.push(node.id)
    })
    return { tree: next, operations: ids.map(inserted => insertOperation(next, inserted)), select: ids }
  })
}

function remove() {
  change((tree) => {
    const ids = topSelected(tree, selected.value)
    return { tree: ids.reduce((next, removed) => removeNode(next, removed), tree), operations: ids.map(removed => ({ op: 'remove' as const, id: removed })), select: [] }
  })
}

function duplicate() {
  change((tree) => {
    let next = tree
    const copies: string[] = []
    for (const original of topSelected(tree, selected.value)) {
      const result = duplicateNode(next, original, rules.value)
      next = result.tree
      copies.push(result.id)
    }
    return { tree: next, operations: inPageOrder(next, copies).map(copy => insertOperation(next, copy)), select: copies }
  })
}

/** `ids` in the order they stand in `tree`, so inserting them in turn on the canvas builds the same tree. */
function inPageOrder(tree: NodeTree, ids: readonly string[]): string[] {
  const order = outline(tree).map(row => row.id)
  return [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b))
}

function move(nodeId: string, position: NodePosition) {
  change((tree) => {
    const next = moveNode(tree, nodeId, position, rules.value)
    return { tree: next, operations: [moveOperation(next, nodeId)], select: [nodeId] }
  })
}

function moveSelected(direction: MoveDirection) {
  const ids = topSelected(draft.value, selected.value)
  if (ids.length !== 1) return
  const position = moveTarget(draft.value, ids[0]!, direction)
  if (position) move(ids[0]!, position)
}

/** A change from the style panel to the styles alone. */
function changeStyles(next: StyleSheet) {
  change(tree => ({ tree, operations: null, sheet: next }))
}

/** The selected element's classes, from the style panel, with the styles when it made a class. */
function changeClasses(classes: string[], next?: StyleSheet) {
  const target = current.value?.id
  if (!target) return
  change((tree) => {
    // An empty list, not none: the canvas's patch replaces only the fields it is given.
    const updated = updateNode(tree, target, { classes } as NodePatch, rules.value)
    return { tree: updated, operations: [updateOperation(updated, target)], ...(next ? { sheet: next } : {}) }
  })
}

/**
 * Whether the selected node's `field` stays as it is for this editor (C6): its role may not change it, or a lock of the
 * saved page keeps it (a node added since has none yet).
 */
function locked(field: string): boolean {
  const node = current.value
  if (!node || role.value === 'design') return false
  return !mayChangeField(findNode(saved.value, node.id)?.node ?? node, field, role.value)
}

/** A change from the settings panel to the selected node. */
function update(patch: NodePatch) {
  const target = current.value?.id
  if (!target) return
  change((tree) => {
    const next = updateNode(tree, target, patch, rules.value)
    return { tree: next, operations: [updateOperation(next, target)] }
  })
}

/**
 * Adds or empties the Otherwise of the selected If, or what its Each shows when there are no items (the Data tab): a
 * new one starts with a paragraph to type over.
 */
function setList(list: ListName, on: boolean) {
  const target = current.value
  if (!target) return
  change((tree) => {
    const owner = findNode(tree, target.id)!.node
    if (on) {
      const paragraph: TreeNode = { id: createNodeId(), type: 'element', tag: 'p', children: [{ id: createNodeId(), type: 'text', value: { kind: 'literal', value: { [defaultLocale.value]: t(`website.editor.words.${list}`) } } }] }
      const next = insertNode(tree, paragraph, { parentId: target.id, list, index: 0 }, rules.value)
      return { tree: next, operations: [insertOperation(next, paragraph.id)] }
    }
    const ids = childrenIn(owner, list).map(node => node.id)
    return { tree: ids.reduce((next, removed) => removeNode(next, removed), tree), operations: ids.map(removed => ({ op: 'remove' as const, id: removed })) }
  })
}

// ─── making a component of the selection (C5) ────────────────────────────────────────────────────

/** The selected nodes, when they can become a component: next to each other in one list. */
const selection = computed(() => (isComponent.value ? null : componentSelection(draft.value, topSelected(draft.value, selected.value))))
const canMakeComponent = computed(() => !isComponent.value && can('website.components.manage') && editable.value && !!selection.value)
const makeOpen = ref(false)
const makeLabel = ref('')
const makeName = ref('')
const makeNameTouched = ref(false)
watch(makeLabel, (value) => {
  if (!makeNameTouched.value) makeName.value = slugify(value).slice(0, 54)
})
const makeNameValid = computed(() => ComponentKey.safeParse(makeName.value).success && !libraryByName.value[makeName.value])
const making = ref(false)

function openMake() {
  makeLabel.value = ''
  makeName.value = ''
  makeNameTouched.value = false
  makeOpen.value = true
}

/**
 * Makes a component of the selected nodes: saved in the library at once (with them as its tree, their ids kept), then,
 * as an editor change (undone like any), an instance takes their place and their own styles move to the component.
 * The page keeps the change once it is saved.
 */
async function makeComponent() {
  const chosen = selection.value
  if (!chosen || !makeLabel.value.trim() || !makeNameValid.value) return
  making.value = true
  try {
    const name = makeName.value
    await $fetch(`/api/plugins/website/components/${name}`, { method: 'POST', body: { label: makeLabel.value.trim(), tree: { version: 2, nodes: chosen.nodes } } })
    await refreshLibrary()
    makeOpen.value = false
    const moved = idsIn(chosen.nodes)
    const own = sheet.value.local?.[treeId.value] ?? {}
    const styled = Object.fromEntries(Object.entries(own).filter(([nodeId]) => moved.has(nodeId)))
    const local = { ...sheet.value.local }
    if (Object.keys(styled).length) {
      local[treeId.value] = Object.fromEntries(Object.entries(own).filter(([nodeId]) => !moved.has(nodeId)))
      local[`component-${name}`] = styled
    }
    change((tree) => {
      const instance: TreeNode = { id: createNodeId(), type: 'component', component: name }
      let next = chosen.nodes.reduce((at, node) => removeNode(at, node.id), tree)
      next = insertNode(next, instance, { parentId: chosen.parentId, list: chosen.list, index: chosen.index }, rules.value)
      return {
        tree: next,
        operations: [...chosen.nodes.map(node => ({ op: 'remove' as const, id: node.id })), insertOperation(next, instance.id)],
        select: [instance.id],
        ...(Object.keys(styled).length ? { sheet: { ...sheet.value, local } } : {})
      }
    })
    toast.add({ title: t('website.editor.made', { component: makeLabel.value.trim() }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('website.editor.makeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    making.value = false
  }
}

// ─── the clipboard ───────────────────────────────────────────────────────────────────────────────

/** The last copy, for when the browser won't let the admin read the clipboard. */
let copied = ''

async function copy(): Promise<boolean> {
  const nodes = topSelected(draft.value, selected.value).map(copiedId => findNode(draft.value, copiedId)!.node)
  if (!nodes.length) return false
  copied = clipboardText(nodes)
  await navigator.clipboard?.writeText(copied).catch(() => {})
  toast.add({ title: t('website.editor.copied', nodes.length), color: 'neutral' })
  return true
}

async function cut() {
  if (await copy()) remove()
}

async function paste() {
  const text = await navigator.clipboard?.readText().catch(() => copied) ?? copied
  const nodes = nodesFromClipboard(text) ?? nodesFromClipboard(copied)
  if (!nodes) {
    toast.add({ title: t('website.editor.nothingToPaste'), color: 'neutral' })
    return
  }
  insertAll(nodes)
}

// ─── adding elements ─────────────────────────────────────────────────────────────────────────────

const pickerOpen = ref(false)
/** What a new Each loops over: the first data source, each item shown by its title (or its first text field). */
const kindContext = computed<KindContext>(() => {
  const first = editorData.value?.sources[0]
  if (!first) return {}
  const fields = editorData.value!.types.sources[first.name]?.fields ?? {}
  const field = Object.hasOwn(fields, 'title') ? 'title' : Object.keys(fields).find(name => fields[name]!.kind === 'text' && name !== 'id')
  return { source: { name: first.name, ...(field ? { field } : {}) } }
})
/** The library's components the picker offers (never the component being edited), and in a component a new slot. */
/** Whether raw HTML embeds may be added or changed here: a permission of its own (editor plan rule 1, C5b). */
const mayEmbed = computed(() => can('website.embeds.manage'))
const extraKinds = computed<ElementKind[]>(() => [
  ...(mayEmbed.value ? [embedKind] : []),
  ...library.value.filter(item => item.name !== componentName.value).map(componentKind),
  ...(isComponent.value ? [slotKind(freeSlotName(placedSlots.value))] : [])
])
/** A new element of `kind`, its text in the default language. */
const created = (kind: ElementKind) => kind.create(defaultLocale.value, te(`website.editor.words.${kind.kind}`) ? t(`website.editor.words.${kind.kind}`) : '', kindContext.value)
/** Offered when it can be made (an Each needs a data source) and there is a place for it. */
function pickable(kind: ElementKind): boolean {
  // A builder adds components from the library, and a content editor nothing (C6).
  if (role.value === 'content' || (role.value === 'build' && !kind.kind.startsWith('component:'))) return false
  try {
    return placeFor(draft.value, [created(kind)]) !== null
  } catch {
    return false
  }
}

function onPick(kind: ElementKind) {
  insertAll([created(kind)])
}

// ─── dragging in the panel ───────────────────────────────────────────────────────────────────────

/** Where a drop `zone` of row `target` puts node `dragged`, as the move operation counts (after it left its place). */
function dropPosition(dragged: string, target: string, zone: DropZone): NodePosition | null {
  const row = outline(draft.value, new Set(), slotsOf).find(item => item.id === target)
  const from = findNode(draft.value, dragged)
  if (!row || !from) return null
  // A list's row takes a drop inside it only: at its end.
  if (row.type === 'list') {
    const owner = findNode(draft.value, row.parentId!)?.node
    return zone === 'inside' && owner ? { parentId: owner.id, list: row.list, index: childrenIn(owner, row.list).length } : null
  }
  if (zone === 'inside') {
    const node = findNode(draft.value, row.id)!.node
    const list = firstList(node)
    return list ? { parentId: row.id, list, index: childrenIn(node, list).length } : null
  }
  const index = zone === 'before' ? row.index : row.index + 1
  // Leaving a place before it in the same list moves it one up.
  return { parentId: row.parentId, list: row.list, index: from.parentId === row.parentId && from.list === row.list && from.index < index ? index - 1 : index }
}

/** Whether the nesting rules let `dragged` stand there (never inside itself): the move is tried, and kept only if it may. */
function allowed(dragged: string, target: string, zone: DropZone): boolean {
  if (!editable.value) return false
  const position = dropPosition(dragged, target, zone)
  if (!position) return false
  try {
    moveNode(draft.value, dragged, position, rules.value)
    return true
  } catch {
    return false
  }
}

function onDrop(dragged: string, target: string, zone: DropZone) {
  const position = dropPosition(dragged, target, zone)
  if (position) move(dragged, position)
}

// ─── saving ──────────────────────────────────────────────────────────────────────────────────────

const saving = ref(false)
const conflict = ref(false)

/**
 * Saves the page, then the styles: in that order, since the styles keep local styles only of nodes a saved version of
 * the page has. When someone saved the page meanwhile, neither is saved.
 */
async function save() {
  if (!editable.value || !dirty.value || saving.value || (!entry.value && !isComponent.value)) return
  saving.value = true
  try {
    // The interactions first, against the draft tree: the page's islands may play one this save adds (C7).
    if (interactionsDirty.value) {
      const sent = interactions.value
      const stored = await $fetch<Interaction[]>(`/api/plugins/website/interactions/${treeId.value}`, { method: 'PUT', body: { interactions: sent, tree: draft.value } })
      savedInteractions.value = stored
      if (interactions.value === sent) interactions.value = stored
    }
    if (isComponent.value && (treeDirty.value || metaDirty.value) && meta.value) {
      // The component: its tree and settings in one, its slots as its tree places them.
      const { slotLabels, ...settings } = meta.value
      const slots = Object.fromEntries(placedSlots.value.map(slot => [slot, { label: slotLabels[slot] ?? slot }]))
      const result = await $fetch<LibraryEntry>(`/api/plugins/website/components/${componentName.value}`, { method: 'PUT', body: { ...settings, slots, tree: draft.value } })
      component.value = result
      savedMeta.value = meta.value = metaOf(result)
      saved.value = draft.value = result.tree
      sendChange(null)
      await refreshLibrary()
    }
    if (!isComponent.value && treeDirty.value && entry.value) {
      const result = await $fetch<PageEntry>(`/api/collections/${collection.value}/${id.value}`, {
        method: 'PUT',
        body: { data: { ...entry.value.data, content: draft.value }, baseVersionId: entry.value.meta.latestVersionId }
      })
      entry.value = result
      // What the server stored is the saved tree; the canvas shows it.
      saved.value = draft.value = result.data.content ?? EMPTY
      sendChange(null)
    }
    if (stylesDirty.value) {
      const sent = sheet.value
      const stored = await $fetch<StyleSheet>('/api/plugins/website/styles', { method: 'PUT', body: sent })
      // What the server stored is the saved styles; changes made while saving stay unsaved.
      savedSheet.value = stored
      if (sheet.value === sent) sheet.value = stored
    }
    toast.add({ title: isComponent.value ? t('website.editor.componentSaved') : t('website.editor.saved'), color: 'success' })
  } catch (error) {
    // A page saved by someone else meanwhile; a component's refusal says why (what pages still use).
    if (!isComponent.value && apiErrorOf(error)?.code === 'CONFLICT') conflict.value = true
    else toast.add({ title: t('website.editor.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

// ─── publishing, accessibility and history (C8) ──────────────────────────────────────────────────

const mayPublish = computed(() => !isComponent.value && can(`collections.${collection.value}.publish`))
const mayReview = computed(() => !isComponent.value && !mayPublish.value && can(`collections.${collection.value}.update`))
const publishing = ref(false)
/** The side sheet open: none, Accessibility or History. */
const sheetOpen = ref<'a11y' | 'history' | null>(null)
const refusal = ref<string[]>([])
const checks = useTemplateRef<InstanceType<typeof DraftAccessibility>>('checks')

/** Saves what is unsaved, then publishes the draft, or sends it for review. A refused publish opens Accessibility. */
async function publish() {
  if (publishing.value || !entry.value) return
  if (dirty.value) await save()
  if (dirty.value || conflict.value) return
  publishing.value = true
  refusal.value = []
  try {
    if (mayPublish.value) {
      await $fetch(`/api/collections/${collection.value}/${id.value}/publish`, { method: 'POST', body: {} })
      toast.add({ title: isPart.value ? t('website.parts.published') : t('website.publish.published'), color: 'success' })
    } else {
      await $fetch('/api/reviews', { method: 'POST', body: { collection: collection.value, id: id.value } })
      toast.add({ title: t('website.publish.submitted'), color: 'success' })
    }
    await refreshEntry()
  } catch (error) {
    const problem = apiErrorOf(error)
    if (problem?.code === 'VALIDATION' && problem.issues?.length && isPart.value) {
      // A header's or footer's checks have no panel of their own: their problems in the message.
      toast.add({ title: t('website.parts.publishFailed'), description: problem.issues.map(issue => issue.message).join(' '), color: 'error' })
    } else if (problem?.code === 'VALIDATION' && problem.issues?.length) {
      refusal.value = problem.issues.map(issue => issue.message)
      sheetOpen.value = 'a11y'
      await nextTick()
      void checks.value?.check()
    } else {
      toast.add({ title: t('website.publish.failed'), description: apiErrorMessage(error), color: 'error' })
    }
  } finally {
    publishing.value = false
  }
}

/** Shows a version on the canvas, or the draft again (null). */
function showVersion(version: { id: string, tree: NodeTree } | null) {
  showing.value = version
  sendChange(null)
}
watch(sheetOpen, (open) => {
  if (open !== 'history' && showing.value) showVersion(null)
})

/** After History restored a version: the page as it is now is the draft. */
async function restored() {
  showing.value = null
  await refreshEntry()
  saved.value = draft.value = entry.value?.data.content ?? EMPTY
  selected.value = new Set()
  sendChange(null)
}

/** Reads the page again after someone else saved it: this editor's unsaved changes go. */
async function reload() {
  if (dirty.value && !await confirm({ title: t('website.editor.reload.title'), description: t('website.editor.reload.description'), confirmLabel: t('website.editor.reload.confirm'), danger: true })) return
  await refreshEntry()
  saved.value = draft.value = entry.value?.data.content ?? EMPTY
  conflict.value = false
  selected.value = new Set()
  sendChange(null)
}

// ─── the canvas's messages ───────────────────────────────────────────────────────────────────────

useEventListener(window, 'message', (event: MessageEvent) => {
  if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== frame.value?.contentWindow) return
  const parsed = CanvasToEditorMessage.safeParse(event.data)
  if (!parsed.success) return
  const message = parsed.data
  switch (message.type) {
    case 'ready':
    case 'resync':
      renderError.value = null
      send({ type: 'tree', tree: showing.value?.tree ?? draft.value, revision: revision.value })
      if (message.type === 'ready') {
        sendMode()
        void sendStyles()
        const last = [...selected.value].at(-1)
        if (last) send({ type: 'select', id: last, label: labels.value[last]?.label })
      }
      break
    case 'select':
      select([message.id])
      break
    case 'rendered':
      renderError.value = null
      break
    case 'error':
      renderError.value = message.reason === 'expired' ? t('website.editor.expired') : t('website.editor.failed')
      break
    case 'hover':
      break
  }
})

function sendMode() {
  send({ type: 'mode', mode: mode.value === 'visitor' ? null : mode.value })
}
watch(mode, sendMode)

// ─── keyboard shortcuts ──────────────────────────────────────────────────────────────────────────

/** Not while typing in a field, or while a dialog (the element picker) is open. */
function typing(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  return !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || !!target.closest('[role="dialog"]'))
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (typing(event) || pickerOpen.value) return
  const command = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  const run = (action: () => unknown) => {
    event.preventDefault()
    void action()
  }
  if (command && key === 's') return run(save)
  if (command && key === 'z') return run(event.shiftKey ? redo : undo)
  if (command && key === 'y') return run(redo)
  if (command && key === 'c') return selected.value.size ? run(copy) : undefined
  if (command && key === 'x') return selected.value.size ? run(cut) : undefined
  if (command && key === 'v') return run(paste)
  if (command && key === 'd') return selected.value.size ? run(duplicate) : undefined
  if (event.altKey && event.key.startsWith('Arrow')) {
    const directions: Record<string, MoveDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'out', ArrowRight: 'in' }
    return directions[event.key] ? run(() => moveSelected(directions[event.key]!)) : undefined
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selected.value.size) return run(remove)
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const at = rows.value.findIndex(row => row.id === [...selected.value].at(-1))
    const next = rows.value[at < 0 ? 0 : at + (event.key === 'ArrowUp' ? -1 : 1)]
    return next ? run(() => select([next.id])) : undefined
  }
  if (event.key === 'Escape') select([])
})
</script>

<template>
  <!-- The whole window (a full-screen page, without the admin's sidebar): a header with the way back, then the editor. -->
  <div id="website-editor" class="flex min-h-0 flex-1 flex-col bg-default">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-default px-3 py-2" data-testid="website-editor-header">
      <UButton
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="sm"
        :label="isComponent ? t('website.editor.backComponents') : isPart ? t('website.editor.backParts') : t('website.editor.back')"
        :to="isComponent ? '/plugins/website/components' : isPart ? '/plugins/website/parts' : `/collections/${PAGES}`"
        data-testid="website-editor-back"
      />
      <div class="flex min-w-0 items-center gap-2">
        <h1 class="truncate text-sm font-semibold">
          {{ subjectTitle }}
        </h1>
        <UBadge v-if="dirty" :label="t('website.editor.unsaved')" color="warning" variant="subtle" size="sm" />
      </div>
      <USeparator orientation="vertical" class="h-6" />
      <UBadge
        v-if="editable && !isComponent && role !== 'design'"
        :label="t(`website.locks.role.${role}`)"
        color="neutral"
        variant="subtle"
        icon="i-lucide-user-cog"
        data-testid="website-editor-role"
      />
      <div v-if="editable" class="flex items-center gap-1">
        <UButton v-if="role !== 'content'" icon="i-lucide-plus" :label="t('website.editor.add')" size="sm" @click="pickerOpen = true" />
        <UButton icon="i-lucide-undo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.undo')" :disabled="!canUndo" @click="undo" />
        <UButton icon="i-lucide-redo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.redo')" :disabled="!canRedo" @click="redo" />
        <UButton v-if="isComponent" icon="i-lucide-sliders-horizontal" color="neutral" variant="outline" size="sm" :label="t('website.editor.componentSettings')" data-testid="website-component-settings" @click="select([])" />
        <UButton v-if="canMakeComponent" icon="i-lucide-component" color="neutral" variant="outline" size="sm" :label="t('website.editor.makeComponent')" data-testid="website-make-component" @click="openMake" />
      </div>
      <UFieldGroup :aria-label="t('website.editor.width')">
        <UButton
          v-for="item in viewports"
          :key="item.id"
          :label="item.label"
          :color="viewport === item.id ? 'primary' : 'neutral'"
          :variant="viewport === item.id ? 'solid' : 'outline'"
          :aria-pressed="viewport === item.id"
          size="sm"
          @click="viewport = item.id"
        />
      </UFieldGroup>
      <div class="ms-auto flex items-center gap-2">
        <USelect
          v-if="localeItems.length > 1"
          v-model="locale"
          :items="localeItems"
          :aria-label="t('website.editor.language')"
          size="sm"
          class="w-40"
        />
        <USelect
          v-if="hasDark"
          v-model="mode"
          :items="modeItems"
          :aria-label="t('website.editor.mode')"
          size="sm"
          class="w-40"
        />
        <UButton
          v-if="!isComponent && !isPart"
          color="neutral"
          variant="ghost"
          icon="i-lucide-file-pen"
          size="sm"
          :label="t('website.editor.openForm')"
          :to="`/collections/${PAGES}/${id}`"
        />
        <UButton
          v-if="!isComponent && entry"
          icon="i-lucide-history"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="t('website.history.title')"
          data-testid="website-editor-history"
          @click="sheetOpen = sheetOpen === 'history' ? null : 'history'"
        />
        <UButton
          v-if="!isComponent && !isPart && entry"
          icon="i-lucide-accessibility"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="t('website.a11y.title')"
          data-testid="website-editor-a11y"
          @click="sheetOpen = sheetOpen === 'a11y' ? null : 'a11y'"
        />
        <UButton
          v-if="editable"
          :label="t('website.common.save')"
          :disabled="!dirty"
          :loading="saving"
          size="sm"
          :variant="mayPublish || mayReview ? 'outline' : 'solid'"
          data-testid="website-editor-save"
          @click="save"
        />
        <UButton
          v-if="(mayPublish || mayReview) && !showing"
          :label="mayPublish ? t('website.publish.publish') : t('website.publish.submit')"
          :icon="mayPublish ? 'i-lucide-globe' : 'i-lucide-send'"
          :loading="publishing"
          size="sm"
          data-testid="website-editor-publish"
          @click="publish"
        />
      </div>
    </header>
    <main class="min-h-0 flex-1">
      <div class="flex h-full min-h-0 flex-col">
        <UEmpty
          v-if="entryError || linkError"
          icon="i-lucide-eye-off"
          :title="t('website.editor.unavailable')"
          :description="linkError ?? apiErrorMessage(entryError)"
          class="h-full"
        />
        <template v-else>
          <UAlert
            v-if="showing"
            color="info"
            variant="subtle"
            icon="i-lucide-history"
            :title="t('website.history.showingTitle')"
            :description="t('website.history.showingDescription')"
            :actions="[{ label: t('website.history.backToDraft'), color: 'info', variant: 'solid', onClick: () => showVersion(null) }]"
            class="rounded-none"
            data-testid="website-editor-showing"
          />
          <UAlert
            v-if="conflict"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="t('website.editor.conflict.title')"
            :description="t('website.editor.conflict.description')"
            :actions="[{ label: t('website.editor.conflict.reload'), color: 'warning', variant: 'solid', onClick: reload }]"
            class="rounded-none"
            data-testid="website-editor-conflict"
          />
          <UAlert
            v-if="renderError"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="renderError"
            class="rounded-none"
          />
          <div class="flex min-h-0 flex-1">
            <aside :aria-label="t('website.editor.structure.title')" class="w-72 shrink-0 overflow-y-auto border-e border-default">
              <StructurePanel
                :rows="rows"
                :labels="labels"
                :selected="selected"
                :collapsed="collapsed"
                :editable="editable"
                :allowed="allowed"
                @select="onSelect"
                @fold="fold"
                @drop="onDrop"
              />
              <p v-if="editable" class="border-t border-default p-4 text-xs text-muted">
                {{ t('website.editor.structure.keys') }}
              </p>
            </aside>
            <!-- At a breakpoint's width the canvas keeps it, scrolling sideways when the screen is narrower. -->
            <!-- Focusable, so a keyboard scrolls it too when a breakpoint is wider than the screen. -->
            <div class="flex min-w-0 flex-1 flex-col overflow-auto bg-muted p-4" tabindex="0" role="region" :aria-label="t('website.editor.canvas')">
              <iframe
                v-if="link"
                ref="frame"
                :src="link.url"
                :title="t('website.editor.canvas')"
                :style="frameWidth ? { width: `${frameWidth}px` } : undefined"
                class="mx-auto block min-h-0 flex-1 shrink-0 rounded-md bg-white shadow-sm ring ring-default"
                :class="frameWidth ? '' : 'w-full'"
                data-testid="website-canvas"
              />
            </div>
            <aside
              v-if="sheetOpen && entry"
              :aria-label="sheetOpen === 'history' ? t('website.history.title') : t('website.a11y.title')"
              class="w-80 shrink-0 overflow-y-auto border-s border-default"
            >
              <div class="flex items-center justify-between border-b border-default px-4 py-2">
                <h2 class="text-sm font-medium">
                  {{ sheetOpen === 'history' ? t('website.history.title') : t('website.a11y.title') }}
                </h2>
                <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.closePanel')" @click="sheetOpen = null" />
              </div>
              <HistoryPanel
                v-if="sheetOpen === 'history'"
                :page-id="id"
                :collection="collection"
                :current="saved"
                :latest-version-id="entry.meta.latestVersionId"
                :locale="locale"
                :can-restore="can(`collections.${collection}.update`) && role === 'design'"
                :showing="showing?.id ?? null"
                @show="showVersion"
                @marks="(ids: string[]) => send({ type: 'marks', ids })"
                @restored="restored"
              />
              <DraftAccessibility
                v-else
                ref="checks"
                :page-id="id"
                :tree="draft"
                :refusal="refusal"
                @select="(nodeId: string) => select([nodeId])"
              />
            </aside>
            <aside v-else :aria-label="t('website.editor.settings.title')" class="w-80 shrink-0 overflow-y-auto border-s border-default">
              <h2 class="border-b border-default px-4 py-3 text-sm font-medium">
                {{ current ? labels[current.id]?.label : t('website.editor.settings.title') }}
              </h2>
              <UTabs
                v-if="current && !logicNode"
                v-model="panel"
                :items="panelTabs"
                :content="false"
                variant="link"
                size="sm"
                class="border-b border-default px-2"
              />
              <DataPanel
                v-if="current && bindingData && (logicNode || panel === 'data')"
                :kind="isComponent ? 'component' : 'page'"
                :components="libraryByName"
                :key="`${current.id}:${dataFocus ?? ''}`"
                :node="current"
                :tree="draft"
                :data="bindingData"
                :template="templateLabel"
                :values="liveValues"
                :locale="locale"
                :default-locale="defaultLocale"
                :editable="editable && role === 'design'"
                :animations="playable"
                :focus="dataFocus"
                @change="update"
                @list="setList"
              />
              <StylePanel
                v-else-if="current?.type === 'element' && panel === 'style'"
                :key="current.id"
                :node="current"
                :tree-id="treeId"
                :sheet="sheet"
                :breakpoint="editingBreakpoint"
                :editable="stylesEditable"
                @styles="changeStyles"
                @classes="changeClasses"
              />
              <MotionPanel
                v-else-if="current?.type === 'element' && panel === 'motion'"
                :key="`motion-${current.id}`"
                :node="current"
                :interactions="interactions"
                :sheet="sheet"
                :labels="labels"
                :editable="motionEditable"
                :picking="picking"
                :issues="interactionIssues"
                @change="changeInteractions"
                @preview="previewInteraction"
                @pick="(id: string | null) => picking = id"
              />
              <EmbedSettings
                v-else-if="current?.type === 'embed'"
                :key="current.id"
                :node="current"
                :editable="editable"
                :may-embed="mayEmbed"
                @change="update"
              />
              <InstanceSettings
                v-else-if="current?.type === 'component'"
                :key="current.id"
                :node="current"
                :component="libraryByName[current.component]"
                :sources="editorData?.sources ?? []"
                :classes="classItems"
                :locale="locale"
                :editable="editable"
                :locked="locked"
                @change="update"
                @bind="bind"
              />
              <ElementSettings
                v-else-if="current"
                :key="current.id"
                :node="current"
                :locale="locale"
                :editable="editable"
                :locked="locked"
                @change="update"
                @bind="bind"
              />
              <ComponentPanel
                v-else-if="isComponent && meta && !selected.size"
                :meta="meta"
                :slots="placedSlots"
                :sheet="sheet"
                :sources="editorData?.sources ?? []"
                :locale="locale"
                :editable="editable"
                @change="(next: ComponentMeta) => meta = next"
              />
              <p v-else-if="currentList" class="p-4 text-sm text-muted">
                {{ t('website.editor.settings.list') }}
              </p>
              <p v-else class="p-4 text-sm text-muted">
                {{ selected.size > 1 ? t('website.editor.settings.several') : t('website.editor.settings.nothing') }}
              </p>
              <LockSettings
                v-if="current && !isComponent && editable && role === 'design' && panel === 'settings' && !logicNode"
                :key="`locks-${current.id}`"
                :node="current"
                :component="current.type === 'component' ? libraryByName[current.component] : undefined"
                @change="update"
              />
            </aside>
          </div>
          <nav :aria-label="t('website.editor.path')" class="flex min-h-10 items-center gap-1 overflow-x-auto border-t border-default px-4 py-2 text-sm" data-testid="website-editor-path">
            <span v-if="!path.length" class="text-muted">{{ t('website.editor.nothingSelected') }}</span>
            <template v-for="(step, index) in path" :key="step.id">
              <UIcon v-if="index" name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted" />
              <UButton
                :label="step.label"
                :color="index === path.length - 1 ? 'primary' : 'neutral'"
                variant="ghost"
                size="xs"
                :aria-current="index === path.length - 1 ? 'location' : undefined"
                @click="select([step.id])"
              />
            </template>
          </nav>
        </template>
      </div>
      <ElementPicker v-model:open="pickerOpen" :allowed="pickable" :extra="extraKinds" @pick="onPick" />
      <UModal v-model:open="makeOpen" :title="t('website.editor.makeComponent')" :description="t('website.editor.makeHelp')">
        <template #body>
          <form class="flex flex-col gap-4" @submit.prevent="makeComponent">
            <UFormField :label="t('website.components.label')" required>
              <UInput v-model="makeLabel" class="w-full" autofocus data-testid="website-make-label" />
            </UFormField>
            <UFormField :label="t('website.components.name')" :help="t('website.components.nameHelp')" :error="makeName && !makeNameValid ? t('website.components.nameTaken') : undefined">
              <UInput v-model="makeName" class="w-full font-mono" @input="makeNameTouched = true" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton :label="t('website.common.cancel')" color="neutral" variant="ghost" @click="makeOpen = false" />
              <UButton type="submit" :label="t('website.editor.makeComponent')" :loading="making" :disabled="!makeLabel.trim() || !makeNameValid" />
            </div>
          </form>
        </template>
      </UModal>
    </main>
  </div>
</template>
