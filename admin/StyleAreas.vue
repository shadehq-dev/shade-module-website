<script setup lang="ts">
import { LIMITS, type AreasValue } from '@shadestack/styles'
import { areaNameOf } from './styles'

/**
 * A grid's named areas in the style panel (`grid-template-areas`; decision 0015): a table of cells, one field each,
 * holding an area's name or nothing (an empty cell). A name is lowercase letters, digits and dashes; one that isn't is
 * put back. Rows and columns are added and taken away at the end. Each name's cells must form a rectangle: the
 * editor's check says so when they don't. Each change is emitted whole.
 */
const props = defineProps<{ modelValue: AreasValue, label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: AreasValue] }>()
const { t } = useI18n()

const width = computed(() => props.modelValue.rows[0]?.length ?? 0)
const set = (rows: (string | null)[][]) => emit('update:modelValue', { ...props.modelValue, rows })

/** A cell's typed name: kept when it is a name, empty for nothing; otherwise the field shows what it held. */
function commit(row: number, column: number, event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const name = areaNameOf(input.value)
  if (name === undefined) {
    input.value = props.modelValue.rows[row]?.[column] ?? ''
    return
  }
  set(props.modelValue.rows.map((cells, y) => (y === row ? cells.map((cell, x) => (x === column ? name : cell)) : cells)))
}
const addRow = () => set([...props.modelValue.rows, [...props.modelValue.rows.at(-1)!]])
const removeRow = () => set(props.modelValue.rows.slice(0, -1))
const addColumn = () => set(props.modelValue.rows.map(cells => [...cells, cells.at(-1) ?? null]))
const removeColumn = () => set(props.modelValue.rows.map(cells => cells.slice(0, -1)))
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div class="grid gap-1" :style="{ gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }">
      <template v-for="(cells, row) in modelValue.rows" :key="row">
        <UInput
          v-for="(cell, column) in cells"
          :key="`${row}-${column}`"
          :model-value="cell ?? ''"
          size="xs"
          placeholder="."
          :aria-label="t('website.styles.areas.cell', { label, row: Number(row) + 1, column: Number(column) + 1 })"
          :disabled="disabled"
          @change="(event: Event) => commit(row, column, event)"
        />
      </template>
    </div>
    <p class="text-xs text-muted">
      {{ t('website.styles.areas.hint') }}
    </p>
    <div class="flex flex-wrap gap-1">
      <UButton v-if="modelValue.rows.length < LIMITS.areaRows" icon="i-lucide-plus" :label="t('website.styles.areas.addRow')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="addRow" />
      <UButton v-if="modelValue.rows.length > 1" icon="i-lucide-minus" :label="t('website.styles.areas.removeRow')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="removeRow" />
      <UButton v-if="width < LIMITS.areaColumns" icon="i-lucide-plus" :label="t('website.styles.areas.addColumn')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="addColumn" />
      <UButton v-if="width > 1" icon="i-lucide-minus" :label="t('website.styles.areas.removeColumn')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="removeColumn" />
    </div>
  </div>
</template>
