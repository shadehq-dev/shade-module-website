<script setup lang="ts">
import type { Paginated } from '@shadestack/plugin-sdk/shared'
import type { Build } from '../shared/builds'
import { onItsWay, STATE_STYLE, stateOf } from './build-state'

/**
 * The site on the dashboard (decision 0013; the sidebar's build status before): whether it is up to date, and "Rebuild
 * now". "Site up to date" only once the builder reported a successful build (the site runner does); a build that was
 * sent but not reported shows "Sent to the builder", and a failed build "Build failed". While one is on its way it is
 * read again every 10 seconds.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()

const builds = ref<Build[]>([])
const latest = computed(() => builds.value[0] ?? null)
const busy = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function load() {
  try {
    builds.value = (await $fetch<Paginated<Build>>('/api/plugins/website/builds', { query: { perPage: 1 } })).items
  } catch {
    // The status is a convenience: keep the last known one.
  }
  if (timer) clearTimeout(timer)
  if (onItsWay(latest.value)) timer = setTimeout(() => void load(), 10_000)
}

onMounted(() => void load())
onBeforeUnmount(() => timer && clearTimeout(timer))

const status = computed(() => {
  if (!latest.value) return { label: t('website.buildState.none'), class: 'text-muted', icon: 'i-lucide-circle-dashed' }
  const state = stateOf(latest.value)
  return { label: t(`website.buildState.${state}`), ...STATE_STYLE[state] }
})

async function rebuildNow() {
  busy.value = true
  try {
    await $fetch('/api/plugins/website/builds', { method: 'POST' })
    toast.add({ title: t('website.buildState.requested'), color: 'success' })
    await load()
  } catch (error) {
    toast.add({ title: t('website.buildState.requestFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-3 text-sm" data-testid="website-build-status">
    <div class="flex items-center gap-2">
      <UIcon :name="status.icon" class="size-4 shrink-0" :class="[status.class, latest?.status === 'pending' && 'animate-spin']" />
      <span class="flex-1">{{ status.label }}</span>
      <span v-if="latest" class="text-xs text-dimmed">{{ timeAgo(latest.createdAt) }}</span>
    </div>
    <div class="flex flex-wrap gap-2">
      <UButton
        v-if="can('website.builds.trigger')"
        icon="i-lucide-rocket"
        size="sm"
        color="neutral"
        variant="outline"
        :loading="busy"
        :label="t('website.buildState.rebuildNow')"
        @click="rebuildNow"
      />
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        to="/plugins/website/builds"
        :label="t('website.buildState.log')"
      />
    </div>
  </div>
</template>
