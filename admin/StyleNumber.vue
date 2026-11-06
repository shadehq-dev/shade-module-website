<script setup lang="ts">
/**
 * A number in the style panel (editor plan C3), made a change when the field is left. With `optional`, an empty field
 * gives null (a grid line left out); otherwise what isn't a number is put back. Whole numbers with `integer`.
 */
const props = defineProps<{ modelValue: number | null | undefined, label: string, optional?: boolean, integer?: boolean, min?: number, max?: number, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()

const typed = ref<string | number>(props.modelValue === null || props.modelValue === undefined ? '' : String(props.modelValue))
watch(() => props.modelValue, (value) => {
  typed.value = value === null || value === undefined ? '' : String(value)
})

function commit() {
  // A number field's model may come back a number.
  const text = String(typed.value ?? '').trim()
  const current = props.modelValue ?? null
  if (text === '' && props.optional) {
    if (current !== null) emit('update:modelValue', null)
    return
  }
  const value = Number(text)
  if (text === '' || !Number.isFinite(value) || (props.integer && !Number.isInteger(value))) {
    typed.value = current === null ? '' : String(current)
    return
  }
  if (value !== current) emit('update:modelValue', value)
}
</script>

<template>
  <UInput
    v-model.number="typed"
    type="number"
    :step="integer ? 1 : 'any'"
    :min="min"
    :max="max"
    size="sm"
    class="min-w-0 flex-1"
    :aria-label="label"
    :disabled="disabled"
    @change="commit"
    @keydown.enter="commit"
  />
</template>
