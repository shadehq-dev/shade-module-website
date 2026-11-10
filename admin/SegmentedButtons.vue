<script setup lang="ts">
/**
 * A short choice as one row of equal buttons, the one picked pressed (`aria-pressed`); a word that doesn't fit is cut,
 * whole in its tooltip. For a few options only: a long list stays a menu.
 */
defineProps<{ items: readonly { label: string, value: string }[], modelValue: string, label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div
    class="grid w-full rounded-md ring ring-default"
    :style="{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }"
    role="group"
    :aria-label="label"
  >
    <UButton
      v-for="item in items"
      :key="item.value"
      :label="item.label"
      :title="item.label"
      :aria-pressed="modelValue === item.value"
      :color="modelValue === item.value ? 'primary' : 'neutral'"
      :variant="modelValue === item.value ? 'solid' : 'ghost'"
      size="xs"
      class="min-w-0 justify-center rounded-none px-1 first:rounded-s-md last:rounded-e-md"
      :ui="{ label: 'truncate' }"
      :disabled="disabled"
      @click="modelValue !== item.value && emit('update:modelValue', item.value)"
    />
  </div>
</template>
