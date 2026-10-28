<script setup lang="ts">
import { HEX_COLOR, type ColorLike } from '@shadestack/styles'
import type { VariableChoice } from './styles'

/**
 * A colour in the style panel (editor plan C3): a hex colour, typed or picked, or one of the site's colour variables
 * (`variables`). A picked colour is made one change when the picker closes, so dragging through colours is one step
 * of the history; a typed one when the field is left. What isn't a hex colour is put back.
 */
const props = defineProps<{ modelValue: ColorLike, variables: readonly VariableChoice[], label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: ColorLike] }>()
const { t } = useI18n()

const typed = ref(props.modelValue.kind === 'color' ? props.modelValue.hex : '#000000')
watch(() => props.modelValue, (value) => {
  if (value.kind === 'color') typed.value = value.hex
})

function commit() {
  const hex = typed.value.trim().toLowerCase()
  if (!HEX_COLOR.test(hex)) {
    typed.value = props.modelValue.kind === 'color' ? props.modelValue.hex : '#000000'
    return
  }
  if (props.modelValue.kind !== 'color' || props.modelValue.hex !== hex) emit('update:modelValue', { kind: 'color', hex })
}

const NONE = '__colour'
const variableItems = computed(() => [{ label: t('website.styles.ownColour'), value: NONE }, ...props.variables.map((variable: VariableChoice) => ({ label: variable.label ? `${variable.label} (--${variable.name})` : `--${variable.name}`, value: variable.name }))])
function pickVariable(name: string) {
  if (name === NONE) commit()
  else emit('update:modelValue', { kind: 'var', name })
}
</script>

<template>
  <div class="flex w-full flex-col gap-1">
    <USelect
      v-if="variables.length"
      :model-value="modelValue.kind === 'var' ? modelValue.name : NONE"
      :items="variableItems"
      size="sm"
      :aria-label="`${label}: ${t('website.styles.variable')}`"
      :disabled="disabled"
      @update:model-value="pickVariable"
    />
    <UInput
      v-if="modelValue.kind === 'color'"
      v-model="typed"
      size="sm"
      class="w-full"
      :aria-label="label"
      :disabled="disabled"
      @change="commit"
      @keydown.enter="commit"
    >
      <template #leading>
        <UPopover :disabled="disabled" @update:open="(open: boolean) => { if (!open) commit() }">
          <button
            type="button"
            class="block size-4 rounded-sm ring ring-default"
            :style="{ background: typed }"
            :aria-label="t('website.styles.pickColour')"
          />
          <template #content>
            <UColorPicker v-model="typed" format="hex" class="p-2" />
          </template>
        </UPopover>
      </template>
    </UInput>
  </div>
</template>
