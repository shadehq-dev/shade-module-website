<script setup lang="ts">
import { duplicateNode, findNode, insertNode, moveNode, removeNode, updateNode, type NodePatch, type NodeTree, type TreeNode } from '@shadestack/tree'
import { isVoid } from '@shadestack/tree/html'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, type BridgePayload, type CanvasOperation, type EditorToCanvasMessage, type PreviewLink } from '@shadestack/plugin-sdk/shared'
import { PAGES } from '../shared/collections'
import { childrenOf, clipboardText, History, insertOperation, moveOperation, moveTarget, nodesFromClipboard, outline, rangeOf, textOf, topSelected, updateOperation, withNewIds, type ElementKind, type MoveDirection, type NodePosition } from './editor'
import ElementPicker from './ElementPicker.vue'
import ElementSettings from './ElementSettings.vue'
import StructurePanel, { type DropZone } from './StructurePanel.vue'

/**
 * The website editor (editor plan C1 to C3, decision 0021): a page's draft on the site's own edit route, in an iframe,
 * at the width of each of the site's breakpoints and in each colour mode, beside the structure panel of its elements
 * and the settings of the selected one. A page is built from HTML elements and text (C3): they are added (the element
 * picker: inside the selected element when it may hold it, else after it), moved (dragged in the panel, or with Alt
 * and the arrow keys), copied, cut, pasted (as JSON on the clipboard, so between pages too), duplicated and removed, one
 * or several at a time, and changed in the settings panel (an element's tag and attributes, a text's words, in the
 * language chosen), with undo and redo; each change goes to the canvas as a patch, and Save makes a new draft version
 * (refused, and said so, when someone saved the page meanwhile). For those who may change pages; others see the page
 * and its structure. The canvas link needs the Preview address.
 */
const { t, te } = useI18n()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()
const id = computed(() => String(route.params.id ?? ''))
const editable = computed(() => can(`collections.${PAGES}.update`))
const { languages, codes, load: loadLanguages, nameOf } = useLanguages()
await loadLanguages().catch(() => null)
/** The site's default language: new text is written in it, as every text needs it. */
const defaultLocale = computed(() => languages.value?.default ?? 'nl')
/** The language the settings panel edits text in. */
const locale = ref(defaultLocale.value)
const localeItems = computed(() => codes.value.map(code => ({ label: nameOf(code), value: code })))

interface PageEntry { id: string, data: Record<string, unknown> & { title?: string, content?: NodeTree }, meta: { latestVersionId: string | null } }
interface Breakpoint { id: string, label: string, width: number }
interface Styles { base: 'desktop-first' | 'mobile-first', breakpoints: Breakpoint[], variables: { modes: string[] }[] }

const { data: entry, error: entryError, refresh: refreshEntry } = await useFetch<PageEntry>(() => `/api/collections/${PAGES}/${id.value}`)
const { data: styles } = await useFetch<Styles>('/api/plugins/website/styles', { default: () => ({ base: 'desktop-first' as const, breakpoints: [], variables: [] }) })

useSeoMeta({ title: () => t('website.editor.title', { page: entry.value?.data.title || t('website.editor.untitled') }) })

const EMPTY: NodeTree = { version: 2, nodes: [] }
/** The tree as last saved (or read), and the editor's draft of it. */
const saved = shallowRef<NodeTree>(entry.value?.data.content ?? EMPTY)
const draft = shallowRef<NodeTree>(saved.value)
const dirty = computed(() => draft.value !== saved.value)
useUnsavedGuard(dirty)

// ─── the viewport: the site's breakpoints, and its colour modes ─────────────────────────────────

/** Full width, then each breakpoint at its width, widest first. */
const viewports = computed(() => [
  { id: 'full', label: t('website.editor.fullWidth'), width: null as number | null },
  ...[...styles.value.breakpoints].sort((a, b) => b.width - a.width).map(point => ({ id: point.id, label: `${point.label} · ${point.width}px`, width: point.width }))
])
const viewport = ref('full')
const frameWidth = computed(() => viewports.value.find(item => item.id === viewport.value)?.width ?? null)

/** A mode switch only when the site's variables have a dark mode: the visitor's own, light or dark. */
const hasDark = computed(() => styles.value.variables.some(collection => collection.modes.includes('dark')))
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
    return await $fetch<PreviewLink>(`/api/plugins/website/pages/${id.value}/canvas`, { method: 'POST' })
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
  else send({ type: 'tree', tree: draft.value, revision: revision.value })
}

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

// ─── the structure and the selection ─────────────────────────────────────────────────────────────

const collapsed = ref<Set<string>>(new Set())
const rows = computed(() => outline(draft.value, collapsed.value))
const selected = ref<Set<string>>(new Set())
/** Where a Shift click's range starts. */
let anchor: string | null = null

/** An element's name in the panel: what it is (`website.editor.tags.<tag>`), else its tag. */
const tagLabel = (tag: string) => (te(`website.editor.tags.${tag}`) ? t(`website.editor.tags.${tag}`) : `<${tag}>`)

const labels = computed(() => Object.fromEntries(rows.value.map((row) => {
  const node = findNode(draft.value, row.id)?.node
  const summary = node ? textOf(node, locale.value) : ''
  return [row.id, { label: row.type === 'text' ? t('website.editor.elements.text') : tagLabel(row.type), ...(summary ? { summary } : {}) }]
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

/** Selects `ids` here and on the canvas (the last one outlined there). */
function select(ids: string[]) {
  selected.value = new Set(ids)
  const last = ids.at(-1) ?? null
  if (ids.length === 1) anchor = last
  send({ type: 'select', id: last, ...(last && labels.value[last] ? { label: labels.value[last]!.label } : {}) })
  if (last) send({ type: 'scroll-to', id: last })
}

function onSelect(rowId: string, how: 'only' | 'toggle' | 'range') {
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

const history = new History()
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
}

/** Makes a change: kept for undo, sent to the canvas. What the page's rules refuse is said, and changes nothing. */
function change(run: (tree: NodeTree) => Change): boolean {
  if (!editable.value) return false
  const before = draft.value
  let result: Change
  try {
    result = run(before)
  } catch (error) {
    toast.add({ title: t('website.editor.cannotDoThat'), description: error instanceof Error ? error.message : String(error), color: 'warning' })
    return false
  }
  if (result.tree === before) return false
  history.record(before)
  steps.value++
  draft.value = result.tree
  sendChange(result.operations)
  if (result.select) select(result.select)
  return true
}

function undo() {
  const previous = history.undo(draft.value)
  if (!previous) return
  steps.value++
  draft.value = previous
  selected.value = new Set([...selected.value].filter(selectedId => findNode(previous, selectedId)))
  sendChange(null)
}

function redo() {
  const next = history.redo(draft.value)
  if (!next) return
  steps.value++
  draft.value = next
  selected.value = new Set([...selected.value].filter(selectedId => findNode(next, selectedId)))
  sendChange(null)
}

/**
 * Where `nodes` go: inside the last selected element, at its end, when it may hold them (a section takes a heading);
 * else right after it (a heading after a heading); with nothing selected, at the end of the page. Null when the
 * nesting rules allow neither.
 */
function placeFor(tree: NodeTree, nodes: readonly unknown[]): NodePosition | null {
  const last = topSelected(tree, selected.value).at(-1)
  const found = last ? findNode(tree, last) : null
  const fits = (position: NodePosition) => {
    try {
      nodes.reduce<NodeTree>((next, node, offset) => insertNode(next, withNewIds(node) as TreeNode, { ...position, index: position.index + offset }), tree)
      return true
    } catch {
      return false
    }
  }
  const candidates: NodePosition[] = !found
    ? [{ parentId: null, index: tree.nodes.length }]
    : [
        ...(found.node.type === 'element' && !isVoid(found.node.tag) ? [{ parentId: found.node.id, index: childrenOf(found.node).length }] : []),
        { parentId: found.parentId, index: found.index + 1 }
      ]
  return candidates.find(fits) ?? null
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
      next = insertNode(next, node, { ...position, index: position.index + offset })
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
      const result = duplicateNode(next, original)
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
    const next = moveNode(tree, nodeId, position)
    return { tree: next, operations: [moveOperation(next, nodeId)], select: [nodeId] }
  })
}

function moveSelected(direction: MoveDirection) {
  const ids = topSelected(draft.value, selected.value)
  if (ids.length !== 1) return
  const position = moveTarget(draft.value, ids[0]!, direction)
  if (position) move(ids[0]!, position)
}

/** A change from the settings panel to the selected node. */
function update(patch: NodePatch) {
  const target = current.value?.id
  if (!target) return
  change((tree) => {
    const next = updateNode(tree, target, patch)
    return { tree: next, operations: [updateOperation(next, target)] }
  })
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
/** A new element of `kind`, its text in the default language. */
const created = (kind: ElementKind) => kind.create(defaultLocale.value, t(`website.editor.words.${kind.kind}`))
/** Offered when there is a place for it. */
const pickable = (kind: ElementKind) => placeFor(draft.value, [created(kind)]) !== null

function onPick(kind: ElementKind) {
  insertAll([created(kind)])
}

// ─── dragging in the panel ───────────────────────────────────────────────────────────────────────

/** Where a drop `zone` of row `target` puts node `dragged`, as the move operation counts (after it left its place). */
function dropPosition(dragged: string, target: string, zone: DropZone): NodePosition | null {
  const row = outline(draft.value).find(item => item.id === target)
  const from = findNode(draft.value, dragged)
  if (!row || !from) return null
  if (zone === 'inside') return { parentId: row.id, index: childrenOf(findNode(draft.value, row.id)!.node).length }
  const index = zone === 'before' ? row.index : row.index + 1
  // Leaving a place before it in the same list moves it one up.
  return { parentId: row.parentId, index: from.parentId === row.parentId && from.index < index ? index - 1 : index }
}

/** Whether the nesting rules let `dragged` stand there (never inside itself): the move is tried, and kept only if it may. */
function allowed(dragged: string, target: string, zone: DropZone): boolean {
  if (!editable.value) return false
  const position = dropPosition(dragged, target, zone)
  if (!position) return false
  try {
    moveNode(draft.value, dragged, position)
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

async function save() {
  if (!editable.value || !dirty.value || saving.value || !entry.value) return
  saving.value = true
  try {
    const result = await $fetch<PageEntry>(`/api/collections/${PAGES}/${id.value}`, {
      method: 'PUT',
      body: { data: { ...entry.value.data, content: draft.value }, baseVersionId: entry.value.meta.latestVersionId }
    })
    entry.value = result
    // What the server stored is the saved tree; the canvas shows it.
    saved.value = draft.value = result.data.content ?? EMPTY
    sendChange(null)
    toast.add({ title: t('website.editor.saved'), color: 'success' })
  } catch (error) {
    if (apiErrorOf(error)?.code === 'CONFLICT') conflict.value = true
    else toast.add({ title: t('website.editor.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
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
      send({ type: 'tree', tree: draft.value, revision: revision.value })
      if (message.type === 'ready') {
        sendMode()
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
  <UDashboardPanel id="website-editor" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar :title="entry?.data.title || t('website.editor.untitled')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-lucide-file-pen"
            :label="t('website.editor.openForm')"
            :to="`/collections/${PAGES}/${id}`"
          />
          <UButton
            v-if="editable"
            :label="t('website.common.save')"
            :disabled="!dirty"
            :loading="saving"
            data-testid="website-editor-save"
            @click="save"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <div v-if="editable" class="flex items-center gap-1">
            <UButton icon="i-lucide-plus" :label="t('website.editor.add')" size="sm" @click="pickerOpen = true" />
            <UButton icon="i-lucide-undo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.undo')" :disabled="!canUndo" @click="undo" />
            <UButton icon="i-lucide-redo-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.editor.redo')" :disabled="!canRedo" @click="redo" />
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
        </template>
        <template #right>
          <USelect
            v-if="localeItems.length > 1"
            v-model="locale"
            :items="localeItems"
            :aria-label="t('website.editor.language')"
            size="sm"
            class="w-44"
          />
          <USelect
            v-if="hasDark"
            v-model="mode"
            :items="modeItems"
            :aria-label="t('website.editor.mode')"
            size="sm"
            class="w-44"
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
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
            <div class="min-w-0 flex-1 overflow-auto bg-muted p-4">
              <iframe
                v-if="link"
                ref="frame"
                :src="link.url"
                :title="t('website.editor.canvas')"
                :style="frameWidth ? { width: `${frameWidth}px` } : undefined"
                class="mx-auto block h-full rounded-md bg-white shadow-sm ring ring-default"
                :class="frameWidth ? '' : 'w-full'"
                data-testid="website-canvas"
              />
            </div>
            <aside :aria-label="t('website.editor.settings.title')" class="w-80 shrink-0 overflow-y-auto border-s border-default">
              <h2 class="border-b border-default px-4 py-3 text-sm font-medium">
                {{ current ? labels[current.id]?.label : t('website.editor.settings.title') }}
              </h2>
              <ElementSettings
                v-if="current"
                :key="current.id"
                :node="current"
                :locale="locale"
                :editable="editable"
                @change="update"
              />
              <p v-else class="p-4 text-sm text-muted">
                {{ selected.size > 1 ? t('website.editor.settings.several') : t('website.editor.settings.nothing') }}
              </p>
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
      <ElementPicker v-model:open="pickerOpen" :allowed="pickable" @pick="onPick" />
    </template>
  </UDashboardPanel>
</template>
