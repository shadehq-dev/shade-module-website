<script setup lang="ts">
import { rowIcon, type MenuItem, type OutlineRow } from './editor'

/**
 * The website editor's structure panel (editor plan C2, C3, C4): the page's elements and texts as a tree, in page order,
 * with an If's and an Each's lists as rows of their own (selecting one adds there; a drop on one goes in it). A
 * click selects one (Ctrl or Cmd adds or removes one, Shift a range); the chevron folds what an element holds away.
 * They are dragged to a new place: onto the top or bottom of a row (before or after it) or its middle (inside it, at
 * the end), only where the editor says a drop is allowed (`allowed`, the tree's nesting rules). Moving, copying and the rest by
 * keyboard are the editor page's (its shortcuts), the tree's own keys too (Up, Down, Left, Right, Home, End).
 */
export type DropZone = 'before' | 'after' | 'inside'

const props = defineProps<{
  rows: OutlineRow[]
  /** Each node's name in the panel: what it is, and a few words of its text to tell it apart. */
  labels: Record<string, { label: string, summary?: string, locked?: boolean }>
  selected: ReadonlySet<string>
  collapsed: ReadonlySet<string>
  editable: boolean
  /** Whether node `id` may be dropped `zone` of row `target`. */
  allowed: (id: string, target: string, zone: DropZone) => boolean
  /** The element menu (the editor's `elementMenu`), for a right-click and each row's ⋮; none while read-only. */
  menu: MenuItem[][]
}>()

const emit = defineEmits<{
  select: [id: string, mode: 'only' | 'toggle' | 'range']
  fold: [id: string]
  drop: [id: string, target: string, zone: DropZone]
}>()

const { t } = useI18n()

const dragged = ref<string | null>(null)
const over = ref<{ id: string, zone: DropZone } | null>(null)

/** A menu acts on the selection: a row opened from that isn't selected becomes the selection first. */
function onContextMenu(row: OutlineRow) {
  if (row.type !== 'list' && !props.selected.has(row.id)) emit('select', row.id, 'only')
}

/** 0.75rem per level, with a thin line down each level so deep rows stay readable. */
const INDENT = 0.75
function indent(depth: number) {
  return {
    paddingInlineStart: `${0.5 + depth * INDENT}rem`,
    ...(depth
      ? {
          backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${INDENT / 2}rem, var(--ui-border) ${INDENT / 2}rem calc(${INDENT / 2}rem + 1px), transparent calc(${INDENT / 2}rem + 1px) ${INDENT}rem)`,
          backgroundSize: `${depth * INDENT}rem 100%`,
          backgroundPosition: '0.5rem 0',
          backgroundRepeat: 'no-repeat'
        }
      : {})
  }
}

function onClick(event: MouseEvent, id: string) {
  emit('select', id, event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'only')
}

function onDragStart(event: DragEvent, id: string) {
  dragged.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

/** Where on a row the pointer is: its top or bottom quarter, else its middle (inside, falling back to the nearer edge). */
function zoneAt(event: DragEvent, row: OutlineRow): DropZone | null {
  if (!dragged.value || dragged.value === row.id) return null
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const share = (event.clientY - box.top) / box.height
  const zones: DropZone[] = row.type === 'list' ? ['inside'] : share < 0.25 ? ['before'] : share > 0.75 ? ['after'] : ['inside', share < 0.5 ? 'before' : 'after']
  return zones.find(zone => props.allowed(dragged.value!, row.id, zone)) ?? null
}

function onDragOver(event: DragEvent, row: OutlineRow) {
  const zone = zoneAt(event, row)
  over.value = zone ? { id: row.id, zone } : null
  // Only a place the nesting rules allow takes the drop.
  if (zone) event.preventDefault()
}

function onDrop(event: DragEvent, row: OutlineRow) {
  event.preventDefault()
  const zone = zoneAt(event, row)
  if (dragged.value && zone) emit('drop', dragged.value, row.id, zone)
  onDragEnd()
}

function onDragEnd() {
  dragged.value = null
  over.value = null
}

const tree = useTemplateRef<HTMLElement>('tree')
const rowElements = useTemplateRef<HTMLElement[]>('row')
/**
 * Brings the (last) selected row into view: after a click on the canvas, a keyboard move or an undo. A move made in the
 * tree takes the focus along to the row (the WAI-ARIA tree pattern), so a screen reader says it and Tab stays in place.
 */
watch(() => [...props.selected].at(-1), async (id) => {
  if (!id) return
  const focused = !!tree.value?.contains(document.activeElement)
  await nextTick()
  const element = rowElements.value?.find(item => item.dataset.id === id)
  element?.scrollIntoView({ block: 'nearest' })
  if (focused) element?.focus()
})
</script>

<template>
  <div class="flex min-h-0 flex-col" data-testid="website-structure">
    <p v-if="!rows.length" class="p-4 text-sm text-muted">
      {{ t('website.editor.structure.empty') }}
    </p>
    <!-- Right-click a row: it is selected (unless it already is), and the element menu opens for the selection. -->
    <UContextMenu v-else :items="menu" :disabled="!menu.length">
      <ul ref="tree" role="tree" :aria-label="t('website.editor.structure.title')" :aria-multiselectable="true" class="flex flex-col py-2 text-sm">
        <li
          v-for="row in rows"
          :key="row.id"
          ref="row"
          role="treeitem"
          :data-id="row.id"
          :aria-level="row.depth + 1"
          :aria-selected="selected.has(row.id)"
          :aria-expanded="row.hasChildren ? !collapsed.has(row.id) : undefined"
          :tabindex="selected.has(row.id) || (!selected.size && row === rows[0]) ? 0 : -1"
          :draggable="editable && row.type !== 'list'"
          class="group flex cursor-pointer items-center gap-1 border-y-2 border-transparent py-1 pe-2 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
          :class="[
            selected.has(row.id) ? 'bg-primary/10 text-highlighted' : 'hover:bg-elevated',
            over?.id === row.id && over.zone === 'before' ? 'border-t-primary' : '',
            over?.id === row.id && over.zone === 'after' ? 'border-b-primary' : '',
            over?.id === row.id && over.zone === 'inside' ? 'ring-2 ring-primary ring-inset' : '',
            dragged === row.id ? 'opacity-50' : ''
          ]"
          :style="indent(row.depth)"
          @click="onClick($event, row.id)"
          @contextmenu="onContextMenu(row)"
          @dragstart="onDragStart($event, row.id)"
          @dragover="onDragOver($event, row)"
          @dragleave="over = over?.id === row.id ? null : over"
          @drop="onDrop($event, row)"
          @dragend="onDragEnd"
        >
          <UIcon :name="rowIcon(row.type)" class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span class="max-w-3/5 shrink-0 truncate" :class="row.type === 'list' ? 'text-xs text-muted' : 'font-medium'">{{ labels[row.id]?.label ?? row.type }}</span>
          <span v-if="labels[row.id]?.summary" class="min-w-0 truncate text-xs text-muted">{{ labels[row.id]!.summary }}</span>
          <UIcon v-if="labels[row.id]?.locked" name="i-lucide-lock" class="size-3.5 shrink-0 text-muted" :aria-label="t('website.locks.locked')" />
          <!-- The row's own menu (the same as a right-click), shown on hover or when selected; then its fold arrow. -->
          <UDropdownMenu v-if="menu.length && row.type !== 'list'" :items="menu" :content="{ align: 'end' }">
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              class="ms-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              :class="selected.has(row.id) ? 'opacity-100' : ''"
              :aria-label="t('website.editor.menu.open', { name: labels[row.id]?.label ?? row.type })"
              :title="t('website.editor.menu.open', { name: labels[row.id]?.label ?? row.type })"
              tabindex="-1"
              @pointerdown="onContextMenu(row)"
              @click.stop
            />
          </UDropdownMenu>
          <span v-else class="ms-auto" />
          <UButton
            v-if="row.hasChildren"
            :icon="collapsed.has(row.id) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="collapsed.has(row.id) ? t('website.editor.structure.unfold') : t('website.editor.structure.fold')"
            :title="collapsed.has(row.id) ? t('website.editor.structure.unfold') : t('website.editor.structure.fold')"
            tabindex="-1"
            @click.stop="emit('fold', row.id)"
          />
          <span v-else class="inline-block w-6 shrink-0" />
        </li>
      </ul>
    </UContextMenu>
  </div>
</template>
