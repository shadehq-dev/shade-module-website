<script setup lang="ts">
import type { Paginated } from '@shadestack/plugin-sdk/shared'
import type { Deploy } from '../shared/deploys'
import { onItsWay, STATE_STYLE, stateOf } from './deploy-state'

/**
 * The site on the dashboard (decision 0013; the sidebar's deploy status before): whether it is up to date, and "Deploy
 * now". "Site up to date" only once the builder reported a successful build (the site runner does); a deploy that was
 * sent but not reported shows "Sent to the builder", and a failed build "Build failed". While one is on its way it is
 * read again every 10 seconds.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()

const deploys = ref<Deploy[]>([])
const latest = computed(() => deploys.value[0] ?? null)
const busy = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function load() {
  try {
    deploys.value = (await $fetch<Paginated<Deploy>>('/api/plugins/website/deploys', { query: { perPage: 1 } })).items
  } catch {
    // The status is a convenience: keep the last known one.
  }
  if (timer) clearTimeout(timer)
  if (onItsWay(latest.value)) timer = setTimeout(() => void load(), 10_000)
}

onMounted(() => void load())
onBeforeUnmount(() => timer && clearTimeout(timer))

const status = computed(() => {
  if (!latest.value) return { label: t('website.deployStatus.none'), class: 'text-muted', icon: 'i-lucide-circle-dashed' }
  const state = stateOf(latest.value)
  return { label: t(`website.deployStatus.${state}`), ...STATE_STYLE[state] }
})

async function deployNow() {
  busy.value = true
  try {
    await $fetch('/api/plugins/website/deploys', { method: 'POST' })
    toast.add({ title: t('website.deployStatus.requested'), color: 'success' })
    await load()
  } catch (error) {
    toast.add({ title: t('website.deployStatus.requestFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-3 text-sm" data-testid="website-deploy-status">
    <div class="flex items-center gap-2">
      <UIcon :name="status.icon" class="size-4 shrink-0" :class="[status.class, latest?.status === 'pending' && 'animate-spin']" />
      <span class="flex-1">{{ status.label }}</span>
      <span v-if="latest" class="text-xs text-dimmed">{{ timeAgo(latest.createdAt) }}</span>
    </div>
    <div class="flex flex-wrap gap-2">
      <UButton
        v-if="can('website.deploys.trigger')"
        icon="i-lucide-rocket"
        size="sm"
        color="neutral"
        variant="outline"
        :loading="busy"
        :label="t('website.deployStatus.deployNow')"
        @click="deployNow"
      />
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        to="/plugins/website/deploys"
        :label="t('website.deployStatus.log')"
      />
    </div>
  </div>
</template>
