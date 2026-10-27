<script setup lang="ts">
import { findNode, type NodeTree, type TreeNode } from '@shadestack/tree'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, type BridgePayload, type EditorToCanvasMessage, type PreviewLink } from '@shadestack/plugin-sdk/shared'
import { PAGES } from '../shared/collections'

/**
 * The website editor's canvas (editor plan C1, decision 0021): a page's draft on the site's own edit route, in an
 * iframe, at the width of each of the site's breakpoints and in each colour mode. A click on the page selects its node;
 * the bar above shows where it stands in the page. The editor owns the tree and sends it to the canvas (and, from C2
 * on, each change as a patch); nothing here saves yet: pages are still changed in their form. For those who may read
 * pages; the canvas link needs the Preview address.
 */
const { t } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))

interface PageEntry { id: string, data: { title?: string, content?: NodeTree } }
interface Breakpoint { id: string, label: string, width: number }
interface Styles { base: 'desktop-first' | 'mobile-first', breakpoints: Breakpoint[], variables: { modes: string[] }[] }

const { data: entry, error: entryError } = await useFetch<PageEntry>(() => `/api/collections/${PAGES}/${id.value}`)
const { data: styles } = await useFetch<Styles>('/api/plugins/website/styles', { default: () => ({ base: 'desktop-first' as const, breakpoints: [], variables: [] }) })

useSeoMeta({ title: () => t('website.editor.title', { page: entry.value?.data.title || t('website.editor.untitled') }) })

const tree = computed<NodeTree | null>(() => entry.value?.data.content ?? null)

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
/** The draft's revision: the canvas says which one it shows. */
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

// ─── selection ───────────────────────────────────────────────────────────────────────────────────

const selectedId = ref<string | null>(null)

/** What a node is called in the bar: its tag, its component, or its kind. */
function labelOf(node: TreeNode): string {
  if (node.type === 'element') return `<${node.tag}>`
  if (node.type === 'component') return node.component
  return t(`website.editor.kinds.${node.type}`)
}

/** The selected node and the nodes it stands in, outermost first. */
const path = computed(() => {
  if (!tree.value || !selectedId.value) return []
  const found = findNode(tree.value, selectedId.value)
  if (!found) return []
  return [...found.ancestors.map(step => step.node), found.node].map(node => ({ id: node.id, label: labelOf(node) }))
})

function select(nodeId: string | null) {
  selectedId.value = nodeId
  const label = path.value.at(-1)?.label
  send({ type: 'select', id: nodeId, ...(label ? { label } : {}) })
  if (nodeId) send({ type: 'scroll-to', id: nodeId })
}

function sendMode() {
  send({ type: 'mode', mode: mode.value === 'visitor' ? null : mode.value })
}
watch(mode, sendMode)

useEventListener(window, 'message', (event: MessageEvent) => {
  if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== frame.value?.contentWindow) return
  const parsed = CanvasToEditorMessage.safeParse(event.data)
  if (!parsed.success) return
  const message = parsed.data
  switch (message.type) {
    case 'ready':
    case 'resync':
      renderError.value = null
      if (tree.value) send({ type: 'tree', tree: tree.value, revision: revision.value })
      if (message.type === 'ready') {
        sendMode()
        if (selectedId.value) send({ type: 'select', id: selectedId.value, label: path.value.at(-1)?.label })
      }
      break
    case 'select':
      selectedId.value = message.id
      send({ type: 'select', id: message.id, ...(path.value.at(-1) ? { label: path.value.at(-1)!.label } : {}) })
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

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') select(null)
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
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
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
            v-if="renderError"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="renderError"
            class="rounded-none"
          />
          <div class="flex min-h-0 flex-1 justify-center overflow-auto bg-muted p-4">
            <iframe
              v-if="link"
              ref="frame"
              :src="link.url"
              :title="t('website.editor.canvas')"
              :style="frameWidth ? { width: `${frameWidth}px` } : undefined"
              class="h-full w-full max-w-full shrink-0 rounded-md bg-white shadow-sm ring ring-default"
              data-testid="website-canvas"
            />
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
                @click="select(step.id)"
              />
            </template>
          </nav>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
