<script setup lang="ts">
import { propertySpec, type StyleValue } from '@shadestack/styles'
import StyleValueInput from './StyleValueInput.vue'
import type { SideSet, VariableChoice } from './styles'

/**
 * A set of sides in the style panel (margin, padding, a border's width, the corners' radius, the gaps…): one row for
 * all of them. Linked, one field sets every side at once (one change); unlinked, each side has its own field. It
 * starts linked when the sides set here are the same (or none is), and the link button switches. The panel gives what
 * is set here (`here`) and what applies (`shown`) per property, and sets them (`set`, the properties and the value).
 */
const props = defineProps<{
  set: SideSet
  /** Its properties the panel lists (a search may list some). */
  properties: readonly string[]
  label: string
  here: (property: string) => StyleValue | null
  shown: (property: string) => StyleValue | null
  variables: readonly VariableChoice[]
  editable: boolean
}>()
const emit = defineEmits<{ set: [properties: string[], value: StyleValue | null] }>()
const { t } = useI18n()

const same = (values: (StyleValue | null)[]) => values.every(value => JSON.stringify(value) === JSON.stringify(values[0]))
const linked = ref(same(props.properties.map(props.here)))
const first = computed(() => props.properties[0]!)
/** Linked, the field shows the value the sides share; when they differ, it is empty until a value is given to all. */
const sharedHere = computed(() => (same(props.properties.map(props.here)) ? props.here(first.value) : null))
const sharedShown = computed(() => (same(props.properties.map(props.shown)) ? props.shown(first.value) : null))
const anySetHere = computed(() => props.properties.some(property => props.here(property)))
const sideLabel = (property: string) => t(`website.styles.sides.${props.set.sides[props.set.properties.indexOf(property)]}`)
</script>

<template>
  <div class="flex flex-col gap-1" :data-testid="`website-style-sides-${set.id}`">
    <div class="flex items-center justify-between gap-2">
      <span class="truncate text-xs font-medium">{{ label }}</span>
      <span class="flex items-center gap-1">
        <UButton
          :icon="linked ? 'i-lucide-link' : 'i-lucide-unlink'"
          color="neutral"
          :variant="linked ? 'soft' : 'ghost'"
          size="xs"
          :aria-pressed="linked"
          :aria-label="t('website.styles.sides.link', { label })"
          :title="t('website.styles.sides.link', { label })"
          @click="linked = !linked"
        />
        <UButton
          v-if="editable && anySetHere"
          icon="i-lucide-eraser"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="t('website.styles.clear', { property: label })"
          :title="t('website.styles.clear', { property: label })"
          @click="emit('set', [...properties], null)"
        />
      </span>
    </div>
    <StyleValueInput
      v-if="linked"
      :model-value="sharedHere"
      :shown="sharedShown"
      :spec="propertySpec(first)!"
      :variables="variables"
      :label="label"
      :disabled="!editable"
      @update:model-value="(value: StyleValue) => emit('set', [...properties], value)"
    />
    <!-- One line per side, its name before its field: two side by side leave a size's number too narrow to read. -->
    <div v-else class="flex flex-col gap-1">
      <div v-for="property in properties" :key="property" class="flex min-w-0 items-center gap-2" :data-testid="`website-style-${property}`">
        <span class="w-20 shrink-0 truncate text-xs text-muted">{{ sideLabel(property) }}</span>
        <StyleValueInput
          :model-value="here(property)"
          :shown="shown(property)"
          :spec="propertySpec(property)!"
          :variables="variables"
          :label="`${label}: ${sideLabel(property)}`"
          :disabled="!editable"
          @update:model-value="(value: StyleValue) => emit('set', [property], value)"
        />
      </div>
    </div>
  </div>
</template>
