<script setup lang="ts">
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import type { Build } from '../shared/builds'

/** A cell of the table: its row's build. */
type Cell = { row: { original: Build } }
import { onItsWay, STATE_STYLE, stateOf } from './build-state'

/**
 * The site's builds (decision 0013): every call of its build hook, newest first, why it was asked for and what the
 * builder reported back; "Rebuild now" for those who may, and "Clear cache now" beside it (SHADE decision 0017 point 11.8:
 * every cache in front of the site, the frontends, the API and media, at once). Read again every 10 seconds while the
 * latest is on its way.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('website.builds.title') })

const UBadge = resolveComponent('UBadge')
const RelativeTime = resolveComponent('RelativeTime')

const { list: data, page, refresh } = useApiList<Build>('/api/plugins/website/builds', { perPage: 25 })
let timer: ReturnType<typeof setTimeout> | undefined
function schedule() {
  if (timer) clearTimeout(timer)
  if (onItsWay(data.value.items[0])) timer = setTimeout(() => void refresh().then(schedule), 10_000)
}
onMounted(schedule)
onBeforeUnmount(() => timer && clearTimeout(timer))

const { busy: busy, run: rebuildNow } = useApiAction(async () => {
  await $fetch('/api/plugins/website/builds', { method: 'POST' })
  toast.add({ title: t('website.buildState.requested'), color: 'success' })
  await refresh()
  schedule()
}, { failed: 'website.buildState.requestFailed' })

const { busy: clearing, run: clearCache } = useApiAction(async () => {
  const { targets } = await $fetch<{ targets: number }>('/api/purge-targets/clear', { method: 'POST' })
  // With no CDN caches set nothing was cleared: say so, and where to add one.
  toast.add(targets
    ? { title: t('website.buildState.cacheCleared'), color: 'success' }
    : { title: t('website.buildState.noCaches'), description: t('website.buildState.noCachesHelp'), color: 'warning', actions: [{ label: t('website.buildState.openCaches'), to: '/settings#purge', color: 'neutral', variant: 'outline' }] })
}, { failed: 'website.buildState.clearFailed' })

const columns = computed(() => [
  {
    id: 'state',
    header: t('website.builds.title'),
    cell: ({ row }: Cell) => {
      const state = stateOf(row.original)
      return h(UBadge, { variant: 'subtle', color: 'neutral', icon: STATE_STYLE[state].icon, class: STATE_STYLE[state].class }, () => t(`website.buildState.${state}`))
    }
  },
  { id: 'reasons', header: t('website.builds.reasons'), cell: ({ row }: Cell) => h('span', { class: 'text-muted' }, row.original.reasons.join(', ')) },
  { id: 'error', cell: ({ row }: Cell) => h('span', { class: 'text-error text-xs' }, [row.original.error, row.original.buildError].filter((text): text is string => !!text).map(serverMessage).join(' · ')) },
  { accessorKey: 'createdAt', header: '', cell: ({ row }: Cell) => h(RelativeTime, { value: row.original.createdAt }) }
])
</script>

<template>
  <UDashboardPanel id="website-builds">
    <template #header>
      <UDashboardNavbar :title="t('website.builds.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('rebuild.trigger')"
            icon="i-lucide-eraser"
            color="neutral"
            variant="outline"
            :loading="clearing"
            :label="t('website.buildState.clearCache')"
            @click="clearCache"
          />
          <UButton
            v-if="can('website.builds.trigger')"
            icon="i-lucide-rocket"
            :loading="busy"
            :label="t('website.buildState.rebuildNow')"
            @click="rebuildNow"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p class="text-sm text-muted">
        {{ t('website.builds.intro') }}
      </p>
      <UTable :data="data.items" :columns="columns" data-testid="build-log">
        <template #empty>
          <UEmpty icon="i-lucide-rocket" :title="t('website.buildState.empty')" :description="t('website.buildState.emptyHelp')" variant="naked" :actions="[{ label: t('website.buildState.openPlugins'), to: '/plugins', color: 'neutral', variant: 'outline' }]" />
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
