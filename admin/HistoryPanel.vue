<script setup lang="ts">
import { summarizeChanges, type NodeTree, type TreeChange } from '@shadestack/tree'
import { PAGES } from '../shared/collections'

/**
 * A page's versions in the visual editor (editor plan C8): each save, newest first, with who saved it and when. Picking
 * one lists what changed from it to the draft, node by node (`summarizeChanges`), and outlines those nodes on the canvas
 * (`marks`); "Show on the page" puts that version on the canvas instead of the draft (`show`, null for the draft again);
 * "Restore" makes it the draft (`restored` after it), for those who may change the page. Styles and animations aren't
 * in versions: they are the site's.
 */
interface Props {
  pageId: string
  /** The page's collection, or the headers' and footers' (the site's header and footer as trees). */
  collection?: string
  /** The draft as saved, which a version is compared with. */
  current: NodeTree
  latestVersionId: string | null
  locale: string
  canRestore: boolean
  /** The editor holds changes that aren't saved: restoring drops them, and their undo history. */
  unsaved?: boolean
  /** The version shown on the canvas, or null for the draft. */
  showing: string | null
}
const props = withDefaults(defineProps<Props>(), { collection: PAGES })
const emit = defineEmits<{ show: [version: { id: string, tree: NodeTree } | null], marks: [ids: string[]], restored: [] }>()
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()

interface VersionSummary { id: string, note: string | null, authorName: string | null, createdAt: string, isPublished: boolean }
interface Version extends VersionSummary { data: { content?: NodeTree } }

const { data: versions, refresh } = useFetch<{ items: VersionSummary[] }>(() => `/api/collections/${props.collection}/${props.pageId}/versions`, { query: { perPage: 30 }, default: () => ({ items: [] }) })
watch(() => props.latestVersionId, () => void refresh())

const picked = ref<Version | null>(null)
const empty: NodeTree = { version: 2, nodes: [] }
const treeOf = (version: Version) => version.data.content ?? empty
const summary = computed<{ changes: TreeChange[], more: number }>(() => (picked.value ? summarizeChanges(treeOf(picked.value), props.current, props.locale) : { changes: [], more: 0 }))

/** What the canvas outlines: the nodes the shown tree has of those that changed. */
function sendMarks() {
  const shown = props.showing ? (kind: TreeChange['kind']) => kind !== 'added' : (kind: TreeChange['kind']) => kind !== 'removed'
  emit('marks', summary.value.changes.filter(change => shown(change.kind)).map(change => change.node.id))
}
watch([summary, () => props.showing], sendMarks)

async function pick(version: VersionSummary) {
  if (picked.value?.id === version.id) return
  if (props.showing) emit('show', null)
  try {
    picked.value = await $fetch<Version>(`/api/collections/${props.collection}/${props.pageId}/versions/${version.id}`)
  } catch (error) {
    toast.add({ title: t('website.history.cannotRead'), description: apiErrorMessage(error), color: 'error' })
  }
}

function toggleShown() {
  if (!picked.value) return
  emit('show', props.showing === picked.value.id ? null : { id: picked.value.id, tree: treeOf(picked.value) })
}

async function restore() {
  const version = picked.value
  if (!version || !await confirm({ title: t('website.history.restoreTitle'), description: props.unsaved ? t('website.history.restoreDescriptionUnsaved') : t('website.history.restoreDescription'), confirmLabel: t('website.history.restore'), danger: props.unsaved === true })) return
  try {
    await $fetch(`/api/collections/${props.collection}/${props.pageId}/versions/${version.id}/restore`, { method: 'POST', body: { baseVersionId: props.latestVersionId } })
    toast.add({ title: t('website.history.restored'), color: 'success' })
    picked.value = null
    emit('marks', [])
    emit('restored')
  } catch (error) {
    toast.add({ title: t('website.history.cannotRestore'), description: apiErrorMessage(error), color: 'error' })
  }
}

const kindColor = (change: TreeChange) => ({ added: 'success', removed: 'error', moved: 'neutral', changed: 'warning' } as const)[change.kind]
const nodeLabel = (change: TreeChange) => (change.node.type === 'element' ? `<${change.node.tag}>` : change.node.type === 'component' ? change.node.component ?? '' : t(`website.history.nodes.${change.node.type}`))
const fieldsOf = (change: TreeChange) => [...new Set((change.fields ?? []).map(field => field.split('.')[1] ?? field))].join(', ')
onBeforeUnmount(() => emit('marks', []))
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-history">
    <p class="text-xs text-muted">
      {{ t('website.history.help') }}
    </p>
    <ul class="flex flex-col gap-1">
      <li v-for="version in versions.items" :key="version.id">
        <button
          type="button"
          class="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-start text-sm hover:bg-elevated"
          :class="picked?.id === version.id ? 'bg-elevated ring ring-primary' : ''"
          :aria-pressed="picked?.id === version.id"
          :data-testid="`website-history-${version.id}`"
          @click="pick(version)"
        >
          <span class="font-medium">{{ version.note || t('website.history.saved') }}</span>
          <span class="text-xs text-muted">
            <RelativeTime :value="version.createdAt" /><template v-if="version.authorName"> · {{ version.authorName }}</template><template v-if="version.id === latestVersionId"> · {{ t('website.history.draft') }}</template><template v-if="version.isPublished"> · {{ t('website.history.live') }}</template>
          </span>
        </button>
      </li>
    </ul>
    <section v-if="picked" class="flex flex-col gap-2 border-t border-default pt-3" data-testid="website-history-changes">
      <h3 class="text-sm font-medium">
        {{ t('website.history.changesSince') }}
      </h3>
      <p v-if="!summary.changes.length" class="text-sm text-muted">
        {{ t('website.history.same') }}
      </p>
      <ul v-else class="flex flex-col gap-1.5">
        <li v-for="(change, index) in summary.changes" :key="`${change.kind}-${change.node.id}-${index}`" class="flex items-start gap-2 text-sm">
          <UBadge :color="kindColor(change)" variant="subtle" :label="t(`website.history.kinds.${change.kind}`)" class="shrink-0" />
          <span class="min-w-0">
            <span class="font-medium">{{ nodeLabel(change) }}</span>
            <span v-if="change.node.text" class="text-muted"> “{{ change.node.text }}”</span>
            <span v-if="change.kind === 'changed'" class="text-muted"> · {{ fieldsOf(change) }}</span>
          </span>
        </li>
      </ul>
      <p v-if="summary.more" class="text-xs text-muted">
        {{ t('website.history.more', { count: summary.more }) }}
      </p>
      <p class="text-xs text-muted">
        {{ t('website.history.styles') }}
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton
          :label="showing === picked.id ? t('website.history.backToDraft') : t('website.history.show')"
          icon="i-lucide-eye"
          color="neutral"
          variant="outline"
          size="sm"
          data-testid="website-history-show"
          @click="toggleShown"
        />
        <UButton
          v-if="canRestore && picked.id !== latestVersionId"
          :label="t('website.history.restore')"
          icon="i-lucide-history"
          size="sm"
          data-testid="website-history-restore"
          @click="restore"
        />
      </div>
    </section>
  </div>
</template>
