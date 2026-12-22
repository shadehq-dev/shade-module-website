<script setup lang="ts">
import type { PageSummary } from '../shared/pages'

/**
 * The website's pages on the dashboard (decision website:0001; the dashboard's own lists before): pages waiting to be published,
 * and the recently edited ones, each opening in the entry form until the website editor comes (editor plan C1).
 */
const { t } = useI18n()
const can = useCan()

const { data, status } = await useFetch<{ pending: PageSummary[], recent: PageSummary[] }>('/api/packages/website/pages/overview', {
  default: () => ({ pending: [], recent: [] })
})
const editorOf = (id: string) => `/collections/website-pages/${id}`
</script>

<template>
  <div class="grid gap-6" :class="{ 'lg:grid-cols-2': data.pending.length }" data-testid="website-pages-widget">
    <!-- Nothing waiting: one line, and the recently edited pages get the width (dashboard polish, 2026-11-14). -->
    <p v-if="!data.pending.length && status !== 'pending'" class="flex items-center gap-2 text-sm text-muted" data-testid="website-pages-all-live">
      <UIcon name="i-lucide-circle-check" class="size-4 shrink-0 text-success" />
      {{ t('website.widgets.pendingEmpty') }}
    </p>
    <div v-else class="flex flex-col gap-2">
      <p class="font-medium text-highlighted">
        {{ t('website.widgets.pending') }}
      </p>
      <p class="text-sm text-muted">
        {{ t('website.widgets.pendingDescription', data.pending.length) }}
      </p>
      <ul v-if="data.pending.length" class="flex flex-col divide-y divide-default">
        <li v-for="page in data.pending" :key="page.id">
          <NuxtLink :to="editorOf(page.id)" class="flex items-center gap-3 py-2 hover:text-highlighted">
            <UIcon name="i-lucide-file-pen" class="size-4 shrink-0 text-warning" />
            <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || t('website.common.untitled') }}</span>
            <UBadge :color="page.status === 'published' ? 'warning' : 'neutral'" variant="subtle" :label="page.status === 'published' ? t('website.widgets.changes') : t('website.widgets.draft')" />
            <span class="shrink-0 whitespace-nowrap text-xs text-muted"><RelativeTime :value="page.updatedAt" /></span>
          </NuxtLink>
        </li>
      </ul>
      <USkeleton v-else-if="status === 'pending'" class="h-16 w-full" />
    </div>

    <div class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-2">
        <p class="font-medium text-highlighted">
          {{ t('website.widgets.recent') }}
        </p>
        <UButton
          v-if="can('collections.website-pages.create')"
          icon="i-lucide-file-plus"
          size="sm"
          color="neutral"
          variant="outline"
          to="/collections/website-pages/new"
          :label="t('website.widgets.newPage')"
        />
      </div>
      <ul v-if="data.recent.length" class="flex flex-col divide-y divide-default">
        <li v-for="page in data.recent" :key="page.id">
          <NuxtLink :to="editorOf(page.id)" class="flex items-center gap-3 py-2 hover:text-highlighted">
            <UIcon name="i-lucide-file-text" class="size-4 shrink-0 text-muted" />
            <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || t('website.common.untitled') }}</span>
            <span class="shrink-0 font-mono text-xs text-muted">/{{ page.slug }}</span>
            <span class="w-28 shrink-0 whitespace-nowrap text-right text-xs text-muted"><RelativeTime :value="page.updatedAt" /></span>
          </NuxtLink>
        </li>
      </ul>
      <USkeleton v-else-if="status === 'pending'" class="h-16 w-full" />
      <UEmpty
        v-else
        icon="i-lucide-file-text"
        :title="t('website.widgets.recentEmptyTitle')"
        :description="t('website.widgets.recentEmptyDescription')"
      />
    </div>
  </div>
</template>
