<script setup lang="ts">
import {
  ABSOLUTE_UNITS,
  ANGLE_UNITS,
  FLUID_UNITS,
  FONT_FAMILY,
  GENERIC_FONTS,
  GLOBAL_KEYWORDS,
  LIMITS,
  RADIAL_SHAPES,
  RADIAL_SIZES,
  STOP_UNITS,
  TIME_UNITS,
  type ColorLike,
  type GradientStop,
  type LengthUnit,
  type LengthValue,
  type ShadowLayer,
  type StyleValue,
  type TrackSize,
  type ValueKind,
  type ValueSpec
} from '@shadestack/styles'
import StyleAreas from './StyleAreas.vue'
import StyleClip from './StyleClip.vue'
import StyleColor from './StyleColor.vue'
import StyleFilter from './StyleFilter.vue'
import StyleLength from './StyleLength.vue'
import StyleNumber from './StyleNumber.vue'
import { areaNameOf, choiceOf, choicesOf, itemSpecOf, nextItem, segmentedKeywords, startingList, startingStateNumber, startingValue, stateNumberUnit, unitsOf, type IslandNumber, type ValueChoice, type VariableChoice } from './styles'

/**
 * One property's value in the style panel (editor plan C3, decision 0015): first the kind of value (a length, a
 * keyword, a colour, a variable…) among those the property takes (`spec`), then that kind's own fields. Nothing is
 * free text: each field gives a typed value, and each finished edit (a field left, a choice made) is emitted whole as
 * one change. `modelValue` is the value set in the rule being edited; without one, `shown` (the value that applies
 * there now) is what the fields start from, and editing them sets it here. With neither, the property shows as not
 * set: picking a kind of value (or a keyword) sets it. A property that takes a list (`translate`,
 * `transition-property`) edits its items one by one; `rotate` takes an angle, or an axis and an angle. Inside a client
 * island with a number that has a range (`numbers`), a property that takes it may follow that number, between two ends.
 */
const props = defineProps<{
  modelValue: StyleValue | null
  spec: ValueSpec
  /** The site's variables; the ones of types the property takes are offered. */
  variables: readonly VariableChoice[]
  label: string
  /** What applies here when nothing is set (from another rule), to start from. */
  shown?: StyleValue | null
  /** Icons for some of its keywords (`KEYWORD_ICONS`), shown on their buttons. */
  icons?: Readonly<Record<string, string>>
  /** Of many keywords, the ones shown as buttons (`PRIMARY_KEYWORDS`); the others are in the menu beside them. */
  primary?: readonly string[]
  /** The numbers with a range of the island around the element, which the value may follow. */
  numbers?: readonly IslandNumber[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: StyleValue] }>()
const { t } = useI18n()

type Of<K extends ValueKind> = Extract<StyleValue, { kind: K }>

const choices = computed<(ValueChoice | 'list')[]>(() => choicesOf(props.spec, !!props.numbers?.length))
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
const gradient = computed<Of<'gradient' | 'radial-gradient'> | null>(() => (current.value?.kind === 'gradient' || current.value?.kind === 'radial-gradient' ? current.value : null))
const linear = computed<Of<'gradient'> | null>(() => (current.value?.kind === 'gradient' ? current.value : null))
const radial = computed<Of<'radial-gradient'> | null>(() => (current.value?.kind === 'radial-gradient' ? current.value : null))
const calc = computed<Of<'calc'> | null>(() => (current.value?.kind === 'calc' ? current.value : null))
const shadow = computed<Of<'shadow'> | null>(() => (current.value?.kind === 'shadow' ? current.value : null))
const tracks = computed<Of<'tracks'> | null>(() => (current.value?.kind === 'tracks' ? current.value : null))
const placement = computed<Of<'placement'> | null>(() => (current.value?.kind === 'placement' ? current.value : null))
const ratio = computed<Of<'ratio'> | null>(() => (current.value?.kind === 'ratio' ? current.value : null))
const list = computed<Of<'list'> | null>(() => (current.value?.kind === 'list' ? current.value : null))
const stateNumber = computed<Of<'state-number'> | null>(() => (current.value?.kind === 'state-number' ? current.value : null))
const numberItems = computed(() => (props.numbers ?? []).map((item: IslandNumber) => ({ label: `${item.name} (${item.range.min}–${item.range.max})`, value: item.name })))
/** The ends a number from the island may have here: the property's range, in its unit. */
const numberEnds = computed(() => stateNumberUnit(props.spec)?.range ?? {})
/** Follows another of the island's numbers: its ends start again from that number's range. */
function withFollowed(name: string) {
  const state = props.numbers?.find((item: IslandNumber) => item.name === name)
  const value = state ? startingStateNumber(props.spec, state) : null
  if (value) set(value)
}
/** One end or the rest changed: the rest stays between the ends. */
function withNumberEnd(value: Of<'state-number'>, part: 'min' | 'max' | 'rest', number: number | null) {
  if (number === null) return
  const next = { ...value, [part]: number }
  if (next.min >= next.max) return
  set({ ...next, rest: Math.min(next.max, Math.max(next.min, next.rest)) })
}

function start(next: ValueChoice | 'list'): StyleValue | null {
  if (next === 'list') return startingList(props.spec, offeredVariables.value)
  if (next === 'state-number') return props.numbers?.[0] ? startingStateNumber(props.spec, props.numbers[0]) : null
  return startingValue(next, props.spec, offeredVariables.value)
}

function pickChoice(next: ValueChoice | 'list') {
  const value = start(next)
  if (value) emit('update:modelValue', value)
}

const set = (value: StyleValue) => emit('update:modelValue', value)
const keywordItems = computed(() => [...(props.spec.keywords ?? []), ...GLOBAL_KEYWORDS])

/** What applies comes from another rule (nothing set here): the fields show it muted until it is changed. */
const inherited = computed(() => !props.modelValue && !!current.value)
/** A short list of keywords is buttons side by side (`segmentedKeywords`), each pressed when it is the value. */
const segmented = computed(() => segmentedKeywords(props.spec, props.icons, props.primary))
const keyword = computed(() => (current.value?.kind === 'keyword' ? current.value.value : null))
/** The buttons: the keywords offered, and the one in use when it isn't among them (picked from the menu, `inherit`). */
const buttons = computed(() => (segmented.value && keyword.value && !segmented.value.includes(keyword.value) ? [...segmented.value, keyword.value] : segmented.value ?? []))
/** A property whose usual value is a size starts as an empty size field: typing a number sets it. */
const startsAsLength = computed(() => choices.value[0] === 'length')

/**
 * The menu beside the field: the kinds of value the property takes, the one shown ticked; then its keywords to pick at
 * once (`auto`), or for buttons side by side the keywords every property takes (`inherit`…). None for a property
 * with nothing more to choose.
 */
const kindMenu = computed(() => {
  const kinds = choices.value.length > 1
    ? choices.value.map(item => ({
        label: t(`website.styles.kinds.${item === 'list' && props.spec.axis ? 'axis' : item}`),
        icon: item === choice.value && current.value ? 'i-lucide-check' : undefined,
        disabled: item === 'var' && !offeredVariables.value.length,
        onSelect: () => pickChoice(item)
      }))
    : []
  const others = segmented.value ? (props.spec.keywords ?? []).filter(item => !segmented.value!.includes(item)) : []
  const quick = segmented.value ? [...others, ...GLOBAL_KEYWORDS] : !keywordsOnly.value ? (props.spec.keywords ?? []).slice(0, 6) : []
  const keywords = quick.map(value => ({ label: value, icon: keyword.value === value ? 'i-lucide-check' : undefined, onSelect: () => set({ kind: 'keyword', value }) }))
  return [kinds, keywords].filter(group => group.length > 0)
})
const px = (value: number): LengthValue => ({ kind: 'length', value, unit: 'px' })

// ─── kinds with parts ────────────────────────────────────────────────────────────────────────────

function withLayer(value: Of<'shadow'>, index: number, patch: Partial<ShadowLayer> | null) {
  const layers = [...value.layers]
  if (patch === null) layers.splice(index, 1)
  else layers[index] = { ...layers[index]!, ...patch }
  set({ ...value, layers })
}
/** A text shadow (`text-shadow`) has no spread and is never inset. */
const textShadow = computed(() => !!props.spec.textShadow && !props.spec.shadow)
const shadowParts = computed(() => (textShadow.value ? (['x', 'y', 'blur'] as const) : (['x', 'y', 'blur', 'spread'] as const)))
const newLayer = (): ShadowLayer => ({ x: px(0), y: px(4), blur: px(12), color: { kind: 'color', hex: '#00000026' } })

function withStop(value: Of<'gradient' | 'radial-gradient'>, index: number, patch: { color?: ColorLike, at?: GradientStop['at'] | null } | null) {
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

/** Where a stop sits: a percentage of the gradient line, or a length (a dot one pixel wide). */
const STOP_PLACE_UNITS = ['%', ...STOP_UNITS] as const
type StopPlaceUnit = typeof STOP_PLACE_UNITS[number]
/** Named here: the template reads an imported value as a ref, so `typeof` fails there. */
type RadialShape = typeof RADIAL_SHAPES[number]
type RadialSize = typeof RADIAL_SIZES[number]
const placeUnit = (at: GradientStop['at']): StopPlaceUnit => (at === undefined || typeof at === 'number' ? '%' : at.unit as StopPlaceUnit)
const placeNumber = (at: GradientStop['at']): number | null => (at === undefined ? null : typeof at === 'number' ? at : at.value)
/** A stop's place changed: its number (null: none, so CSS spreads it) in `unit`. */
function withPlace(value: Of<'gradient' | 'radial-gradient'>, index: number, number: number | null, unit: StopPlaceUnit) {
  withStop(value, index, { at: number === null ? null : unit === '%' ? number : { kind: 'length', value: number, unit } })
}
/** A stop's unit changed: its number stays (a percentage at most 100); a stop without one starts at 0. */
function withPlaceUnit(value: Of<'gradient' | 'radial-gradient'>, index: number, unit: StopPlaceUnit) {
  const number = placeNumber(value.stops[index]?.at) ?? 0
  withPlace(value, index, unit === '%' ? Math.min(number, 100) : number, unit)
}
function withRepeating(value: Of<'gradient' | 'radial-gradient'>, repeating: boolean) {
  const { repeating: _repeating, ...rest } = value
  set(repeating ? { ...rest, repeating } : rest)
}
const shapeItems = computed(() => RADIAL_SHAPES.map(shape => ({ label: t(`website.styles.gradient.shapes.${shape}`), value: shape })))
const sizeItems = computed(() => RADIAL_SIZES.map(size => ({ label: t(`website.styles.gradient.sizes.${size}`), value: size })))
/** The centre's place in percent: fixed, or where it rests while the pointer isn't followed. */
const centreOf = (value: Of<'radial-gradient'>) => (value.position === 'pointer' ? value.rest : value.position) ?? { x: 50, y: 50 }
/** The gradient with its centre (or its rest) at `centre`, following the pointer or not; the middle is not stored. */
function placed(value: Of<'radial-gradient'>, centre: { x: number, y: number }, follows: boolean): Of<'radial-gradient'> {
  const { position: _position, rest: _rest, ...others } = value
  const middle = centre.x === 50 && centre.y === 50
  if (follows) return middle ? { ...others, position: 'pointer' } : { ...others, position: 'pointer', rest: centre }
  return middle ? others : { ...others, position: centre }
}
/** The centre's place across or down, in percent (empty: the middle); in the middle on both axes, none is stored. */
function withCentre(value: Of<'radial-gradient'>, axis: 'x' | 'y', number: number | null) {
  set(placed(value, { ...centreOf(value), [axis]: number ?? 50 }, value.position === 'pointer'))
}
/** Whether the centre follows the pointer; where it was is where it rests, and back. */
const withFollowing = (value: Of<'radial-gradient'>, follows: boolean) => set(placed(value, centreOf(value), follows))
const operatorItems = computed(() => [{ label: t('website.styles.calc.plus'), value: '+' as const }, { label: t('website.styles.calc.minus'), value: '-' as const }])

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
/** What a list's item takes, by its place (`itemSpecOf`). */
const itemSpec = (index: number): ValueSpec => itemSpecOf(props.spec, index)

// ─── fonts, text and image paths ─────────────────────────────────────────────────────────────────

const fontsTyped = ref('')
const textTyped = ref('')
watch(current, (value) => {
  if (value?.kind === 'font') fontsTyped.value = value.families.join(', ')
  else if (value?.kind === 'string') textTyped.value = value.value
  else if (value?.kind === 'image' && 'path' in value) textTyped.value = value.path
  else if (value?.kind === 'area') textTyped.value = value.name
}, { immediate: true })

/** A grid area's typed name, set when it is one; otherwise the field shows the name it held. */
function commitArea() {
  const name = areaNameOf(textTyped.value)
  if (name) set({ kind: 'area', name })
  else textTyped.value = current.value?.kind === 'area' ? current.value.name : ''
}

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
  <div class="flex w-full min-w-0 items-start gap-1">
    <!-- What applies from another rule is shown muted (and italic), so a value set here stands out. -->
    <div class="flex min-w-0 flex-1 flex-col gap-1.5" :class="inherited ? '[&_button]:italic [&_input]:text-muted [&_input]:italic' : ''" :data-inherited="inherited || undefined">
      <!-- One row of equal buttons (a word that doesn't fit is cut, whole in its tooltip). -->
      <div
        v-if="segmented"
        class="grid w-full rounded-md ring ring-default"
        :style="{ gridTemplateColumns: `repeat(${buttons.length}, minmax(0, 1fr))` }"
        role="group"
        :aria-label="label"
      >
        <UButton
          v-for="item in buttons"
          :key="item"
          :label="icons?.[item] ? undefined : item"
          :icon="icons?.[item]"
          :aria-label="icons?.[item] ? item : undefined"
          :title="item"
          :aria-pressed="keyword === item"
          :color="keyword === item ? 'primary' : 'neutral'"
          :variant="keyword === item ? (inherited ? 'soft' : 'solid') : 'ghost'"
          size="xs"
          class="min-w-0 justify-center rounded-none px-1 first:rounded-s-md last:rounded-e-md"
          :ui="{ label: 'truncate' }"
          :disabled="disabled"
          @click="set({ kind: 'keyword', value: item })"
        />
      </div>
      <template v-else-if="!current && !startsAsLength">
        <USelect
          v-if="keywordsOnly"
          :items="keywordItems"
          :placeholder="t('website.styles.notSet')"
          size="sm"
          :aria-label="label"
          :disabled="disabled"
          @update:model-value="(value: string) => set({ kind: 'keyword', value })"
        />
        <p v-else class="py-1 text-sm text-muted">
          {{ t('website.styles.notSet') }}
        </p>
      </template>
      <!-- One field for a size, empty or set: typing into the empty one keeps it (and its focus). -->
      <StyleLength
        v-if="!segmented && (current ? current.kind === 'length' : startsAsLength)"
        :model-value="current?.kind === 'length' ? current : null"
        :units="unitsOf(spec)"
        :label="label"
        placeholder="–"
        :disabled="disabled"
        @update:model-value="set"
      />
      <template v-if="current && !segmented">
        <USelect
          v-if="current.kind === 'keyword'"
          :model-value="current.value"
          :items="keywordItems"
          size="sm"
          :aria-label="label"
          :disabled="disabled"
          @update:model-value="(value: string) => set({ kind: 'keyword', value })"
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
        <div v-else-if="stateNumber" class="flex flex-col gap-1" data-testid="website-style-state-number">
          <USelect
            :model-value="stateNumber.state"
            :items="numberItems"
            size="sm"
            :aria-label="`${label}: ${t('website.styles.stateNumber.state')}`"
            :disabled="disabled"
            @update:model-value="withFollowed"
          />
          <div class="grid grid-cols-3 gap-1">
            <UFormField v-for="part in (['min', 'max', 'rest'] as const)" :key="part" :label="t(`website.styles.stateNumber.${part}`)" size="xs">
              <StyleNumber
                :model-value="stateNumber[part]"
                :label="`${label}: ${t(`website.styles.stateNumber.${part}`)}`"
                :min="numberEnds.min"
                :max="numberEnds.max"
                :suffix="stateNumber.unit"
                :disabled="disabled"
                @update:model-value="(number: number | null) => withNumberEnd(stateNumber!, part, number)"
              />
            </UFormField>
          </div>
          <p class="text-xs text-muted">{{ t('website.styles.stateNumber.hint') }}</p>
        </div>
        <div v-else-if="fluid" class="flex flex-col gap-1">
          <span class="text-xs text-muted">{{ t('website.styles.fluid.smallest') }}</span>
          <StyleLength :model-value="fluid.min" :units="FLUID_UNITS" :label="`${label}: ${t('website.styles.fluid.smallest')}`" :disabled="disabled" @update:model-value="(min: LengthValue) => set({ ...fluid!, min })" />
          <span class="text-xs text-muted">{{ t('website.styles.fluid.largest') }}</span>
          <StyleLength :model-value="fluid.max" :units="FLUID_UNITS" :label="`${label}: ${t('website.styles.fluid.largest')}`" :disabled="disabled" @update:model-value="(max: LengthValue) => set({ ...fluid!, max })" />
        </div>
        <div v-else-if="calc" class="flex flex-col gap-1">
          <StyleLength :model-value="calc.left" :units="unitsOf(spec)" :label="`${label}: ${t('website.styles.calc.first')}`" :disabled="disabled" @update:model-value="(left: LengthValue) => set({ ...calc!, left })" />
          <USelect
            :model-value="calc.operator"
            :items="operatorItems"
            size="xs"
            variant="soft"
            :aria-label="`${label}: ${t('website.styles.calc.operator')}`"
            :disabled="disabled"
            @update:model-value="(operator: '+' | '-') => set({ ...calc!, operator })"
          />
          <StyleLength :model-value="calc.right" :units="unitsOf(spec)" :label="`${label}: ${t('website.styles.calc.second')}`" :disabled="disabled" @update:model-value="(right: LengthValue) => set({ ...calc!, right })" />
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
            @update:model-value="(picked: { mediaId: string } | null | undefined) => picked && set({ kind: 'image', mediaId: picked.mediaId })"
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
          <UFormField v-if="linear" :label="t('website.styles.gradient.angle')" size="xs">
            <StyleNumber :model-value="linear.angle" :label="t('website.styles.gradient.angle')" :min="-360" :max="360" :disabled="disabled" @update:model-value="(angle: number | null) => angle !== null && set({ ...linear!, angle })" />
          </UFormField>
          <div v-if="radial" class="grid grid-cols-2 gap-1">
            <UFormField :label="t('website.styles.gradient.shape')" size="xs">
              <USelect :model-value="radial.shape ?? 'ellipse'" :items="shapeItems" size="sm" :aria-label="t('website.styles.gradient.shape')" :disabled="disabled" @update:model-value="(shape: RadialShape) => set({ ...radial!, shape })" />
            </UFormField>
            <UFormField :label="t('website.styles.gradient.size')" size="xs">
              <USelect :model-value="radial.size ?? 'farthest-corner'" :items="sizeItems" size="sm" :aria-label="t('website.styles.gradient.size')" :disabled="disabled" @update:model-value="(size: RadialSize) => set({ ...radial!, size })" />
            </UFormField>
            <USwitch :model-value="radial.position === 'pointer'" :label="t('website.styles.gradient.followsPointer')" :description="radial.position === 'pointer' ? t('website.styles.gradient.followsPointerHelp') : undefined" :disabled="disabled" class="col-span-2" data-testid="website-gradient-pointer" @update:model-value="(follows: boolean) => withFollowing(radial!, follows)" />
            <UFormField :label="radial.position === 'pointer' ? t('website.styles.gradient.restX') : t('website.styles.gradient.x')" size="xs">
              <StyleNumber :model-value="centreOf(radial).x" optional :min="0" :max="100" :label="radial.position === 'pointer' ? t('website.styles.gradient.restX') : t('website.styles.gradient.x')" :disabled="disabled" @update:model-value="(x: number | null) => withCentre(radial!, 'x', x)" />
            </UFormField>
            <UFormField :label="radial.position === 'pointer' ? t('website.styles.gradient.restY') : t('website.styles.gradient.y')" size="xs">
              <StyleNumber :model-value="centreOf(radial).y" optional :min="0" :max="100" :label="radial.position === 'pointer' ? t('website.styles.gradient.restY') : t('website.styles.gradient.y')" :disabled="disabled" @update:model-value="(y: number | null) => withCentre(radial!, 'y', y)" />
            </UFormField>
          </div>
          <UCheckbox :model-value="!!gradient.repeating" :label="t('website.styles.gradient.repeating')" :disabled="disabled" @update:model-value="(repeating: boolean | 'indeterminate') => withRepeating(gradient!, repeating === true)" />
          <div v-for="(stop, index) in gradient.stops" :key="index" class="flex items-start gap-1">
            <StyleColor :model-value="stop.color" :variables="colourVariables" :label="t('website.styles.gradient.stop', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(color: ColorLike) => withStop(gradient!, index, { color })" />
            <UFieldGroup class="w-36 shrink-0">
              <StyleNumber :model-value="placeNumber(stop.at)" optional :min="0" :max="placeUnit(stop.at) === '%' ? 100 : 10000" :label="t('website.styles.gradient.at', { number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(at: number | null) => withPlace(gradient!, index, at, placeUnit(stop.at))" />
              <USelect
                :model-value="placeUnit(stop.at)"
                :items="[...STOP_PLACE_UNITS]"
                size="sm"
                class="w-16"
                :aria-label="t('website.styles.gradient.unit', { number: Number(index) + 1 })"
                :disabled="disabled"
                @update:model-value="(unit: StopPlaceUnit) => withPlaceUnit(gradient!, index, unit)"
              />
            </UFieldGroup>
            <UButton v-if="gradient.stops.length > 2" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withStop(gradient!, index, null)" />
          </div>
          <UButton v-if="gradient.stops.length < LIMITS.gradientStops" icon="i-lucide-plus" :label="t('website.styles.gradient.add')" color="neutral" variant="ghost" size="xs" :disabled="disabled" @click="set({ ...gradient!, stops: [...gradient!.stops, { color: { kind: 'color', hex: '#ffffff' } }] })" />
        </div>
        <div v-else-if="shadow" class="flex flex-col gap-2">
          <div v-for="(layer, index) in shadow.layers" :key="index" class="flex flex-col gap-1 rounded-md border border-default p-2">
            <div class="grid grid-cols-2 gap-1">
              <StyleLength v-for="part in shadowParts" :key="part" :model-value="layer[part] ?? px(0)" :units="ABSOLUTE_UNITS" :label="t(`website.styles.shadow.${part}`)" :disabled="disabled" @update:model-value="(length: LengthValue) => withLayer(shadow!, index, { [part]: length })" />
            </div>
            <StyleColor :model-value="layer.color" :variables="colourVariables" :label="t('website.styles.shadow.color')" :disabled="disabled" @update:model-value="(color: ColorLike) => withLayer(shadow!, index, { color })" />
            <div class="flex items-center justify-between">
              <UCheckbox v-if="!textShadow" :model-value="!!layer.inset" :label="t('website.styles.shadow.inset')" :disabled="disabled" @update:model-value="(inset: boolean | 'indeterminate') => withLayer(shadow!, index, { inset: inset === true })" />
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
        <StyleAreas v-else-if="current.kind === 'areas'" :model-value="current" :label="label" :disabled="disabled" @update:model-value="set" />
        <UInput
          v-else-if="current.kind === 'area'"
          v-model="textTyped"
          size="sm"
          placeholder="main"
          :aria-label="label"
          :disabled="disabled"
          @change="commitArea"
          @keydown.enter="commitArea"
        />
        <StyleFilter v-else-if="current.kind === 'filter'" :model-value="current" :colour-variables="colourVariables" :label="label" :disabled="disabled" @update:model-value="set" />
        <StyleClip v-else-if="current.kind === 'clip'" :model-value="current" :label="label" :disabled="disabled" @update:model-value="set" />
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
            <StyleValueInput :model-value="item" :spec="itemSpec(Number(index))" :variables="variables" :label="t('website.styles.item', { label, number: Number(index) + 1 })" :disabled="disabled" @update:model-value="(next: StyleValue) => withItem(list!, index, next)" />
            <UButton v-if="!spec.axis && list.items.length > 1" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="withItem(list!, index, null)" />
          </div>
          <UButton
            v-if="!spec.axis && list.items.length < (spec.list?.max ?? 1)"
            icon="i-lucide-plus"
            :label="t('website.styles.addItem')"
            color="neutral"
            variant="ghost"
            size="xs"
            :disabled="disabled"
            @click="set({ ...list!, items: [...list!.items, nextItem(spec, list!.items)] })"
          />
        </div>
      </template>
    </div>
    <UDropdownMenu v-if="kindMenu.length" :items="kindMenu" :content="{ align: 'end' }" :disabled="disabled">
      <UButton
        icon="i-lucide-ellipsis-vertical"
        color="neutral"
        variant="ghost"
        size="xs"
        class="shrink-0"
        :aria-label="`${label}: ${t('website.styles.kind')}`"
        :title="`${label}: ${t('website.styles.kind')}`"
        :disabled="disabled"
      />
    </UDropdownMenu>
  </div>
</template>
