<script setup lang="ts">
import type { DataSourceInfo } from '@shadestack/plugin-sdk/shared'
import type { SourceLiteral } from '@shadestack/tree'

/**
 * A data source with its settings (decision 0005): which source, and its choices and numbers (sort, how many). An
 * Each's in the Data tab, and a component's source property in a use's Settings (editor plan C5b), where the
 * component names the one source it takes (`fixed`): then only its settings show. A relation filter is set in the
 * page's form for now. `change` gives the whole value.
 */
type Source = Omit<DataSourceInfo, 'item'>
type Parameter = Source['parameters'][number]

const props = defineProps<{ value: SourceLiteral | null, sources: Source[], fixed?: string, editable: boolean }>()
const emit = defineEmits<{ change: [value: SourceLiteral] }>()
const { t } = useI18n()
const label = useLabel()

const info = computed(() => props.sources.find((candidate: Source) => candidate.name === (props.value?.source ?? props.fixed)))
const items = computed(() => props.sources.map((candidate: Source) => ({ label: label(candidate.label), value: candidate.name })))
const parameters = computed(() => (info.value?.parameters ?? []).filter((field: Parameter) => field.kind === 'select' || field.kind === 'number'))
const parameterValue = (name: string) => props.value?.parameters?.[name] ?? (info.value?.parameters.find((field: Parameter) => field.name === name) as { defaultValue?: unknown } | undefined)?.defaultValue
const optionsOf = (field: { kind: string, options?: readonly { label: string, value: string }[] }) => (field.options ?? []).map(option => ({ label: label(option.label), value: option.value }))

function setSource(name: string) {
  if (name !== props.value?.source) emit('change', { source: name })
}

function setParameter(name: string, value: unknown) {
  const source = props.value?.source ?? props.fixed
  if (!source) return
  const next = { ...props.value?.parameters }
  if (value === undefined || value === null || value === '') delete next[name]
  else next[name] = value as never
  emit('change', { source, ...(Object.keys(next).length ? { parameters: next } : {}) })
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <UFormField v-if="!fixed" :label="t('website.data.source')">
      <USelect :model-value="value?.source" :items="items" :disabled="!editable" class="w-full" data-testid="website-data-source" @update:model-value="(name: string) => setSource(name)" />
    </UFormField>
    <template v-for="field in parameters" :key="field.name">
      <UFormField v-if="field.kind === 'select'" :label="label(field.label ?? field.name)">
        <USelect
          :model-value="String(parameterValue(field.name) ?? '')"
          :items="optionsOf(field)"
          :disabled="!editable"
          class="w-full"
          @update:model-value="(chosen: string) => setParameter(field.name, chosen)"
        />
      </UFormField>
      <UFormField v-else :label="label(field.label ?? field.name)">
        <UInputNumber
          :model-value="Number(parameterValue(field.name) ?? 0)"
          :min="(field as { min?: number }).min"
          :max="(field as { max?: number }).max"
          :disabled="!editable"
          class="w-full"
          @update:model-value="(chosen: number | null) => setParameter(field.name, chosen ?? undefined)"
        />
      </UFormField>
    </template>
  </div>
</template>
