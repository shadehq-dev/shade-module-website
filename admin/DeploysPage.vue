<script setup lang="ts">
import type { Paginated } from '@shadestack/plugin-sdk/shared'
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import type { Deploy } from '../shared/deploys'

/** A cell of the table: its row's deploy. */
type Cell = { row: { original: Deploy } }
import { onItsWay, STATE_STYLE, stateOf } from './deploy-state'

/**
 * The site's deploys (decision 0013): every call of its deploy webhook, newest first, why it was asked for and what the
 * builder reported back; "Deploy now" for those who may. Read again every 10 seconds while the latest is on its way.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('website.deploys.title') })

const UBadge = resolveComponent('UBadge')

const page = ref(1)
const { data, refresh } = await useFetch<Paginated<Deploy>>('/api/plugins/website/deploys', {
  query: { page, perPage: 25 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 25 })
})
let timer: ReturnType<typeof setTimeout> | undefined
function schedule() {
  if (timer) clearTimeout(timer)
  if (onItsWay(data.value.items[0])) timer = setTimeout(() => void refresh().then(schedule), 10_000)
}
onMounted(schedule)
onBeforeUnmount(() => timer && clearTimeout(timer))

const busy = ref(false)
async function deployNow() {
  busy.value = true
  try {
    await $fetch('/api/plugins/website/deploys', { method: 'POST' })
    toast.add({ title: t('website.deployStatus.requested'), color: 'success' })
    await refresh()
    schedule()
  } catch (error) {
    toast.add({ title: t('website.deployStatus.requestFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}

const columns = computed(() => [
  {
    id: 'state',
    header: t('website.deploys.title'),
    cell: ({ row }: Cell) => {
      const state = stateOf(row.original)
      return h(UBadge, { variant: 'subtle', color: 'neutral', icon: STATE_STYLE[state].icon, class: STATE_STYLE[state].class }, () => t(`website.deployStatus.${state}`))
    }
  },
  { id: 'reasons', header: t('website.deploys.reasons'), cell: ({ row }: Cell) => h('span', { class: 'text-muted' }, row.original.reasons.join(', ')) },
  { id: 'error', cell: ({ row }: Cell) => h('span', { class: 'text-error text-xs' }, [row.original.error, row.original.buildError].filter((text): text is string => !!text).map(serverMessage).join(' · ')) },
  { accessorKey: 'createdAt', header: '', cell: ({ row }: Cell) => timeAgo(row.original.createdAt) }
])
</script>

<template>
  <UDashboardPanel id="website-deploys">
    <template #header>
      <UDashboardNavbar :title="t('website.deploys.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('website.deploys.trigger')"
            icon="i-lucide-rocket"
            :loading="busy"
            :label="t('website.deployStatus.deployNow')"
            @click="deployNow"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('website.deploys.intro') }}
      </p>
      <UTable :data="data.items" :columns="columns" data-testid="deploy-log">
        <template #empty>
          <UEmpty icon="i-lucide-rocket" :title="t('website.deployStatus.empty')" />
        </template>
      </UTable>
      <UPagination
        v-if="data.total > data.perPage"
        v-model:page="page"
        :total="data.total"
        :items-per-page="data.perPage"
        class="self-center"
      />
    </template>
  </UDashboardPanel>
</template>
