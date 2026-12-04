<script setup lang="ts">
import { slugify } from '@shadestack/module-sdk/shared'
import { childrenIn, createNodeId, findNode, idsIn, insertNode, isWidgetName, mayChangeField, removeNode, updateNode, walkNodes, WIDGETS, type ComponentInterface, type EditorRole, type ListName, type NodePatch, type NodeTree, type TreeNode, type TreeRules, type WidgetName } from '@shadestack/tree'
import { followsPointer, validateTreeInteractions, type AnimatedInteraction, type Interaction } from '@shadestack/interactions'
import { emptyStyleSheet, type MediaCondition, type StyleSheet } from '@shadestack/styles'
import { PAGES, PARTS } from '../shared/collections'
import { ComponentKey, type LibraryEntry } from '../shared/components'
import type { EditorData } from '../shared/data'
import { splitRevision, type SavedStyleSheet } from '../shared/styles'
import { componentKind, componentSelection, embedKind, freeSlotName, insertOperation, listOfRow, outline, rangeOf, rowSummary, slotKind, topSelected, updateOperation, widgetEntries, type ElementKind, type KindContext, type MenuItem, type MoveDirection, type OutlineRow } from './editor'
import ComponentPanel, { type ComponentMeta } from './ComponentPanel.vue'
import DataPanel from './DataPanel.vue'
import { canvasListener, useCanvas, type ColourMode } from './editor/useCanvas'
import { useArranging } from './editor/useArranging'
import { useClipboard } from './editor/useClipboard'
import { useDragAndDrop } from './editor/useDragAndDrop'
import { useHistory } from './editor/useHistory'
import { useLiveValues } from './editor/useLiveValues'
import { EMPTY, useSaving, type PageEntry } from './editor/useSaving'
import EmbedSettings from './EmbedSettings.vue'
import InstanceSettings from './InstanceSettings.vue'
import LockSettings from './LockSettings.vue'
import MotionPanel from './MotionPanel.vue'
import DraftAccessibility from './DraftAccessibility.vue'
import HistoryPanel from './HistoryPanel.vue'
import { previewOf } from './motion'
import ElementPicker from './ElementPicker.vue'
import ElementSettings from './ElementSettings.vue'
import StructurePanel from './StructurePanel.vue'
import PanelResize from './PanelResize.vue'
import { usePanelWidth } from './editor/usePanelWidth'
import StylePanel from './StylePanel.vue'
import { islandStyleStates, LINK_CLASS, viewportsOf, withLinkClass } from './styles'

/**
 * The website editor (editor plan C1 to C3, decision website:0002), in the whole window (a full-screen page, with its own header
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
 * On a page, what may be changed follows the editor's role (editor plan C6, decision website:0003): a designer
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
 * A page, header or footer is published from here too (editor plan C8): Publish saves first and publishes the draft;
 * what other modules add beside it (Submit for review, Schedule: the editorial module) is SHADE's entry-action slot. A refused publish opens Accessibility with
 * what it said; there the check runs on the draft (a header or footer alone, as its publish checks it) and an issue
 * selects its element. History lists the page's versions with what
 * changed since each, outlines it on the canvas, shows a version there instead of the draft (read-only meanwhile)
 * and restores one.
 */
const { t, te } = useI18n()
/** The side panels' widths, which the editor drags or moves with the keys; remembered in this browser. */
const structureWidth = usePanelWidth('structure', 288, 224, 560)
const settingsWidth = usePanelWidth('settings', 320, 272, 640)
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


const { data: entry, error: pageError, refresh: refreshEntry } = await useFetch<PageEntry>(() => `/api/collections/${collection.value}/${id.value}`, { immediate: !isComponent.value })
const { data: component, error: componentError } = await useFetch<LibraryEntry>(() => `/api/packages/website/components/${componentName.value}`, { immediate: isComponent.value })
const entryError = computed(() => pageError.value ?? componentError.value)
/** The component library: what the picker offers, what instances are, their slots and their properties. */
const { data: library, refresh: refreshLibrary } = await useFetch<LibraryEntry[]>('/api/packages/website/components', { default: () => [] })
/** The library's components and SHADE's widgets (`shade:…`), by name. */
const libraryByName = computed<Record<string, LibraryEntry>>(() => ({ ...widgetEntries(t), ...Object.fromEntries(library.value.map(item => [item.name, item])) }))
/** A component's slots, by its name, for the structure panel. */
const slotsOf = (name: string) => Object.keys(libraryByName.value[name]?.slots ?? {})
/**
 * The tree's rules for the editor's operations: a component's own tree may hold slots; instances are checked against
 * the library (their properties, slots and variants).
 */
const rules = computed<TreeRules>(() => ({
  kind: isComponent.value ? 'component' : 'page',
  components: (name) => {
    if (isWidgetName(name)) return WIDGETS[name as WidgetName]
    const found = libraryByName.value[name]
    if (!found || name === componentName.value) return undefined
    return {
      props: Object.fromEntries(Object.entries(found.props).map(([prop, { label: _label, ...property }]) => [prop, property])),
      slots: Object.fromEntries(Object.entries(found.slots).map(([slot, { label: _label, ...rest }]) => [slot, rest])),
      variants: Object.keys(found.variants)
    } as ComponentInterface
  }
}))
const { data: styles, error: stylesError } = await useFetch<SavedStyleSheet>('/api/packages/website/styles', { default: () => ({ ...emptyStyleSheet(), revision: null }) })
/**
 * Styles may be changed only once they were read (saving an empty stand-in would replace the site's), and only by those
 * who may save them: the server refuses the rest, which would keep Save and Publish from ever finishing.
 */
const stylesEditable = computed(() => editable.value && !stylesError.value && can('website.styles.update') && (role.value === 'design' || !current.value?.locks?.styles))

/** What the header and the tab call it: the page's title, or the component's name. */
const subjectTitle = computed(() => (isComponent.value ? component.value?.label ?? componentName.value ?? '' : entry.value?.data.title || t('website.editor.untitled')))
useSeoMeta({ title: () => t('website.editor.title', { page: subjectTitle.value }) })

/** What bindings may read (the types the save checks them with), the data sources and the site's values (editor plan C4). */
const { data: editorData } = await useFetch<EditorData>('/api/packages/website/data')

/** The tree as last saved (or read), and the editor's draft of it. */
const saved = shallowRef<NodeTree>((isComponent.value ? component.value?.tree : entry.value?.data.content) ?? EMPTY)
const draft = shallowRef<NodeTree>(saved.value)
/** The site's styles as last saved (or read), and the editor's draft of them. */
const initialStyles = splitRevision(styles.value)
const savedSheet = shallowRef<StyleSheet>(initialStyles.sheet)
const sheet = shallowRef<StyleSheet>(savedSheet.value)
/** The revision the styles were read at: what saving them is based on. */
const styleRevision = shallowRef<string | null>(initialStyles.revision)
const treeDirty = computed(() => draft.value !== saved.value)
const stylesDirty = computed(() => sheet.value !== savedSheet.value)
/** The tree's interactions as last saved (or read), and the editor's draft of them (C7). */
const { data: storedInteractions } = await useFetch<Interaction[]>(() => `/api/packages/website/interactions/${treeId.value}`, { default: () => [] })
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
/** A screen's icon in the top bar, by its width: full width a monitor, then a laptop, a tablet, a phone. */
const viewportIcon = (width: number | null | undefined) => (!width ? 'i-lucide-monitor' : width >= 992 ? 'i-lucide-laptop' : width >= 768 ? 'i-lucide-tablet' : 'i-lucide-smartphone')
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
const mode = ref<ColourMode>('visitor')
/** The visitor's setting the style panel edits rules for, shown on the canvas as if it held. */
const holding = shallowRef<readonly MediaCondition[]>([])

// ─── the canvas ──────────────────────────────────────────────────────────────────────────────────

const media = useMedia()
const canvas = useCanvas({ id, componentName, isComponent, isPart, draft, sheet, showing, mode, holding, media: { cache: media.cache, load: media.load }, errorMessage: apiErrorMessage })
const { frame, link, linkError, renderError, send, sendChange } = canvas

// ─── live values, for the Data tab ───────────────────────────────────────────────────────────────

const { bindingData, templateLabel, liveValues } = useLiveValues({ draft, entry, editorData, isComponent, meta, locale, label })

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

// Every node's name, folded or not: the path, the settings' title and the canvas's badge name nodes the panel hides.
const className = (id: string) => sheet.value.classes.find(item => item.id === id)?.name ?? id
const labels = computed(() => Object.fromEntries(outline(draft.value, new Set(), slotsOf).map((row) => {
  const node = row.type === 'list' ? null : findNode(draft.value, row.id)?.node
  const summary = node ? rowSummary(node, collapsed.value.has(node.id), locale.value, className) : ''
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
/** What the style panel may read of the client island around the selected node: its fixed sets and numbers with a range. */
const currentIsland = computed(() => {
  const found = current.value ? findNode(draft.value, current.value.id) : null
  const island = found?.ancestors.map(step => step.node).findLast(node => node.type === 'island')
  return islandStyleStates(island?.type === 'island' && island.render === 'client' ? island.state : undefined)
})
/** The tag of the element the selected node stands in, if any: a `source` takes a video's or an audio's file. */
const currentParentTag = computed(() => {
  const parent = selected.value.size === 1 ? findNode(draft.value, [...selected.value][0]!)?.parent : null
  return parent?.type === 'element' ? parent.tag : undefined
})
/** A list of an If or an Each, when its row is the one selected: what is added goes there. */
const currentList = computed(() => (selected.value.size === 1 ? listOfRow([...selected.value][0]!) : null))
/** The side panel's tab: a node's settings, an element's style, or what it reads (an If and an Each have only that). */
const panel = ref<'settings' | 'style' | 'data' | 'motion'>('settings')
const panelTabs = computed(() => [
  { label: t('website.editor.settings.tab'), value: 'settings' },
  ...(current.value?.type === 'element' ? [{ label: t('website.styles.tab'), value: 'style' }] : []),
  { label: t('website.data.tab'), value: 'data' },
  // Animations are a page's (C7); a header or footer has none yet.
  ...(current.value?.type === 'element' ? [{ label: t('website.motion.tab'), value: 'motion' }] : [])
])
/** Animations are a designer's, saved with the styles' permission (decision website:0003). */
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
  if (shown) unfoldAround(shown)
  send({ type: 'select', id: shown, ...(shown && labels.value[shown] ? { label: labels.value[shown]!.label } : {}) })
  if (shown) send({ type: 'scroll-to', id: shown })
}

/** Unfolds the rows node `id` sits in, so its row shows (and the panel scrolls to it) when it is selected elsewhere. */
function unfoldAround(id: string) {
  const ancestors = findNode(draft.value, id)?.ancestors.map(step => step.node.id) ?? []
  if (!ancestors.some(ancestor => collapsed.value.has(ancestor))) return
  collapsed.value = new Set([...collapsed.value].filter(folded => !ancestors.includes(folded)))
}

function onSelect(rowId: string, how: 'only' | 'toggle' | 'range') {
  // Picking an animation's targets (C7): an element's row adds it, or takes it off; the selection stays.
  if (picking.value) {
    const node = findNode(draft.value, rowId)?.node
    if (node?.type !== 'element') return
    const id = picking.value
    changeInteractions(interactions.value.map(item => item.id !== id || followsPointer(item)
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

/** Folds every element that holds others (`true`), or unfolds them all. */
function foldAll(folded: boolean) {
  collapsed.value = folded ? new Set(outline(draft.value, new Set(), slotsOf).filter(row => row.hasChildren && row.type !== 'list').map(row => row.id)) : new Set()
}

function fold(rowId: string) {
  const next = new Set(collapsed.value)
  if (next.has(rowId)) next.delete(rowId)
  else next.add(rowId)
  collapsed.value = next
}

// ─── changes, undo and redo ──────────────────────────────────────────────────────────────────────

const { change, undo, redo, canUndo, canRedo, reset: resetHistory } = useHistory({ editable, role, draft, saved, sheet, interactions, selected, select, sendChange, t, toast })

/** A change from the Motion tab to the tree's interactions alone (C7). */
function changeInteractions(next: readonly Interaction[]) {
  if (!motionEditable.value) return
  change(tree => ({ tree, operations: null, interactions: next }))
}

/** Plays one animation on the canvas, from its start, whatever its trigger (C7). */
function previewInteraction(interaction: AnimatedInteraction) {
  const played = previewOf(interaction, treeId.value, sheet.value)
  if (!played) {
    toast.add({ title: t('website.motion.cannotPreview'), color: 'warning' })
    return
  }
  send({ type: 'play', interactions: played })
}

const { placeFor, firstList, insertAll, remove, duplicate, move, moveSelected } = useArranging({ change, draft, selected, currentList, rules, slotsOf, sheet, treeId, stylesEditable, interactions, motionEditable, t })

/** A change from the style panel to the styles alone. */
function changeStyles(next: StyleSheet) {
  if (!stylesEditable.value) return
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
    // The server makes the component of the nodes in the draft as it is now and gives back the tree with an instance.
    // The animations of the nodes go into the component with them: it stores those and gives back what the tree keeps.
    const made = await $fetch<{ tree: NodeTree, instanceId: string, moved: string[], animations: Interaction[], dropped: string[], remaining: Interaction[] }>(`/api/packages/website/components/${name}/make`, {
      method: 'POST',
      body: { label: makeLabel.value.trim(), tree: draft.value, nodeIds: chosen.nodes.map(node => node.id), ...(motionEditable.value ? { interactions: interactions.value } : {}) }
    })
    const animated = made.animations.length > 0 || made.dropped.length > 0
    await refreshLibrary()
    makeOpen.value = false
    const moved = new Set(made.moved)
    const own = sheet.value.local?.[treeId.value] ?? {}
    const styled = Object.fromEntries(Object.entries(own).filter(([nodeId]) => moved.has(nodeId)))
    const local = { ...sheet.value.local }
    if (Object.keys(styled).length) {
      local[treeId.value] = Object.fromEntries(Object.entries(own).filter(([nodeId]) => !moved.has(nodeId)))
      local[`component-${name}`] = styled
    }
    change(() => ({
      tree: made.tree,
      operations: [...chosen.nodes.map(node => ({ op: 'remove' as const, id: node.id })), insertOperation(made.tree, made.instanceId)],
      select: [made.instanceId],
      ...(Object.keys(styled).length ? { sheet: { ...sheet.value, local } } : {}),
      ...(animated ? { interactions: made.remaining } : {})
    }))
    toast.add({ title: t('website.editor.made', { component: makeLabel.value.trim() }), color: 'success' })
    if (made.dropped.length) toast.add({ title: t('website.editor.madeDropped', { animations: made.dropped.join(', ') }), color: 'warning' })
  } catch (error) {
    toast.add({ title: t('website.editor.makeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    making.value = false
  }
}

// ─── duplicating the page (WS1) ─────────────────────────────────────────────────────────────────

const duplicateOpen = ref(false)
const duplicateTitle = ref('')
const duplicateSlug = ref('')
const duplicating = ref(false)
const canDuplicate = computed(() => !isComponent.value && !isPart.value && can(`collections.${PAGES}.create`) && !entry.value?.data.templateFor)
/** The same rules as the server's: `-copy` on the slug's last part, ` (copy)` after the title; it checks the slug is free. */
function openDuplicate() {
  duplicateTitle.value = `${entry.value?.data.title ?? ''} (copy)`
  duplicateSlug.value = ''
  duplicateOpen.value = true
}

/** Copies the page as a draft with every language and opens the copy in the editor; an empty slug takes the rule's. */
async function duplicatePage() {
  if (!duplicateTitle.value.trim()) return
  duplicating.value = true
  try {
    const copy = await $fetch<{ id: string }>(`/api/packages/website/pages/${id.value}/duplicate`, {
      method: 'POST',
      body: { title: duplicateTitle.value.trim(), ...(duplicateSlug.value.trim() ? { slug: duplicateSlug.value.trim() } : {}) }
    })
    duplicateOpen.value = false
    toast.add({ title: t('website.editor.duplicatedPage'), color: 'success' })
    await navigateTo(`/plugins/website/pages/${copy.id}/edit`)
  } catch (error) {
    toast.add({ title: t('website.editor.duplicatePageFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    duplicating.value = false
  }
}

// ─── the clipboard ───────────────────────────────────────────────────────────────────────────────

const { copy, cut, paste } = useClipboard({ draft, selected, remove, insertAll, sheet, interactions, treeId, t, toast })

// ─── adding elements ─────────────────────────────────────────────────────────────────────────────

const pickerOpen = ref(false)

/**
 * The element menu (the structure's right-click and each row's ⋮): what the keyboard shortcuts do, each with its keys,
 * acting on the selection. Nothing while the editor is read-only; adding not for a content editor, as the top bar.
 */
const elementMenu = computed<MenuItem[][]>(() => {
  if (!editable.value) return []
  const none = !selected.value.size
  const item = (key: string, icon: string, kbds: string[], onSelect: () => unknown, disabled = none) => ({ label: t(`website.editor.menu.${key}`), icon, kbds, disabled, onSelect: () => void onSelect() })
  return [
    role.value === 'content' ? [] : [{ label: t('website.editor.add'), icon: 'i-lucide-plus', onSelect: () => { pickerOpen.value = true } }],
    [
      item('duplicate', 'i-lucide-copy-plus', ['meta', 'd'], duplicate),
      item('copy', 'i-lucide-copy', ['meta', 'c'], copy),
      item('cut', 'i-lucide-scissors', ['meta', 'x'], cut),
      item('paste', 'i-lucide-clipboard-paste', ['meta', 'v'], paste, false)
    ],
    [
      item('moveUp', 'i-lucide-arrow-up', ['alt', 'arrowup'], () => moveSelected('up')),
      item('moveDown', 'i-lucide-arrow-down', ['alt', 'arrowdown'], () => moveSelected('down')),
      item('moveOut', 'i-lucide-arrow-left', ['alt', 'arrowleft'], () => moveSelected('out')),
      item('moveIn', 'i-lucide-arrow-right', ['alt', 'arrowright'], () => moveSelected('in'))
    ],
    canMakeComponent.value ? [{ label: t('website.editor.makeComponent'), icon: 'i-lucide-component', onSelect: openMake }] : [],
    [{ ...item('delete', 'i-lucide-trash-2', ['delete'], remove), color: 'error' as const }]
  ].filter(group => group.length > 0)
})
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
  // A link brings the site's Link class with it: added to the styles first, if the site has none yet (UI review 6c), and
  // if the person may change the styles; without, the link is inserted without it.
  if (kind.kind === 'link' && stylesEditable.value && !sheet.value.classes.some(item => item.id === LINK_CLASS)) changeStyles(withLinkClass(sheet.value))
  insertAll([created(kind)])
}

// ─── dragging in the panel ───────────────────────────────────────────────────────────────────────

const { allowed, onDrop } = useDragAndDrop({ editable, draft, rules, slotsOf, firstList, move })

// ─── saving, publishing and history (C8) ────────────────────────────────────────────────────────

const mayPublish = computed(() => !isComponent.value && can(`collections.${collection.value}.publish`))
/**
 * Where the page stands, as SHADE's entry editor says it (UI review 5d): Publish (a draft), Publish changes (live, with
 * newer changes saved or typed), or Published (live and up to date: nothing to publish).
 */
const live = computed(() => entry.value?.meta.status === 'published')
const upToDate = computed(() => live.value && !dirty.value && !entry.value?.meta.hasUnpublishedChanges)
const publishLabel = computed(() => (upToDate.value ? t('website.publish.upToDate') : live.value ? t('website.publish.publishChanges') : t('website.publish.publish')))
const { saving, conflict, publishing, sheetOpen, refusal, published, checks, save, publish, showVersion, restored, reload } = useSaving({
  id, componentName, isComponent, isPart, collection, editable, entry, component, refreshEntry, refreshLibrary, treeId,
  saved, draft, savedSheet, sheet, styleRevision, savedInteractions, interactions, savedMeta, meta, metaOf,
  treeDirty, stylesDirty, interactionsDirty, metaDirty, dirty, placedSlots, showing, selected, sendChange, resetHistory,
  t, toast, confirm, apiErrorOf, errorMessage: apiErrorMessage
})

// ─── the canvas's messages ───────────────────────────────────────────────────────────────────────

/**
 * A right-click on the canvas (UI review): the element there is selected, unless it is part of the selection already (as
 * in the structure panel), and the same element menu opens at that point. The menu opens from a right-click sent to a
 * hidden anchor, so it places and closes itself as the structure panel's does.
 */
const canvasMenu = ref<HTMLElement | null>(null)
function openMenu(id: string, x: number, y: number) {
  if (!selected.value.has(id)) select([id])
  void nextTick(() => {
    const box = frame.value?.getBoundingClientRect()
    if (!box || !canvasMenu.value || !elementMenu.value.length) return
    canvasMenu.value.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + x, clientY: box.top + y }))
  })
}

useEventListener(window, 'message', canvasListener(canvas, { draft, showing, selected, labels, select, openMenu, t }))

// ─── keyboard shortcuts ──────────────────────────────────────────────────────────────────────────

/** Not while typing in a field, or while a dialog (the element picker) is open. */
function typing(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  return !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || !!target.closest('[role="dialog"]'))
}

/**
 * Where the arrows and Delete act on the elements: in the structure tree, on the canvas, or with the focus nowhere in
 * particular (the page itself). On a button, a menu or a list of their own, those keys are theirs.
 */
const canvasRegion = useTemplateRef<HTMLElement>('canvasRegion')
const inTree = (event: KeyboardEvent) => !!(event.target as HTMLElement | null)?.closest?.('[role="tree"]')
function onElements(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  return !target || target === document.body || target === canvasRegion.value || inTree(event)
}

/**
 * The structure tree's own keys on its focused row (the WAI-ARIA tree pattern): Right unfolds the row, then goes to its
 * first child; Left folds it, then goes to its parent; Home and End go to the first and the last row.
 */
function treeKey(event: KeyboardEvent): boolean {
  const id = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]')?.dataset.id
  const at = rows.value.findIndex(row => row.id === id)
  const row = rows.value[at]
  if (!row) return false
  const open = row.hasChildren && !collapsed.value.has(row.id)
  const goTo = (target: OutlineRow | undefined) => target && select([target.id])
  if (event.key === 'ArrowRight') {
    if (open) goTo(rows.value[at + 1])
    else if (row.hasChildren) fold(row.id)
  } else if (event.key === 'ArrowLeft') {
    if (open) fold(row.id)
    else goTo(rows.value.slice(0, at).findLast(other => other.depth < row.depth))
  } else if (event.key === 'Home') goTo(rows.value[0])
  else if (event.key === 'End') goTo(rows.value.at(-1))
  else return false
  event.preventDefault()
  return true
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (pickerOpen.value) return
  const command = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  // Ctrl+S saves from a field too (never the browser's "Save page as"): the field is left first, so what it holds is
  // made a change and saved with the rest, and the focus goes back to it.
  if (command && key === 's' && !(event.target as HTMLElement | null)?.closest?.('[role="dialog"]')) {
    event.preventDefault()
    const field = typing(event) ? event.target as HTMLElement : null
    field?.blur()
    void save().finally(() => field?.isConnected && field.focus())
    return
  }
  if (typing(event)) return
  const run = (action: () => unknown) => {
    event.preventDefault()
    void action()
  }
  if (command && key === 'z') return run(event.shiftKey ? redo : undo)
  if (command && key === 'y') return run(redo)
  if (command && key === 'c') return selected.value.size ? run(copy) : undefined
  if (command && key === 'x') return selected.value.size ? run(cut) : undefined
  if (command && key === 'v') return run(paste)
  if (command && key === 'd') return selected.value.size ? run(duplicate) : undefined
  if (event.key === 'Escape') return select([])
  if (!onElements(event)) return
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
  if (inTree(event) && !command && !event.altKey && !event.shiftKey) treeKey(event)
})
</script>

<template>
  <!-- The whole window (a full-screen page, without the admin's sidebar): a header with the way back, then the editor. -->
  <div id="website-editor" class="flex min-h-0 flex-1 flex-col bg-default">
    <!-- One row, in three groups: what is edited; building it (add, undo, the screen widths); the page (language,
         colour mode, history, accessibility, the form, saving and publishing). Narrow, the widths keep only their icons. -->
    <header class="flex items-center gap-3 border-b border-default px-3 py-2" data-testid="website-editor-header">
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <UButton
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          size="sm"
          :label="isComponent ? t('website.editor.backComponents') : isPart ? t('website.editor.backParts') : t('website.editor.back')"
          :to="isComponent ? '/plugins/website/components' : isPart ? '/plugins/website/parts' : `/collections/${PAGES}`"
          data-testid="website-editor-back"
        />
        <h1 class="min-w-0 truncate text-sm font-semibold" :title="subjectTitle">
          {{ subjectTitle }}
        </h1>
        <UBadge v-if="dirty" :label="t('website.editor.unsaved')" color="warning" variant="subtle" size="sm" class="shrink-0" />
        <UBadge
          v-if="editable && !isComponent && role !== 'design'"
          :label="t(`website.locks.role.${role}`)"
          color="neutral"
          variant="subtle"
          icon="i-lucide-user-cog"
          class="max-w-56 min-w-0 truncate"
          data-testid="website-editor-role"
        />
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <template v-if="editable">
          <UButton v-if="role !== 'content'" icon="i-lucide-plus" :label="t('website.editor.add')" size="sm" @click="pickerOpen = true" />
          <UButton icon="i-lucide-undo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.undo')" :title="t('website.editor.undo')" :disabled="!canUndo" @click="undo" />
          <UButton icon="i-lucide-redo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.redo')" :title="t('website.editor.redo')" :disabled="!canRedo" @click="redo" />
          <UButton v-if="isComponent" icon="i-lucide-sliders-horizontal" color="neutral" variant="outline" size="sm" :label="t('website.editor.componentSettings')" data-testid="website-component-settings" @click="select([])" />
          <USeparator orientation="vertical" class="mx-1 h-6" />
        </template>
        <UFieldGroup :aria-label="t('website.editor.width')">
          <UButton
            v-for="item in viewports"
            :key="item.id"
            :icon="viewportIcon(item.width)"
            :aria-label="item.label"
            :title="item.label"
            :color="viewport === item.id ? 'primary' : 'neutral'"
            :variant="viewport === item.id ? 'solid' : 'outline'"
            :aria-pressed="viewport === item.id"
            size="sm"
            @click="viewport = item.id"
          >
            <span class="hidden 2xl:inline">{{ item.label }}</span>
          </UButton>
        </UFieldGroup>
      </div>
      <div class="flex min-w-0 flex-1 items-center justify-end gap-1">
        <USelect
          v-if="localeItems.length > 1"
          v-model="locale"
          :items="localeItems"
          :aria-label="t('website.editor.language')"
          :title="localeItems.find(item => item.value === locale)?.label"
          icon="i-lucide-languages"
          size="sm"
          class="w-24"
          :ui="{ content: 'min-w-fit' }"
        >
          <template #default>
            {{ String(locale).toUpperCase() }}
          </template>
        </USelect>
        <USelect
          v-if="hasDark"
          v-model="mode"
          :items="modeItems"
          :aria-label="t('website.editor.mode')"
          size="sm"
          class="w-32"
          :ui="{ content: 'min-w-fit' }"
        />
        <UButton
          v-if="!isComponent && entry"
          icon="i-lucide-history"
          color="neutral"
          :variant="sheetOpen === 'history' ? 'soft' : 'ghost'"
          size="sm"
          :aria-label="t('website.history.title')"
          :title="t('website.history.title')"
          :aria-pressed="sheetOpen === 'history'"
          data-testid="website-editor-history"
          @click="sheetOpen = sheetOpen === 'history' ? null : 'history'"
        />
        <UButton
          v-if="!isComponent && entry"
          icon="i-lucide-accessibility"
          color="neutral"
          :variant="sheetOpen === 'a11y' ? 'soft' : 'ghost'"
          size="sm"
          :aria-label="t('website.a11y.title')"
          :title="t('website.a11y.title')"
          :aria-pressed="sheetOpen === 'a11y'"
          data-testid="website-editor-a11y"
          @click="sheetOpen = sheetOpen === 'a11y' ? null : 'a11y'"
        />
        <UDropdownMenu v-if="!isComponent && !isPart" :items="[[{ label: t('website.editor.openForm'), icon: 'i-lucide-file-pen', to: `/collections/${PAGES}/${id}` }, ...(canDuplicate ? [{ label: t('website.editor.duplicatePage'), icon: 'i-lucide-copy-plus', onSelect: openDuplicate }] : [])]]" :content="{ align: 'end' }">
          <UButton icon="i-lucide-ellipsis-vertical" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.menu.more')" :title="t('website.editor.menu.more')" data-testid="website-editor-more" />
        </UDropdownMenu>
        <!-- What other modules add next to Publish (SHADE's entry actions, decision 0012 point 27): Submit for review and
             Schedule come from the editorial plugin. -->
        <ModuleEntrySlots
          v-if="!isComponent && entry && !showing"
          kind="entry-action"
          :collection="collection"
          :drafts="true"
          :entry="entry"
          :can-publish="mayPublish"
          :dirty="dirty"
          @changed="refreshEntry"
        />
        <UButton
          v-if="editable"
          :label="t('website.common.save')"
          :disabled="!dirty"
          :loading="saving"
          size="sm"
          :variant="mayPublish ? 'outline' : 'solid'"
          data-testid="website-editor-save"
          @click="save"
        />
        <UButton
          v-if="mayPublish && !showing"
          :label="publishLabel"
          :icon="upToDate ? 'i-lucide-check' : 'i-lucide-globe'"
          :loading="publishing"
          :disabled="upToDate"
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
            :title="t(isComponent ? 'website.editor.componentConflict.title' : 'website.editor.conflict.title')"
            :description="t(isComponent ? 'website.editor.componentConflict.description' : 'website.editor.conflict.description')"
            :actions="[{ label: t(isComponent ? 'website.editor.componentConflict.reload' : 'website.editor.conflict.reload'), color: 'warning', variant: 'solid', onClick: reload }]"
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
            <aside :aria-label="t('website.editor.structure.title')" class="relative shrink-0 border-e border-default" :style="{ width: `${structureWidth.width.value}px` }">
              <PanelResize
                side="start"
                :label="t('website.editor.resizeStructure')"
                :width="structureWidth.width.value"
                :min="structureWidth.min"
                :max="structureWidth.max"
                :fallback="structureWidth.fallback"
                @resize="structureWidth.resize"
              />
              <div class="flex h-full flex-col">
                <div class="flex items-center gap-1 border-b border-default px-2 py-1">
                  <UButton icon="i-lucide-chevrons-up-down" color="neutral" variant="ghost" size="xs" :aria-label="t('website.editor.structure.unfoldAll')" :title="t('website.editor.structure.unfoldAll')" data-testid="website-structure-unfold-all" @click="foldAll(false)" />
                  <UButton icon="i-lucide-chevrons-down-up" color="neutral" variant="ghost" size="xs" :aria-label="t('website.editor.structure.foldAll')" :title="t('website.editor.structure.foldAll')" data-testid="website-structure-fold-all" @click="foldAll(true)" />
                  <UPopover v-if="editable">
                    <UButton icon="i-lucide-circle-help" color="neutral" variant="ghost" size="xs" class="ms-auto" :aria-label="t('website.editor.structure.help')" :title="t('website.editor.structure.help')" />
                    <template #content>
                      <p class="max-w-72 p-3 text-xs">
                        {{ t('website.editor.structure.keys') }}
                      </p>
                    </template>
                  </UPopover>
                </div>
                <div class="min-h-0 flex-1 overflow-y-auto">
                  <StructurePanel
                    :rows="rows"
                    :labels="labels"
                    :selected="selected"
                    :collapsed="collapsed"
                    :editable="editable"
                    :allowed="allowed"
                    :menu="elementMenu"
                    @select="onSelect"
                    @fold="fold"
                    @drop="onDrop"
                  />
                </div>
              </div>
            </aside>
            <!-- At a breakpoint's width the canvas keeps it, scrolling sideways when the screen is narrower. -->
            <!-- Focusable, so a keyboard scrolls it too when a breakpoint is wider than the screen. -->
            <div ref="canvasRegion" class="flex min-w-0 flex-1 flex-col overflow-auto bg-muted p-4" tabindex="0" role="region" :aria-label="t('website.editor.canvas')">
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
              <UContextMenu :items="elementMenu" :disabled="!elementMenu.length">
                <div ref="canvasMenu" class="pointer-events-none fixed top-0 left-0 size-0" aria-hidden="true" data-testid="website-canvas-menu" />
              </UContextMenu>
            </div>
            <aside
              v-if="sheetOpen && entry"
              :aria-label="sheetOpen === 'history' ? t('website.history.title') : t('website.a11y.title')"
              class="relative shrink-0 border-s border-default"
              :style="{ width: `${settingsWidth.width.value}px` }"
            >
              <PanelResize
                side="end"
                :label="t('website.editor.resizeSettings')"
                :width="settingsWidth.width.value"
                :min="settingsWidth.min"
                :max="settingsWidth.max"
                :fallback="settingsWidth.fallback"
                @resize="settingsWidth.resize"
              />
              <div class="h-full overflow-y-auto">
                <div class="flex items-center justify-between border-b border-default px-4 py-2">
                  <h2 class="text-sm font-medium">
                    {{ sheetOpen === 'history' ? t('website.history.title') : t('website.a11y.title') }}
                  </h2>
                  <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.closePanel')" :title="t('website.editor.closePanel')" @click="sheetOpen = null" />
                </div>
                <HistoryPanel
                  v-if="sheetOpen === 'history'"
                  :page-id="id"
                  :collection="collection"
                  :current="saved"
                  :latest-version-id="entry.meta.latestVersionId"
                  :locale="locale"
                  :unsaved="dirty"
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
                  :part="isPart"
                  :tree="draft"
                  :refusal="refusal"
                  :published="published"
                  @select="(nodeId: string) => select([nodeId])"
                />
              </div>
            </aside>
            <aside v-else :aria-label="t('website.editor.settings.title')" class="relative shrink-0 border-s border-default" :style="{ width: `${settingsWidth.width.value}px` }">
              <PanelResize
                side="end"
                :label="t('website.editor.resizeSettings')"
                :width="settingsWidth.width.value"
                :min="settingsWidth.min"
                :max="settingsWidth.max"
                :fallback="settingsWidth.fallback"
                @resize="settingsWidth.resize"
              />
              <div class="h-full overflow-y-auto">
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
                  :island="currentIsland"
                  @styles="changeStyles"
                  @classes="changeClasses"
                  @holding="(settings: MediaCondition[]) => holding = settings"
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
                  :breakpoints="sheet.breakpoints"
                  :base="sheet.base"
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
                  :parent-tag="currentParentTag"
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
              </div>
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
      <UModal v-model:open="duplicateOpen" :title="t('website.editor.duplicatePage')" :description="t('website.editor.duplicatePageHelp')">
        <template #body>
          <form class="flex flex-col gap-4" @submit.prevent="duplicatePage">
            <UFormField :label="t('website.editor.duplicateTitle')" required>
              <UInput v-model="duplicateTitle" class="w-full" autofocus data-testid="website-duplicate-title" />
            </UFormField>
            <UFormField :label="t('website.editor.duplicateSlug')" :help="t('website.editor.duplicateSlugHelp')">
              <UInput v-model="duplicateSlug" class="w-full font-mono" data-testid="website-duplicate-slug" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton :label="t('website.common.cancel')" color="neutral" variant="ghost" @click="duplicateOpen = false" />
              <UButton type="submit" :label="t('website.editor.duplicatePage')" :loading="duplicating" :disabled="!duplicateTitle.trim()" data-testid="website-duplicate-submit" />
            </div>
          </form>
        </template>
      </UModal>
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
