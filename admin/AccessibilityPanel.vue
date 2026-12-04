<script setup lang="ts">
/**
 * A page's accessibility (decisions website:0001, 0015), beside the page's form: the warnings of its last publish. Errors
 * never get this far: they stop the publish, and the refusal lists them. Read again when the entry changes (a publish).
 * A request that fails says so, with a retry: not read is not "not checked".
 */
// What an entry panel gets (the SDK's ModulePanelProps), spelled out: the SFC compiler reads props from this file.
const props = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object } }>()
const { t } = useI18n()

interface Warning {
  rule: string
  message: string
  nodeId?: string
}

const { data, refresh, error } = await useFetch<{ warnings: Warning[], checkedAt: string | null }>(() => `/api/packages/website/pages/${props.entry.id}/accessibility`, {
  default: () => ({ warnings: [], checkedAt: null })
})
watch(() => (props.entry.meta as { publishedVersionId?: string | null }).publishedVersionId, () => void refresh())
/** When it was checked, for the template: a compiled screen's template doesn't reach the host's helpers. */
const checkedWhen = (iso: string) => timeAgo(iso)
const checkedAt = (iso: string) => formatDate(iso)
</script>

<template>
  <div class="flex flex-col gap-2 text-sm" data-testid="website-accessibility">
    <ListError v-if="error" :error="error" @retry="refresh()" />
    <p v-else class="text-muted" :title="data.checkedAt ? checkedAt(data.checkedAt) : undefined">
      {{ data.checkedAt ? t('website.panels.checked', { when: checkedWhen(data.checkedAt) }) : t('website.panels.notChecked') }}
    </p>
    <template v-if="!error && data.checkedAt">
      <p v-if="!data.warnings.length" class="text-success">
        {{ t('website.panels.none') }}
      </p>
      <template v-else>
        <p class="font-medium">
          {{ t('website.panels.warnings', data.warnings.length) }}
        </p>
        <ul class="flex flex-col gap-1">
          <li v-for="(warning, index) in data.warnings" :key="index" class="flex gap-2">
            <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0 text-warning" />
            <span>{{ warning.message }}</span>
          </li>
        </ul>
      </template>
    </template>
  </div>
</template>
