<script setup lang="ts">
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import { CreateRedirectInput, type Redirect } from '../shared/redirects'

/** A cell of the table: its row's redirect. */
type Cell = { row: { original: Redirect } }

/**
 * The site's redirects (decision 0013): old paths that send visitors elsewhere. Moved pages add theirs when
 * published; editors add, edit and remove others here. Editing saves the same From path again, which replaces it. A
 * target without a published page is flagged, not removed. Changes rebuild the site.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('website.redirects.title') })

const UButton = resolveComponent('UButton')
const UBadge = resolveComponent('UBadge')
const UTooltip = resolveComponent('UTooltip')
const RelativeTime = resolveComponent('RelativeTime')

const search = ref('')
const { list: data, page, error, refresh } = useApiList<Redirect>('/api/plugins/website/redirects', { query: () => ({ search: search.value }), perPage: 50 })

const createOpen = ref(false)
/** The redirect being edited (its From path stays), or null for a new one. */
const editing = ref<Redirect | null>(null)
const state = reactive<{ from?: string, to?: string, status: 301 | 302, note?: string }>({ status: 301 })

function openNew() {
  editing.value = null
  Object.assign(state, { from: undefined, to: undefined, status: 301, note: undefined })
  createOpen.value = true
}

function openEdit(redirect: Redirect) {
  editing.value = redirect
  Object.assign(state, { from: redirect.from, to: redirect.to, status: redirect.status, note: redirect.note ?? undefined })
  createOpen.value = true
}
const statuses = computed(() => [
  { label: t('website.redirects.status.301'), value: 301 },
  { label: t('website.redirects.status.302'), value: 302 }
])

async function onCreate(event: { data: CreateRedirectInput }) {
  try {
    await $fetch('/api/plugins/website/redirects', { method: 'POST', body: event.data })
    createOpen.value = false
    Object.assign(state, { from: undefined, to: undefined, status: 301, note: undefined })
    toast.add({ title: t('website.redirects.saved'), description: t('website.redirects.siteWillRebuild'), color: 'success' })
    await refresh()
  } catch (failure) {
    toast.add({ title: t('website.redirects.saveFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

async function remove(redirect: Redirect) {
  const ok = await confirm({ title: t('website.redirects.removeTitle', { from: redirect.from }), description: t('website.redirects.removeDescription'), confirmLabel: t('website.common.remove'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/plugins/website/redirects/${redirect.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('website.redirects.removed', { from: redirect.from }), description: t('website.redirects.siteWillRebuild'), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('website.redirects.removeFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}

const columns = computed(() => [
  { accessorKey: 'from', header: t('website.redirects.columns.from'), cell: ({ row }: Cell) => h('code', row.original.from) },
  {
    accessorKey: 'to',
    header: t('website.redirects.columns.to'),
    cell: ({ row }: Cell) => h('div', { class: 'flex items-center gap-2' }, [
      h('code', row.original.to),
      row.original.targetOffline
        ? h(UTooltip, { text: t('website.redirects.offlineHelp') }, () => h(UBadge, { color: 'warning', variant: 'subtle', icon: 'i-lucide-triangle-alert' }, () => t('website.redirects.offline')))
        : null
    ])
  },
  { accessorKey: 'status', header: t('website.redirects.columns.status'), cell: ({ row }: Cell) => h(UBadge, { variant: 'subtle', color: 'neutral' }, () => t(`website.redirects.status.${row.original.status}`)) },
  { accessorKey: 'source', header: t('website.redirects.columns.source'), cell: ({ row }: Cell) => t(`website.redirects.source.${row.original.source}`) },
  { accessorKey: 'note', header: t('website.redirects.columns.note'), cell: ({ row }: Cell) => h('span', { class: 'text-muted' }, row.original.note ?? '') },
  { accessorKey: 'createdAt', header: t('website.redirects.columns.created'), cell: ({ row }: Cell) => h(RelativeTime, { value: row.original.createdAt }) },
  {
    id: 'actions',
    cell: ({ row }: Cell) => can('website.redirects.manage')
      ? h('div', { class: 'flex justify-end gap-1' }, [
          h(UButton, {
            'icon': 'i-lucide-pencil',
            'color': 'neutral',
            'variant': 'ghost',
            'size': 'sm',
            'aria-label': t('website.redirects.editLabel', { from: row.original.from }),
            'onClick': () => openEdit(row.original)
          }),
          h(UButton, {
            'icon': 'i-lucide-trash',
            'color': 'neutral',
            'variant': 'ghost',
            'size': 'sm',
            'aria-label': t('website.redirects.removeLabel', { from: row.original.from }),
            'onClick': () => remove(row.original)
          })
        ])
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="website-redirects">
    <template #header>
      <UDashboardNavbar :title="t('website.redirects.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('website.redirects.manage')"
            icon="i-lucide-plus"
            :label="t('website.redirects.new')"
            @click="openNew"
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            :placeholder="t('website.redirects.search')"
            :aria-label="t('website.redirects.search')"
            class="w-full sm:w-72"
          />
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('website.redirects.intro') }}
      </p>
      <UAlert v-if="error" color="error" variant="subtle" :description="apiErrorMessage(error)" />
      <UTable v-else :data="data.items" :columns="columns">
        <template #empty>
          <UEmpty
            icon="i-lucide-signpost"
            :title="search ? t('website.redirects.noMatches', { query: search }) : t('website.redirects.empty')"
            variant="naked"
            :actions="search ? [{ label: t('website.redirects.clearSearch'), color: 'neutral', variant: 'outline', onClick: () => { search = '' } }] : undefined"
          />
        </template>
      </UTable>
      <UPagination
        v-if="data.total > data.perPage"
        v-model:page="page"
        :total="data.total"
        :items-per-page="data.perPage"
        class="self-center"
      />

      <UModal v-model:open="createOpen" :title="editing ? t('website.redirects.editTitle', { from: editing.from }) : t('website.redirects.new')">
        <template #body>
          <UForm
            :validate-on="['input', 'change']"
            :schema="CreateRedirectInput"
            :state="state"
            class="flex flex-col gap-4"
            @submit="onCreate"
          >
            <UFormField
              :label="t('website.redirects.columns.from')"
              name="from"
              required
              :help="t('website.redirects.fromHelp')"
            >
              <UInput
                v-model="state.from"
                :placeholder="t('website.redirects.fromPlaceholder')"
                class="w-full font-mono"
                :disabled="!!editing"
              />
            </UFormField>
            <UFormField
              :label="t('website.redirects.columns.to')"
              name="to"
              required
              :help="t('website.redirects.toHelp')"
            >
              <UInput v-model="state.to" :placeholder="t('website.redirects.toPlaceholder')" class="w-full font-mono" />
            </UFormField>
            <UFormField :label="t('website.redirects.columns.status')" name="status">
              <USelect
                v-model="state.status"
                :items="statuses"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('website.redirects.columns.note')" name="note" :help="t('website.redirects.noteHelp')">
              <UInput v-model="state.note" class="w-full" />
            </UFormField>
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('website.common.cancel')"
                @click="createOpen = false"
              />
              <UButton type="submit" :label="t('website.common.save')" />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
