<script setup lang="ts">
import { Name } from '@shadestack/tree'
import type { StyleSheet } from '@shadestack/styles'
import { COMPONENT_PROPERTY_TYPES, ComponentKey, type ComponentInput } from '../shared/components'
import type { EditorData } from '../shared/data'
import { fromSelect, toSelect, withNone } from './select-none'

/**
 * A component's own settings in the visual editor (editor plan C5), beside its elements: its name in the editor, its
 * properties (what each use fills in: a text, a number, on or off, a choice, a link, an image, a style class, or the
 * items of a data source its tree loops over, C5b; each with a name, maybe required, maybe a default), its slots (placed in its tree from the picker; named here) and its variants (each a name
 * and the classes it adds to the component's top elements; one may be the default). What its tree reads of a
 * property is `props.<name>`, in the Data tab. Changes are kept in the editor until Save (`change`, the whole of it).
 */
export type ComponentMeta = Omit<ComponentInput, 'tree' | 'slots'> & { slotLabels: Record<string, string> }

const props = defineProps<{ meta: ComponentMeta, slots: string[], sheet: StyleSheet, sources: EditorData['sources'], locale: string, editable: boolean }>()
const emit = defineEmits<{ change: [meta: ComponentMeta] }>()
const { t } = useI18n()

const change = (patch: Partial<ComponentMeta>) => emit('change', { ...props.meta, ...patch })
const typeItems = computed(() => COMPONENT_PROPERTY_TYPES.map(type => ({ label: t(`website.componentPanel.types.${type}`), value: type })))
const label = useLabel()
const sourceItems = computed(() => props.sources.map((source: EditorData['sources'][number]) => ({ label: label(source.label), value: source.name })))
type Property = ComponentMeta['props'][string]

// ─── properties ─────────────────────────────────────────────────────────────────────────────────

function setProperty(name: string, property: Property | undefined) {
  const next = { ...props.meta.props }
  const defaults = { ...props.meta.defaults }
  if (property) next[name] = property
  else {
    delete next[name]
    delete defaults[name]
  }
  change({ props: next, defaults })
}

function setType(name: string, type: Property['type']) {
  const current = props.meta.props[name]!
  const { choices: _choices, translatable: _translatable, source: _source, ...rest } = current
  const defaults = { ...props.meta.defaults }
  delete defaults[name]
  change({ props: { ...props.meta.props, [name]: { ...rest, type, ...(type === 'choice' ? { choices: ['one'] } : {}) } }, defaults })
}

function setDefault(name: string, value: unknown) {
  const defaults = { ...props.meta.defaults }
  if (value === undefined || value === '' || value === null) delete defaults[name]
  else defaults[name] = value as never
  change({ defaults })
}

/** A text default in the language being edited; the other languages keep theirs. */
function textDefault(name: string): string {
  const value = props.meta.defaults[name]
  return value && typeof value === 'object' && !Array.isArray(value) ? String((value as Record<string, unknown>)[props.locale] ?? '') : ''
}
function setTextDefault(name: string, typed: string) {
  const current = props.meta.defaults[name]
  const next = { ...(current && typeof current === 'object' && !Array.isArray(current) ? current as Record<string, string> : {}) }
  if (typed) next[props.locale] = typed
  else delete next[props.locale]
  setDefault(name, Object.keys(next).length ? next : undefined)
}

/**
 * The one data source a source property takes: its tree reads that source's item fields, and each use picks only its
 * settings. Its default is the source as it comes, so the component shows items before a use sets anything.
 */
function setSource(name: string, source: string) {
  const { source: _source, ...rest } = props.meta.props[name]!
  const defaults = { ...props.meta.defaults }
  if (source) defaults[name] = { source }
  else delete defaults[name]
  change({ props: { ...props.meta.props, [name]: source ? { ...rest, source } : rest }, defaults })
}

const newProperty = ref('')
const newType = ref<Property['type']>('text')
const propertyProblem = computed(() => (newProperty.value && (!Name.safeParse(newProperty.value).success || Object.hasOwn(props.meta.props, newProperty.value)) ? t('website.componentPanel.propertyRule') : null))
function addProperty() {
  if (!newProperty.value || propertyProblem.value) return
  setProperty(newProperty.value, { type: newType.value, label: newProperty.value, ...(newType.value === 'choice' ? { choices: ['one'] } : {}) })
  newProperty.value = ''
}

// ─── variants ───────────────────────────────────────────────────────────────────────────────────

const classItems = computed(() => props.sheet.classes.map((item: StyleSheet['classes'][number]) => ({ label: item.name, value: item.id })))
function setVariant(name: string, variant: ComponentMeta['variants'][string] | undefined) {
  const next = { ...props.meta.variants }
  if (variant) next[name] = variant
  else delete next[name]
  change({ variants: next, ...(!variant && props.meta.defaultVariant === name ? { defaultVariant: undefined } : {}) })
}
const newVariant = ref('')
const variantProblem = computed(() => (newVariant.value && (!ComponentKey.safeParse(newVariant.value).success || Object.hasOwn(props.meta.variants, newVariant.value)) ? t('website.componentPanel.variantRule') : null))
function addVariant() {
  if (!newVariant.value || variantProblem.value) return
  setVariant(newVariant.value, { label: newVariant.value })
  newVariant.value = ''
}
const defaultItems = computed(() => withNone(t('website.componentPanel.noDefaultVariant'), (Object.entries(props.meta.variants) as [string, ComponentMeta['variants'][string]][]).map(([name, variant]) => ({ label: variant.label, value: name }))))
</script>

<template>
  <div class="flex flex-col gap-6 p-4" data-testid="website-component-panel">
    <UFormField :label="t('website.componentPanel.label')">
      <UInput :model-value="meta.label" :disabled="!editable" class="w-full" @change="(event: Event) => change({ label: (event.target as HTMLInputElement).value.trim() || meta.label })" />
    </UFormField>

    <!-- Properties: what each use fills in. -->
    <section class="flex flex-col gap-3" data-testid="website-component-props">
      <div>
        <h3 class="text-sm font-medium">
          {{ t('website.componentPanel.props') }}
        </h3>
        <p class="text-xs text-muted">
          {{ t('website.componentPanel.propsHelp') }}
        </p>
      </div>
      <!-- One compact row per property: its name, type, required and remove; then its label and default. -->
      <div class="flex flex-col divide-y divide-default rounded-md ring ring-default" v-if="Object.keys(meta.props).length">
      <div v-for="(property, name) in meta.props" :key="name" class="flex flex-col gap-1.5 p-2" :data-testid="`website-prop-${name}`">
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate text-sm">props.{{ name }}</code>
          <USelect :model-value="property.type" :items="typeItems" :aria-label="t('website.componentPanel.propType', { name })" :disabled="!editable" size="xs" class="w-24" :ui="{ content: 'min-w-fit' }" @update:model-value="(type: Property['type']) => setType(String(name), type)" />
          <USwitch :model-value="!!property.required" :label="t('website.componentPanel.requiredShort')" :title="t('website.componentPanel.required')" size="xs" :disabled="!editable" @update:model-value="(on: boolean) => setProperty(String(name), { ...property, required: on || undefined })" />
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="t('website.componentPanel.removeProp', { name })" :title="t('website.componentPanel.removeProp', { name })" :disabled="!editable" @click="setProperty(String(name), undefined)" />
        </div>
        <div class="grid grid-cols-2 gap-1.5">
        <UInput :model-value="property.label" :placeholder="t('website.componentPanel.labelShort')" :aria-label="t('website.componentPanel.propLabel', { name })" :disabled="!editable" size="xs" class="w-full" @change="(event: Event) => setProperty(String(name), { ...property, label: (event.target as HTMLInputElement).value.trim() || property.label })" />
        <UInput
          v-if="property.type === 'choice'"
          :model-value="(property.choices ?? []).join(', ')"
          :aria-label="t('website.componentPanel.choices', { name })"
          :placeholder="t('website.componentPanel.choicesHint')"
          :disabled="!editable"
          size="xs"
          class="col-span-2 w-full"
          @change="(event: Event) => setProperty(String(name), { ...property, choices: (event.target as HTMLInputElement).value.split(',').map(choice => choice.trim()).filter(Boolean) })"
        />
        <!-- Its default: what a use that leaves it empty shows. -->
        <UInput
          v-if="property.type === 'text'"
          :model-value="textDefault(String(name))"
          :aria-label="t('website.componentPanel.default', { name })"
          :placeholder="t('website.componentPanel.default', { name })"
          :disabled="!editable"
          size="xs"
          class="w-full"
          @change="(event: Event) => setTextDefault(String(name), (event.target as HTMLInputElement).value)"
        />
        <UInput
          v-else-if="property.type === 'number'"
          :model-value="String(meta.defaults[name] ?? '')"
          type="number"
          :aria-label="t('website.componentPanel.default', { name })"
          :placeholder="t('website.componentPanel.default', { name })"
          :disabled="!editable"
          size="xs"
          class="w-full"
          @change="(event: Event) => setDefault(String(name), (event.target as HTMLInputElement).value === '' ? undefined : Number((event.target as HTMLInputElement).value))"
        />
        <USwitch v-else-if="property.type === 'toggle'" :model-value="meta.defaults[name] === true" :label="t('website.componentPanel.defaultOn')" :disabled="!editable" @update:model-value="(on: boolean) => setDefault(String(name), on)" />
        <USelect
          v-else-if="property.type === 'source'"
          :model-value="property.source ?? ''"
          :items="sourceItems"
          :aria-label="t('website.componentPanel.source', { name })"
          :placeholder="t('website.componentPanel.sourcePick')"
          :disabled="!editable"
          size="xs"
          class="w-full"
          :data-testid="`website-prop-${name}-source`"
          @update:model-value="(source: string) => setSource(String(name), source)"
        />
        <USelect
          v-else-if="property.type === 'class'"
          :model-value="toSelect(String(meta.defaults[name] ?? ''))"
          :items="withNone(t('website.componentPanel.noDefault'), classItems)"
          :aria-label="t('website.componentPanel.default', { name })"
          :disabled="!editable"
          size="xs"
          class="w-full"
          @update:model-value="(value: string) => setDefault(String(name), fromSelect(value) || undefined)"
        />
        <USelect
          v-else-if="property.type === 'choice'"
          :model-value="toSelect(String(meta.defaults[name] ?? ''))"
          :items="withNone(t('website.componentPanel.noDefault'), (property.choices ?? []).map((choice: string) => ({ label: choice, value: choice })))"
          :aria-label="t('website.componentPanel.default', { name })"
          :disabled="!editable"
          size="xs"
          class="w-full"
          @update:model-value="(value: string) => setDefault(String(name), fromSelect(value) || undefined)"
        />
        </div>
      </div>
      </div>
      <div v-if="editable" class="flex items-end gap-2">
        <UFormField :label="t('website.componentPanel.newProp')" :error="propertyProblem ?? undefined" class="min-w-0 flex-1">
          <UInput v-model="newProperty" class="w-full font-mono" placeholder="title" data-testid="website-prop-new-name" @keydown.enter.prevent="addProperty" />
        </UFormField>
        <USelect v-model="newType" :items="typeItems" :aria-label="t('website.componentPanel.newPropType')" class="w-28" />
        <UButton icon="i-lucide-plus" :label="t('website.componentPanel.add')" :disabled="!newProperty || !!propertyProblem" @click="addProperty" />
      </div>
    </section>

    <!-- Slots: where a use puts its own content; placed from the picker, named here. -->
    <section class="flex flex-col gap-3" data-testid="website-component-slots">
      <div>
        <h3 class="text-sm font-medium">
          {{ t('website.componentPanel.slots') }}
        </h3>
        <p class="text-xs text-muted">
          {{ t('website.componentPanel.slotsHelp') }}
        </p>
      </div>
      <UFormField v-for="slot in slots" :key="slot" :label="`slot: ${slot}`">
        <UInput :model-value="meta.slotLabels[slot] ?? slot" :disabled="!editable" size="sm" class="w-full" @change="(event: Event) => change({ slotLabels: { ...meta.slotLabels, [slot]: (event.target as HTMLInputElement).value.trim() || slot } })" />
      </UFormField>
    </section>

    <!-- Variants: classes it adds to the component's top elements. -->
    <section class="flex flex-col gap-3" data-testid="website-component-variants">
      <div>
        <h3 class="text-sm font-medium">
          {{ t('website.componentPanel.variants') }}
        </h3>
        <p class="text-xs text-muted">
          {{ t('website.componentPanel.variantsHelp') }}
        </p>
      </div>
      <div v-for="(variant, name) in meta.variants" :key="name" class="flex flex-col gap-2 rounded-md p-2 ring ring-default" :data-testid="`website-variant-${name}`">
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate text-sm">{{ name }}</code>
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="t('website.componentPanel.removeVariant', { name })" :title="t('website.componentPanel.removeVariant', { name })" :disabled="!editable" @click="setVariant(String(name), undefined)" />
        </div>
        <UInput :model-value="variant.label" :aria-label="t('website.componentPanel.variantLabel', { name })" :disabled="!editable" size="sm" class="w-full" @change="(event: Event) => setVariant(String(name), { ...variant, label: (event.target as HTMLInputElement).value.trim() || variant.label })" />
        <USelectMenu
          :model-value="variant.classes ?? []"
          :items="classItems"
          value-key="value"
          multiple
          :placeholder="t('website.componentPanel.variantClasses')"
          :aria-label="t('website.componentPanel.variantClasses')"
          :disabled="!editable"
          size="sm"
          class="w-full"
          @update:model-value="(classes: string[]) => setVariant(String(name), { ...variant, ...(classes.length ? { classes } : { classes: undefined }) })"
        />
      </div>
      <div v-if="editable" class="flex items-end gap-2">
        <UFormField :label="t('website.componentPanel.newVariant')" :error="variantProblem ?? undefined" class="min-w-0 flex-1">
          <UInput v-model="newVariant" class="w-full font-mono" placeholder="raised" @keydown.enter.prevent="addVariant" />
        </UFormField>
        <UButton icon="i-lucide-plus" :label="t('website.componentPanel.add')" :disabled="!newVariant || !!variantProblem" @click="addVariant" />
      </div>
      <UFormField v-if="Object.keys(meta.variants).length" :label="t('website.componentPanel.defaultVariant')">
        <USelect :model-value="toSelect(meta.defaultVariant)" :items="defaultItems" :disabled="!editable" class="w-full" @update:model-value="(value: string) => change({ defaultVariant: fromSelect(value) || undefined })" />
      </UFormField>
    </section>
  </div>
</template>
