<script setup lang="ts">
import {
  ABSOLUTE_UNITS,
  ANGLE_UNITS,
  BLUR_UNITS,
  FILTER_AMOUNTS,
  LIMITS,
  MAX_FILTER_AMOUNT,
  type ColorLike,
  type FilterFunction,
  type FilterValue,
  type LengthValue
} from '@shadestack/styles'
import StyleColor from './StyleColor.vue'
import StyleLength from './StyleLength.vue'
import StyleNumber from './StyleNumber.vue'
import type { VariableChoice } from './styles'

/**
 * A filter in the style panel (`filter`, `backdrop-filter`; decision 0015): its functions in order, each picked from
 * the typed ones (`@shadestack/styles`' `FilterFunction`) with its own fields. An amount is a number where 1 is 100%.
 * Each change is emitted whole.
 */
const props = defineProps<{ modelValue: FilterValue, colourVariables: readonly VariableChoice[], label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: FilterValue] }>()
const { t } = useI18n()

type FilterName = FilterFunction['name']
/** Named here: the template reads an imported value as a ref, so `typeof` fails there. */
type AngleUnit = typeof ANGLE_UNITS[number]
const NAMES: readonly FilterName[] = ['blur', ...FILTER_AMOUNTS, 'hue-rotate', 'drop-shadow']
/** The amounts that go up to 1 (100%); the others up to `MAX_FILTER_AMOUNT`. */
const UNIT_AMOUNTS: readonly FilterName[] = ['grayscale', 'invert', 'opacity', 'sepia']
const nameItems = computed(() => NAMES.map(name => ({ label: t(`website.styles.filter.names.${name}`), value: name })))
const px = (value: number): LengthValue => ({ kind: 'length', value, unit: 'px' })

/** A function to start from when `name` is picked. */
function functionOf(name: FilterName): FilterFunction {
  switch (name) {
    case 'blur': return { name, radius: px(4) }
    case 'hue-rotate': return { name, angle: { kind: 'angle', value: 90, unit: 'deg' } }
    case 'drop-shadow': return { name, x: px(0), y: px(2), blur: px(4), color: { kind: 'color', hex: '#00000040' } }
    default: return { name, amount: 1 }
  }
}

function withFunction(index: number, item: FilterFunction | null) {
  const functions = [...props.modelValue.functions]
  if (item === null) functions.splice(index, 1)
  else functions[index] = item
  emit('update:modelValue', { ...props.modelValue, functions })
}
const SHADOW_PARTS = ['x', 'y', 'blur'] as const
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div v-for="(item, index) in modelValue.functions" :key="index" class="flex flex-col gap-1 rounded-md border border-default p-2">
      <div class="flex items-center gap-1">
        <USelect
          :model-value="item.name"
          :items="nameItems"
          size="xs"
          variant="soft"
          class="flex-1"
          :aria-label="t('website.styles.filter.function', { label, number: Number(index) + 1 })"
          :disabled="disabled"
          @update:model-value="(name: FilterName) => withFunction(index, functionOf(name))"
        />
        <UButton v-if="modelValue.functions.length > 1" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withFunction(index, null)" />
      </div>
      <StyleLength
        v-if="item.name === 'blur'"
        :model-value="item.radius"
        :units="BLUR_UNITS"
        :label="t('website.styles.filter.names.blur')"
        :disabled="disabled"
        @update:model-value="(radius: LengthValue) => withFunction(index, { ...item, radius })"
      />
      <UFieldGroup v-else-if="item.name === 'hue-rotate'" class="w-full">
        <StyleNumber
          :model-value="item.angle.value"
          :min="-3600"
          :max="3600"
          :label="t('website.styles.filter.names.hue-rotate')"
          :disabled="disabled"
          @update:model-value="(value: number | null) => value !== null && withFunction(index, { ...item, angle: { ...item.angle, value } })"
        />
        <USelect
          :model-value="item.angle.unit"
          :items="[...ANGLE_UNITS]"
          size="sm"
          class="w-20"
          :aria-label="`${t('website.styles.filter.names.hue-rotate')}: ${t('website.styles.unit')}`"
          :disabled="disabled"
          @update:model-value="(unit: AngleUnit) => withFunction(index, { ...item, angle: { ...item.angle, unit } })"
        />
      </UFieldGroup>
      <template v-else-if="item.name === 'drop-shadow'">
        <div class="grid grid-cols-3 gap-1">
          <StyleLength
            v-for="part in SHADOW_PARTS"
            :key="part"
            :model-value="item[part] ?? px(0)"
            :units="ABSOLUTE_UNITS"
            :label="t(`website.styles.shadow.${part}`)"
            :disabled="disabled"
            @update:model-value="(length: LengthValue) => withFunction(index, { ...item, [part]: length })"
          />
        </div>
        <StyleColor :model-value="item.color" :variables="colourVariables" :label="t('website.styles.shadow.color')" :disabled="disabled" @update:model-value="(color: ColorLike) => withFunction(index, { ...item, color })" />
      </template>
      <UFormField v-else :label="t('website.styles.filter.amount')" :hint="t('website.styles.filter.amountHint')" size="xs">
        <StyleNumber
          :model-value="item.amount"
          :min="0"
          :max="UNIT_AMOUNTS.includes(item.name) ? 1 : MAX_FILTER_AMOUNT"
          :label="t(`website.styles.filter.names.${item.name}`)"
          :disabled="disabled"
          @update:model-value="(amount: number | null) => amount !== null && withFunction(index, { ...item, amount })"
        />
      </UFormField>
    </div>
    <UButton
      v-if="modelValue.functions.length < LIMITS.filterFunctions"
      icon="i-lucide-plus"
      :label="t('website.styles.filter.add')"
      color="neutral"
      variant="ghost"
      size="xs"
      :disabled="disabled"
      @click="emit('update:modelValue', { ...modelValue, functions: [...modelValue.functions, functionOf('brightness')] })"
    />
  </div>
</template>
