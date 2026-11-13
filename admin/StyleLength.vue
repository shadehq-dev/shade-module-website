<script setup lang="ts">
import type { LengthUnit, LengthValue } from '@shadestack/styles'
import { stepped, typedNumber, unitGroups } from './styles'

/**
 * A length in the style panel (editor plan C3): a number with its unit beside it, from those the property takes (the
 * usual ones first). A change is made when the number is left, an arrow key steps it (Shift by 10, Alt by 0.1) or a
 * unit is picked; a number that isn't one is put back. Without a value (`null`) the field is empty, with `placeholder`
 * in it, and typing a number sets one in the unit shown.
 */
const props = defineProps<{ modelValue: LengthValue | null, units: readonly LengthUnit[], label: string, placeholder?: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: LengthValue] }>()
const { t } = useI18n()

const typed = ref<string | number>(props.modelValue ? String(props.modelValue.value) : '')
watch(() => props.modelValue?.value, (value) => {
  typed.value = value === undefined ? '' : String(value)
})
/** The unit shown: the value's, or (without one) the one picked for the next number, else the first offered. */
const pickedUnit = ref<LengthUnit | null>(null)
const unit = computed<LengthUnit>(() => props.modelValue?.unit ?? pickedUnit.value ?? props.units[0]!)
const unitItems = computed(() => unitGroups(props.units))

/** Makes the typed number a change; then the field shows what is kept (the old number when it was refused). */
function commitNumber() {
  // A number field's model may come back a number.
  const value = typedNumber(String(typed.value ?? ''), {})
  if (value !== undefined && value !== null && value !== props.modelValue?.value) emit('update:modelValue', { kind: 'length', value, unit: unit.value })
  void nextTick(() => {
    typed.value = props.modelValue ? String(props.modelValue.value) : ''
  })
}

function step(event: KeyboardEvent, direction: 1 | -1) {
  event.preventDefault()
  const value = Number(String(typed.value ?? '').trim() || 0)
  if (!Number.isFinite(value)) return
  typed.value = String(stepped(value, direction, { shift: event.shiftKey, alt: event.altKey }))
  commitNumber()
}

function pickUnit(next: LengthUnit) {
  if (props.modelValue) emit('update:modelValue', { ...props.modelValue, unit: next })
  else pickedUnit.value = next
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
      :placeholder="placeholder"
      :aria-label="label"
      :disabled="disabled"
      @change="commitNumber"
      @keydown.enter="commitNumber"
      @keydown.up="step($event, 1)"
      @keydown.down="step($event, -1)"
    />
    <USelect
      :model-value="unit"
      :items="unitItems"
      size="sm"
      variant="soft"
      class="w-18"
      :ui="{ content: 'min-w-fit' }"
      :aria-label="`${label}: ${t('website.styles.unit')}`"
      :disabled="disabled"
      @update:model-value="pickUnit"
    />
  </UFieldGroup>
</template>
