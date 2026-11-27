<script setup lang="ts">
import { NO_FOLD, type Breakpoint, type BreakpointBase } from '@shadestack/styles'
import { isBinding, WIDGETS, type ComponentNode, type Expression, type NodePatch, type SourceLiteral, type WidgetName } from '@shadestack/tree'
import type { LibraryEntry } from '../shared/components'
import type { EditorData } from '../shared/data'
import { formulaOf } from './bindings'
import { fromSelect, toSelect, withNone } from './select-none'
import SourceSettings from './SourceSettings.vue'

/**
 * A component used on the page (editor plan C5): which variant it shows, and what it fills in for each of the
 * component's properties: a text in the language being edited, a number, on or off, a choice, an address, an image, a
 * style class, or which items of its data source it shows (C5b: the source's settings, such as how many); and the style
 * classes on its outermost element. A navigation's `foldAt` is a choice of the site's breakpoints, worded by where the
 * styles start (below a mobile-first breakpoint, at and below a desktop-first one), the default (48rem) or never.
 * A property left empty shows the component's default; one that comes from data shows its formula, changed in the
 * Data tab (`bind`). The component's own elements are changed where it is made, on the Components screen. What the
 * editor's role may not change, or a lock keeps (`locked`: `variant`, `props.title`; C6), is read-only.
 */
const props = defineProps<{ node: ComponentNode, component: LibraryEntry | undefined, sources: EditorData['sources'], classes: { label: string, value: string }[], breakpoints: readonly Breakpoint[], base: BreakpointBase, locale: string, editable: boolean, locked?: (field: string) => boolean }>()
const emit = defineEmits<{ change: [patch: NodePatch], bind: [name: string] }>()
const { t } = useI18n()

/** Whether `field` can't be changed here: nothing can, or the role or a lock keeps it. */
const off = (field: string) => !props.editable || !!props.locked?.(field)

type Value = { kind: 'literal', value: unknown } | { kind: 'binding', expression: Expression }
const valueOf = (name: string): Value | undefined => props.node.props?.[name] as Value | undefined
const literalOf = (name: string): unknown => {
  const value = valueOf(name)
  return value?.kind === 'literal' ? value.value : undefined
}
const formulaFor = (name: string): string | null => {
  const value = valueOf(name)
  return value && isBinding(value) ? formulaOf(value.expression) : null
}

/** The instance's properties with `name` set to `value` (a literal), or left to the default for `undefined`. */
function setProp(name: string, value: unknown) {
  const next = { ...props.node.props }
  if (value === undefined || value === '' || value === null) delete next[name]
  else next[name] = { kind: 'literal', value } as never
  emit('change', { props: next } as NodePatch)
}

/** A text in the language being edited; the other languages keep theirs. Empty in all of them: the default. */
function setText(name: string, typed: string) {
  const current = literalOf(name)
  const next = { ...(current && typeof current === 'object' ? current as Record<string, string> : {}) }
  if (typed) next[props.locale] = typed
  else delete next[props.locale]
  setProp(name, Object.keys(next).length ? next : undefined)
}
const textOf = (name: string) => {
  const value = literalOf(name)
  return value && typeof value === 'object' ? String((value as Record<string, unknown>)[props.locale] ?? '') : ''
}

const variantItems = computed(() => withNone(
  t('website.instance.defaultVariant'),
  (Object.entries(props.component?.variants ?? {}) as [string, LibraryEntry['variants'][string]][]).map(([name, variant]) => ({ label: variant.label, value: name }))
))
const imageOf = (name: string) => {
  const value = literalOf(name)
  return value && typeof value === 'object' && 'mediaId' in value ? value as { mediaId: string } : null
}
/** A source property's value: the use's own, else the component's default (its source as it comes). */
const sourceOf = (name: string) => (literalOf(name) ?? props.component?.defaults[name] ?? null) as SourceLiteral | null
/** Where a navigation folds: never, each of the site's breakpoints, and one it names that the site doesn't have. */
const foldItems = computed(() => {
  const at = props.base === 'desktop-first' ? 'website.instance.fold.atAndBelow' : 'website.instance.fold.below'
  const items = [
    { label: t('website.instance.fold.never'), value: NO_FOLD },
    ...props.breakpoints.map(breakpoint => ({ label: t(at, { name: breakpoint.label ?? breakpoint.id, width: breakpoint.width }), value: breakpoint.id }))
  ]
  const current = literalOf('foldAt')
  if (typeof current === 'string' && current && !items.some(item => item.value === current)) items.push({ label: t('website.instance.fold.missing', { id: current }), value: current })
  return withNone(t('website.instance.fold.default'), items)
})
/** The inner elements of a SHADE widget a site may give classes (`parts`), with their names in the editor. */
const widgetParts = computed(() => {
  const name = props.node.component
  if (!Object.hasOwn(WIDGETS, name)) return []
  return (WIDGETS[name as WidgetName].parts ?? []).map(part => ({ part, label: t(`website.builtins.${name.slice('shade:'.length)}.parts.${part}`) }))
})
/** The instance's parts with `part`'s classes set to `chosen` (none: the part has none). */
function setPart(part: string, chosen: string[]) {
  const next = { ...props.node.parts }
  if (chosen.length) next[part] = chosen
  else delete next[part]
  emit('change', { parts: Object.keys(next).length ? next : undefined } as NodePatch)
}
const addressOf = (name: string) => {
  const value = literalOf(name) as { kind?: string, url?: string } | undefined
  return value?.kind === 'url' ? value.url ?? '' : ''
}
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-instance-settings">
    <UAlert v-if="!component" color="warning" variant="subtle" :title="t('website.instance.missing', { name: node.component })" />
    <template v-else>
      <p class="text-xs text-muted">
        {{ t(node.component.startsWith('shade:') ? 'website.instance.builtinHelp' : 'website.instance.help', { component: component.label }) }}
      </p>
      <UFormField v-if="variantItems.length > 1" :label="t('website.instance.variant')">
        <USelect :model-value="toSelect(node.variant)" :items="variantItems" :disabled="off('variant')" class="w-full" @update:model-value="(variant: string) => emit('change', { variant: fromSelect(variant) || undefined } as NodePatch)" />
      </UFormField>
      <UFormField :label="t('website.instance.classes')" :help="t('website.instance.classesHelp')">
        <USelectMenu
          :model-value="[...(node.classes ?? [])]"
          :items="classes"
          value-key="value"
          multiple
          :disabled="off('classes')"
          :placeholder="t('website.instance.noClasses')"
          class="w-full"
          data-testid="website-instance-classes"
          @update:model-value="(chosen: string[]) => emit('change', { classes: chosen } as NodePatch)"
        />
      </UFormField>
      <fieldset v-if="widgetParts.length" class="flex flex-col gap-2">
        <legend class="text-sm font-medium">
          {{ t('website.instance.parts') }}
        </legend>
        <p class="text-xs text-muted">
          {{ t('website.instance.partsHelp') }}
        </p>
        <UFormField v-for="{ part, label } in widgetParts" :key="part" :label="label">
          <USelectMenu
            :model-value="[...(node.parts?.[part] ?? [])]"
            :items="classes"
            value-key="value"
            multiple
            :disabled="off('classes')"
            :placeholder="t('website.instance.noClasses')"
            class="w-full"
            :data-testid="`website-instance-part-${part}`"
            @update:model-value="(chosen: string[]) => setPart(part, chosen)"
          />
        </UFormField>
      </fieldset>
      <template v-for="(property, name) in component.props" :key="name">
        <UFormField v-if="formulaFor(String(name))" :label="property.label">
          <div class="flex items-center gap-2">
            <code class="min-w-0 flex-1 truncate rounded-sm bg-elevated px-2 py-1 text-xs">= {{ formulaFor(String(name)) }}</code>
            <UButton :label="t('website.data.change')" icon="i-lucide-variable" color="neutral" variant="outline" size="xs" @click="emit('bind', String(name))" />
          </div>
        </UFormField>
        <UFormField v-else-if="node.component === 'shade:navigation' && name === 'foldAt'" :label="property.label">
          <USelect :model-value="toSelect(String(literalOf('foldAt') ?? ''))" :items="foldItems" :disabled="off('props.foldAt')" class="w-full" data-testid="website-instance-prop-foldAt" @update:model-value="(value: string) => setProp('foldAt', fromSelect(value) || undefined)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'text' && property.translatable === false" :label="property.label" :required="property.required">
          <UInput :model-value="String(literalOf(String(name)) ?? '')" :disabled="off(`props.${name}`)" class="w-full" :data-testid="`website-instance-prop-${name}`" @change="(event: Event) => setProp(String(name), (event.target as HTMLInputElement).value.trim() || undefined)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'text'" :label="property.label" :hint="locale" :required="property.required">
          <UInput :model-value="textOf(String(name))" :disabled="off(`props.${name}`)" class="w-full" :data-testid="`website-instance-prop-${name}`" @change="(event: Event) => setText(String(name), (event.target as HTMLInputElement).value)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'number'" :label="property.label" :required="property.required">
          <UInput :model-value="String(literalOf(String(name)) ?? '')" type="number" :disabled="off(`props.${name}`)" class="w-full" @change="(event: Event) => setProp(String(name), (event.target as HTMLInputElement).value === '' ? undefined : Number((event.target as HTMLInputElement).value))" />
        </UFormField>
        <UFormField v-else-if="property.type === 'toggle'" :label="property.label">
          <USwitch :model-value="literalOf(String(name)) === true" :disabled="off(`props.${name}`)" @update:model-value="(on: boolean) => setProp(String(name), on)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'choice'" :label="property.label" :required="property.required">
          <USelect
            :model-value="toSelect(String(literalOf(String(name)) ?? ''))"
            :items="withNone(t('website.instance.useDefault'), (property.choices ?? []).map((choice: string) => ({ label: choice, value: choice })))"
            :disabled="off(`props.${name}`)"
            class="w-full"
            @update:model-value="(value: string) => setProp(String(name), fromSelect(value) || undefined)"
          />
        </UFormField>
        <UFormField v-else-if="property.type === 'link'" :label="property.label" :help="t('website.instance.linkHelp')">
          <UInput :model-value="addressOf(String(name))" :disabled="off(`props.${name}`)" class="w-full" @change="(event: Event) => setProp(String(name), (event.target as HTMLInputElement).value.trim() ? { kind: 'url', url: (event.target as HTMLInputElement).value.trim() } : undefined)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'image' && !off(`props.${name}`)" :label="property.label">
          <FieldImage :model-value="imageOf(String(name))" :field="{ kind: 'image', name: String(name), label: property.label }" @update:model-value="(image: { mediaId: string } | null | undefined) => setProp(String(name), image ?? undefined)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'source'" :label="property.label" :data-testid="`website-instance-prop-${name}`">
          <SourceSettings :value="sourceOf(String(name))" :sources="sources" :fixed="property.source" :editable="!off(`props.${name}`)" @change="(value: SourceLiteral) => setProp(String(name), value)" />
        </UFormField>
        <UFormField v-else-if="property.type === 'class'" :label="property.label">
          <USelect
            :model-value="toSelect(String(literalOf(String(name)) ?? ''))"
            :items="withNone(t('website.instance.useDefault'), classes)"
            :disabled="off(`props.${name}`)"
            class="w-full"
            @update:model-value="(value: string) => setProp(String(name), fromSelect(value) || undefined)"
          />
        </UFormField>
        <p v-else-if="property.type === 'richtext'" class="text-xs text-muted">
          {{ t('website.instance.richtextHelp', { label: property.label }) }}
        </p>
      </template>
    </template>
  </div>
</template>
