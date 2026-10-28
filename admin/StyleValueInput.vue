<script setup lang="ts">
import {
  ABSOLUTE_UNITS,
  ANGLE_UNITS,
  FLUID_UNITS,
  FONT_FAMILY,
  GENERIC_FONTS,
  GLOBAL_KEYWORDS,
  LIMITS,
  TIME_UNITS,
  type ColorLike,
  type LengthUnit,
  type LengthValue,
  type ShadowLayer,
  type StyleValue,
  type TrackSize,
  type ValueSpec
} from '@shadestack/styles'
import StyleColor from './StyleColor.vue'
import StyleLength from './StyleLength.vue'
import StyleNumber from './StyleNumber.vue'
import { choiceOf, startingValue, unitsOf, valueChoices, type ValueChoice, type VariableChoice } from './styles'

/**
 * One property's value in the style panel (editor plan C3, decision 0015): first the kind of value (a length, a
 * keyword, a colour, a variable…) among those the property takes (`spec`), then that kind's own fields. Nothing is
 * free text: each field gives a typed value, and each finished edit (a field left, a choice made) is emitted whole as
 * one change. `modelValue` is the value set in the rule being edited; without one, `shown` (the value that applies
 * there now) is what the fields start from, and editing them sets it here. With neither, the property shows as not
 * set: picking a kind of value (or a keyword) sets it. A property that takes a list (`translate`,
 * `transition-property`) edits its items one by one.
 */
const props = defineProps<{
  modelValue: StyleValue | null
  spec: ValueSpec
  /** The site's variables; the ones of types the property takes are offered. */
  variables: readonly VariableChoice[]
  label: string
  /** What applies here when nothing is set (from another rule), to start from. */
  shown?: StyleValue | null
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: StyleValue] }>()
const { t } = useI18n()

type Of<K extends StyleValue['kind']> = Extract<StyleValue, { kind: K }>

const choices = computed<(ValueChoice | 'list')[]>(() => (props.spec.list ? ['list', 'keyword'] : valueChoices(props.spec)))
const offeredVariables = computed<VariableChoice[]>(() => props.variables.filter((variable: VariableChoice) => props.spec.vars?.includes(variable.type)))
const colourVariables = computed<VariableChoice[]>(() => props.variables.filter((variable: VariableChoice) => variable.type === 'color'))
const variableItems = computed(() => offeredVariables.value.map(variable => ({ label: variable.label ? `${variable.label} (--${variable.name})` : `--${variable.name}`, value: variable.name })))

/** The value the fields show: the one set here, else what applies; null (not set) when neither. */
const current = computed<StyleValue | null>(() => {
  const fits = (value: StyleValue | null | undefined) => value && (value.kind === 'list' ? !!props.spec.list : choices.value.includes(value.kind as ValueChoice))
  if (fits(props.modelValue)) return props.modelValue
  if (fits(props.shown)) return props.shown!
  return null
})
/** A property that only takes keywords is set by picking one; others by picking the kind of value first. */
const keywordsOnly = computed(() => choices.value.length === 1 && choices.value[0] === 'keyword')
const choice = computed(() => (current.value?.kind === 'list' ? 'list' : current.value ? choiceOf(current.value) : choices.value[0]!))

// The value shown, by its kind: what that kind's fields edit.
const fluid = computed<Of<'fluid'> | null>(() => (current.value?.kind === 'fluid' ? current.value : null))
const measure = computed<Of<'angle' | 'time'> | null>(() => (current.value?.kind === 'angle' || current.value?.kind === 'time' ? current.value : null))
const image = computed<Of<'image'> | null>(() => (current.value?.kind === 'image' ? current.value : null))
const gradient = computed<Of<'gradient'> | null>(() => (current.value?.kind === 'gradient' ? current.value : null))
const shadow = computed<Of<'shadow'> | null>(() => (current.value?.kind === 'shadow' ? current.value : null))
const tracks = computed<Of<'tracks'> | null>(() => (current.value?.kind === 'tracks' ? current.value : null))
const placement = computed<Of<'placement'> | null>(() => (current.value?.kind === 'placement' ? current.value : null))
const ratio = computed<Of<'ratio'> | null>(() => (current.value?.kind === 'ratio' ? current.value : null))
const list = computed<Of<'list'> | null>(() => (current.value?.kind === 'list' ? current.value : null))

function start(next: ValueChoice | 'list'): StyleValue | null {
  if (next === 'list') {
    const item = startingValue(props.spec.length ? 'length' : 'keyword', props.spec, offeredVariables.value)
    return item ? { kind: 'list', items: [item] } : null
  }
  return startingValue(next, props.spec, offeredVariables.value)
}

const choiceItems = computed(() => choices.value.map(item => ({ label: t(`website.styles.kinds.${item}`), value: item, disabled: item === 'var' && !offeredVariables.value.length })))
function pickChoice(next: ValueChoice | 'list') {
  const value = start(next)
  if (value) emit('update:modelValue', value)
}

const set = (value: StyleValue) => emit('update:modelValue', value)
const keywordItems = computed(() => [...(props.spec.keywords ?? []), ...GLOBAL_KEYWORDS])
const px = (value: number): LengthValue => ({ kind: 'length', value, unit: 'px' })

// ─── kinds with parts ────────────────────────────────────────────────────────────────────────────

function withLayer(value: Of<'shadow'>, index: number, patch: Partial<ShadowLayer> | null) {
  const layers = [...value.layers]
  if (patch === null) layers.splice(index, 1)
  else layers[index] = { ...layers[index]!, ...patch }
  set({ ...value, layers })
}
const SHADOW_PARTS = ['x', 'y', 'blur', 'spread'] as const
const newLayer = (): ShadowLayer => ({ x: px(0), y: px(4), blur: px(12), color: { kind: 'color', hex: '#00000026' } })

function withStop(value: Of<'gradient'>, index: number, patch: { color?: ColorLike, at?: number | null } | null) {
  const stops = [...value.stops]
  if (patch === null) {
    stops.splice(index, 1)
  } else {
    const { at, ...rest } = patch
    const next = { ...stops[index]!, ...rest }
    if (at === null) delete next.at
    else if (at !== undefined) next.at = at
    stops[index] = next
  }
  set({ ...value, stops })
}

/** What a grid track's length may use (`@shadestack/styles`' track check): a length, a percentage or a fraction. */
const TRACK_UNITS: readonly LengthUnit[] = [...ABSOLUTE_UNITS, '%', 'fr']
const MINIMUM_UNITS: readonly LengthUnit[] = [...ABSOLUTE_UNITS, '%']
const TRACK_KEYWORDS = ['auto', 'min-content', 'max-content']
type TrackChoice = 'length' | 'keyword' | 'minmax'
const trackChoiceItems = computed(() => (['length', 'keyword', 'minmax'] as const).map(item => ({ label: t(`website.styles.tracks.${item}`), value: item })))
function trackOf(next: TrackChoice): TrackSize {
  if (next === 'keyword') return { kind: 'keyword', value: 'auto' }
  if (next === 'minmax') return { kind: 'minmax', min: { kind: 'length', value: 10, unit: 'rem' }, max: { kind: 'length', value: 1, unit: 'fr' } }
  return { kind: 'length', value: 1, unit: 'fr' }
}
function withTrack(value: Of<'tracks'>, index: number, track: TrackSize | null) {
  const next = [...value.tracks]
  if (track === null) next.splice(index, 1)
  else next[index] = track
  set({ ...value, tracks: next })
}
/** A `minmax()` track's end changed: the other end stays. */
function withEnd(value: Of<'tracks'>, index: number, end: 'min' | 'max', length: LengthValue) {
  const track = value.tracks[index]
  if (track?.kind === 'minmax') withTrack(value, index, { ...track, [end]: length })
}
const repeatItems = computed(() => [
  { label: t('website.styles.tracks.once'), value: 'once' },
  { label: 'auto-fit', value: 'auto-fit' },
  { label: 'auto-fill', value: 'auto-fill' },
  ...[2, 3, 4, 6, 12].map(times => ({ label: t('website.styles.tracks.times', { times }), value: String(times) }))
])
function setRepeat(value: Of<'tracks'>, picked: string) {
  const { repeat: _repeat, ...rest } = value
  set(picked === 'once' ? rest : { ...rest, repeat: picked === 'auto-fit' || picked === 'auto-fill' ? picked : Number(picked) })
}

const PLACEMENT_PARTS = ['start', 'end', 'span'] as const
function withLine(value: Of<'placement'>, part: typeof PLACEMENT_PARTS[number], line: number | null) {
  const { [part]: _old, ...rest } = value
  set(line === null ? rest : { ...rest, [part]: line })
}

function withItem(value: Of<'list'>, index: number, item: StyleValue | null) {
  const items = [...value.items]
  if (item === null) items.splice(index, 1)
  else if (item.kind !== 'list') items[index] = item
  set({ ...value, items })
}
/** A list's item takes the property's kinds, one value at a time. */
const itemSpec = computed<ValueSpec>(() => {
  const { list: _list, position: _position, ...rest } = props.spec
  return rest
})

// ─── fonts, text and image paths ─────────────────────────────────────────────────────────────────

const fontsTyped = ref('')
const textTyped = ref('')
watch(current, (value) => {
  if (value?.kind === 'font') fontsTyped.value = value.families.join(', ')
  else if (value?.kind === 'string') textTyped.value = value.value
  else if (value?.kind === 'image' && 'path' in value) textTyped.value = value.path
}, { immediate: true })

function commitFonts() {
  const families = fontsTyped.value.split(',').map(family => family.trim()).filter(family => FONT_FAMILY.test(family) || (GENERIC_FONTS as readonly string[]).includes(family)).slice(0, LIMITS.fontFamilies)
  if (!families.length) {
    fontsTyped.value = current.value?.kind === 'font' ? current.value.families.join(', ') : ''
    return
  }
  set({ kind: 'font', families })
}
</script>

<template>
  <div class="flex w-full min-w-0 flex-col gap-1.5">
    <template v-if="!current">
      <USelect
        v-if="keywordsOnly"
        :items="keywordItems"
        :placeholder="t('website.styles.notSet')"
        size="sm"
        :aria-label="label"
        :disabled="disabled"
        @update:model-value="(value: string) => set({ kind: 'keyword', value })"
      />
      <USelect
        v-else
        :items="choiceItems"
        :placeholder="t('website.styles.notSet')"
        size="sm"
        :aria-label="`${label}: ${t('website.styles.kind')}`"
        :disabled="disabled"
        @update:model-value="pickChoice"
      />
    </template>
    <USelect
      v-else-if="choices.length > 1"
      :model-value="choice"
      :items="choiceItems"
      size="xs"
      variant="soft"
      :aria-label="`${label}: ${t('website.styles.kind')}`"
      :disabled="disabled"
      @update:model-value="pickChoice"
    />
    <template v-if="current">
      <USelect
        v-if="current.kind === 'keyword'"
        :model-value="current.value"
        :items="keywordItems"
        size="sm"
        :aria-label="label"
        :disabled="disabled"
        @update:model-value="(value: string) => set({ kind: 'keyword', value })"
      />
      <StyleLength
        v-else-if="current.kind === 'length'"
        :model-value="current"
        :units="unitsOf(spec)"
        :label="label"
        :disabled="disabled"
        @update:model-value="set"
      />
      <StyleNumber
        v-else-if="current.kind === 'number'"
        :model-value="current.value"
        :label="label"
        :integer="spec.number?.integer"
        :min="spec.number?.min"
        :max="spec.number?.max"
        :disabled="disabled"
        @update:model-value="(value: number | null) => value !== null && set({ kind: 'number', value })"
      />
      <StyleColor
        v-else-if="current.kind === 'color'"
        :model-value="current"
        :variables="[]"
        :label="label"
        :disabled="disabled"
        @update:model-value="set"
      />
      <USelect
        v-else-if="current.kind === 'var'"
        :model-value="current.name"
        :items="variableItems"
        size="sm"
        :aria-label="label"
        :disabled="disabled"
        @update:model-value="(name: string) => set({ kind: 'var', name })"
      />
      <div v-else-if="fluid" class="flex flex-col gap-1">
        <span class="text-xs text-muted">{{ t('website.styles.fluid.smallest') }}</span>
        <StyleLength :model-value="fluid.min" :units="FLUID_UNITS" :label="`${label}: ${t('website.styles.fluid.smallest')}`" :disabled="disabled" @update:model-value="(min: LengthValue) => set({ ...fluid!, min })" />
        <span class="text-xs text-muted">{{ t('website.styles.fluid.largest') }}</span>
        <StyleLength :model-value="fluid.max" :units="FLUID_UNITS" :label="`${label}: ${t('website.styles.fluid.largest')}`" :disabled="disabled" @update:model-value="(max: LengthValue) => set({ ...fluid!, max })" />
      </div>
      <UInput
        v-else-if="current.kind === 'font'"
        v-model="fontsTyped"
        size="sm"
        :placeholder="t('website.styles.fontsHint')"
        :aria-label="label"
        :disabled="disabled"
        @change="commitFonts"
        @keydown.enter="commitFonts"
      />
      <UFieldGroup v-else-if="measure" class="w-full">
        <StyleNumber
          :model-value="measure.value"
          :label="label"
          :disabled="disabled"
          @update:model-value="(value: number | null) => value !== null && set({ ...measure!, value })"
        />
        <USelect
          :model-value="measure.unit"
          :items="measure.kind === 'angle' ? [...ANGLE_UNITS] : [...TIME_UNITS]"
          size="sm"
          class="w-20"
          :aria-label="`${label}: ${t('website.styles.unit')}`"
          :disabled="disabled"
          @update:model-value="(unit: string) => set({ ...measure!, unit } as StyleValue)"
        />
      </UFieldGroup>
      <div v-else-if="image" class="flex flex-col gap-1">
        <USelect
          :model-value="'mediaId' in image ? 'media' : 'path'"
          :items="[{ label: t('website.styles.image.media'), value: 'media' }, { label: t('website.styles.image.path'), value: 'path' }]"
          size="xs"
          variant="soft"
          :aria-label="`${label}: ${t('website.styles.kind')}`"
          :disabled="disabled"
          @update:model-value="(where: string) => where === 'path' && set({ kind: 'image', path: '/' })"
        />
        <FieldImage
          v-if="'mediaId' in image || !disabled"
          :model-value="'mediaId' in image ? { mediaId: image.mediaId } : null"
          :field="{ kind: 'image', name: 'image', label }"
          @update:model-value="(picked: { mediaId: string } | null) => picked && set({ kind: 'image', mediaId: picked.mediaId })"
        />
        <UInput
          v-if="'path' in image"
          v-model="textTyped"
          size="sm"
          placeholder="/images/hero.webp"
          :aria-label="label"
          :disabled="disabled"
          @change="set({ kind: 'image', path: textTyped.trim() })"
        />
      </div>
      <div v-else-if="gradient" class="flex flex-col gap-1.5">
        <UFormField :label="t('website.styles.gradient.angle')" size="xs">
          <StyleNumber :model-value="gradient.angle" :label="t('website.styles.gradient.angle')" :min="-360" :max="360" :disabled="disabled" @update:model-value="(angle: number | null) => angle !== null && set({ ...gradient!, angle })" />
        </UFormField>
        <div v-for="(stop, index) in gradient.stops" :key="index" class="flex items-start gap-1">
          <StyleColor :model-value="stop.color" :variables="colourVariables" :label="t('website.styles.gradient.stop', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(color: ColorLike) => withStop(gradient!, index, { color })" />
          <div class="w-20 shrink-0">
            <StyleNumber :model-value="stop.at" optional :min="0" :max="100" :label="t('website.styles.gradient.at', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(at: number | null) => withStop(gradient!, index, { at })" />
          </div>
          <UButton v-if="gradient.stops.length > 2" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withStop(gradient!, index, null)" />
        </div>
        <UButton v-if="gradient.stops.length < LIMITS.gradientStops" icon="i-lucide-plus" :label="t('website.styles.gradient.add')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="set({ ...gradient!, stops: [...gradient!.stops, { color: { kind: 'color', hex: '#ffffff' } }] })" />
      </div>
      <div v-else-if="shadow" class="flex flex-col gap-2">
        <div v-for="(layer, index) in shadow.layers" :key="index" class="flex flex-col gap-1 rounded-md border border-default p-2">
          <div class="grid grid-cols-2 gap-1">
            <StyleLength v-for="part in SHADOW_PARTS" :key="part" :model-value="layer[part] ?? px(0)" :units="ABSOLUTE_UNITS" :label="t(`website.styles.shadow.${part}`)" :disabled="disabled" @update:model-value="(length: LengthValue) => withLayer(shadow!, index, { [part]: length })" />
          </div>
          <StyleColor :model-value="layer.color" :variables="colourVariables" :label="t('website.styles.shadow.color')" :disabled="disabled" @update:model-value="(color: ColorLike) => withLayer(shadow!, index, { color })" />
          <div class="flex items-center justify-between">
            <UCheckbox :model-value="!!layer.inset" :label="t('website.styles.shadow.inset')" :disabled="disabled" @update:model-value="(inset: boolean | 'indeterminate') => withLayer(shadow!, index, { inset: inset === true })" />
            <UButton v-if="shadow.layers.length > 1" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withLayer(shadow!, index, null)" />
          </div>
        </div>
        <UButton v-if="shadow.layers.length < LIMITS.shadowLayers" icon="i-lucide-plus" :label="t('website.styles.shadow.add')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="set({ ...shadow!, layers: [...shadow!.layers, newLayer()] })" />
      </div>
      <div v-else-if="tracks" class="flex flex-col gap-1.5">
        <USelect :model-value="tracks.repeat === undefined ? 'once' : String(tracks.repeat)" :items="repeatItems" size="sm" :aria-label="t('website.styles.tracks.repeat')" :disabled="disabled" @update:model-value="(picked: string) => setRepeat(tracks!, picked)" />
        <div v-for="(track, index) in tracks.tracks" :key="index" class="flex flex-col gap-1 rounded-md border border-default p-2">
          <div class="flex items-center gap-1">
            <USelect :model-value="track.kind" :items="trackChoiceItems" size="xs" variant="soft" class="flex-1" :aria-label="t('website.styles.tracks.track', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(picked: TrackChoice) => withTrack(tracks!, index, trackOf(picked))" />
            <UButton v-if="tracks.tracks.length > 1" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withTrack(tracks!, index, null)" />
          </div>
          <StyleLength v-if="track.kind === 'length'" :model-value="track" :units="TRACK_UNITS" :label="t('website.styles.tracks.track', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(length: LengthValue) => withTrack(tracks!, index, length)" />
          <USelect v-else-if="track.kind === 'keyword'" :model-value="track.value" :items="TRACK_KEYWORDS" size="sm" :aria-label="t('website.styles.tracks.track', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(value: string) => withTrack(tracks!, index, { kind: 'keyword', value })" />
          <template v-else-if="track.kind === 'minmax' && track.min.kind === 'length' && track.max.kind === 'length'">
            <StyleLength :model-value="track.min" :units="MINIMUM_UNITS" :label="t('website.styles.tracks.min')" :disabled="disabled" @update:model-value="(length: LengthValue) => withEnd(tracks!, index, 'min', length)" />
            <StyleLength :model-value="track.max" :units="TRACK_UNITS" :label="t('website.styles.tracks.max')" :disabled="disabled" @update:model-value="(length: LengthValue) => withEnd(tracks!, index, 'max', length)" />
          </template>
        </div>
        <UButton v-if="tracks.tracks.length < LIMITS.tracks" icon="i-lucide-plus" :label="t('website.styles.tracks.add')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="set({ ...tracks!, tracks: [...tracks!.tracks, trackOf('length')] })" />
      </div>
      <div v-else-if="placement" class="grid grid-cols-3 gap-1">
        <UFormField v-for="part in PLACEMENT_PARTS" :key="part" :label="t(`website.styles.placement.${part}`)" size="xs">
          <StyleNumber
            :model-value="placement[part]"
            optional
            integer
            :min="part === 'span' ? 1 : -100"
            :max="100"
            :label="t(`website.styles.placement.${part}`)"
            :disabled="disabled"
            @update:model-value="(line: number | null) => withLine(placement!, part, line)"
          />
        </UFormField>
      </div>
      <UFieldGroup v-else-if="ratio" class="w-full">
        <StyleNumber :model-value="ratio.width" :min="0.01" :label="t('website.styles.ratio.width')" :disabled="disabled" @update:model-value="(width: number | null) => width !== null && set({ ...ratio!, width })" />
        <StyleNumber :model-value="ratio.height" :min="0.01" :label="t('website.styles.ratio.height')" :disabled="disabled" @update:model-value="(height: number | null) => height !== null && set({ ...ratio!, height })" />
      </UFieldGroup>
      <UInput
        v-else-if="current.kind === 'string'"
        v-model="textTyped"
        size="sm"
        :maxlength="LIMITS.contentLength"
        :aria-label="label"
        :disabled="disabled"
        @change="set({ kind: 'string', value: textTyped })"
      />
      <div v-else-if="list" class="flex flex-col gap-1.5">
        <div v-for="(item, index) in list.items" :key="index" class="flex items-start gap-1">
          <StyleValueInput :model-value="item" :spec="itemSpec" :variables="variables" :label="t('website.styles.item', { label, number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(next: StyleValue) => withItem(list!, index, next)" />
          <UButton v-if="list.items.length > 1" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withItem(list!, index, null)" />
        </div>
        <UButton
          v-if="list.items.length < (spec.list?.max ?? 1)"
          icon="i-lucide-plus"
          :label="t('website.styles.addItem')"
          color="neutral"
          variant="ghost"
          size="xs"
          :disabled="disabled"
          @click="set({ ...list!, items: [...list!.items, list!.items.at(-1)!] })"
        />
      </div>
    </template>
  </div>
</template>
