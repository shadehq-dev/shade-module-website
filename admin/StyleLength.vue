<script setup lang="ts">
import type { LengthUnit, LengthValue } from '@shadestack/styles'

/**
 * A length in the style panel (editor plan C3): a number and a unit from those the property takes. A change is made
 * when the number is left or a unit is picked; a number that isn't one is put back.
 */
const props = defineProps<{ modelValue: LengthValue, units: readonly LengthUnit[], label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: LengthValue] }>()
const { t } = useI18n()

const typed = ref<string | number>(String(props.modelValue.value))
watch(() => props.modelValue.value, (value) => {
  typed.value = String(value)
})

function commitNumber() {
  // A number field's model may come back a number.
  const text = String(typed.value ?? '').trim()
  const value = Number(text)
  if (text === '' || !Number.isFinite(value)) {
    typed.value = String(props.modelValue.value)
    return
  }
  if (value !== props.modelValue.value) emit('update:modelValue', { ...props.modelValue, value })
}
</script>

<template>
  <UFieldGroup class="w-full">
    <UInput
      v-model.number="typed"
      type="number"
      step="any"
      size="sm"
      class="min-w-0 flex-1"
      :aria-label="label"
      :disabled="disabled"
      @change="commitNumber"
      @keydown.enter="commitNumber"
    />
    <USelect
      :model-value="modelValue.unit"
      :items="[...units]"
      size="sm"
      class="w-20"
      :aria-label="`${label}: ${t('website.styles.unit')}`"
      :disabled="disabled"
      @update:model-value="(unit: LengthUnit) => emit('update:modelValue', { ...modelValue, unit })"
    />
  </UFieldGroup>
</template>
