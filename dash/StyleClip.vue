<script setup lang="ts">
import { ABSOLUTE_UNITS, CLIP_RADII, CLIP_SHAPES, LIMITS, type ClipPoint, type ClipRadius, type ClipValue, type LengthUnit, type LengthValue } from '@shadestack/styles'
import StyleLength from './StyleLength.vue'

/**
 * A clip shape in the style panel (`clip-path`; decision 0015): `inset()`, `circle()`, `ellipse()` or `polygon()`,
 * each with its typed fields: lengths or percentages, a radius that may reach the closest or farthest side, a centre,
 * a polygon's points. Each change is emitted whole.
 */
const props = defineProps<{ modelValue: ClipValue, label: string, disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: ClipValue] }>()
const { t } = useI18n()

type Shape = ClipValue['shape']
const UNITS: readonly LengthUnit[] = [...ABSOLUTE_UNITS, '%']
const SIDES = ['top', 'right', 'bottom', 'left'] as const
const pct = (value: number): LengthValue => ({ kind: 'length', value, unit: '%' })
const shapeItems = computed(() => CLIP_SHAPES.map(shape => ({ label: t(`website.styles.clip.shapes.${shape}`), value: shape })))

/** A shape to start from when `shape` is picked. */
function shapeOf(shape: Shape): ClipValue {
  switch (shape) {
    case 'inset': return { kind: 'clip', shape, top: pct(0), right: pct(0), bottom: pct(0), left: pct(0) }
    case 'circle': return { kind: 'clip', shape, radius: pct(50) }
    case 'ellipse': return { kind: 'clip', shape, rx: pct(50), ry: pct(35) }
    case 'polygon': return { kind: 'clip', shape, points: [{ x: pct(50), y: pct(0) }, { x: pct(100), y: pct(100) }, { x: pct(0), y: pct(100) }] }
  }
}
const set = (value: ClipValue) => emit('update:modelValue', value)

/** A radius: a length, or as far as the closest or farthest side. */
const RADIUS_CHOICES = ['length', ...CLIP_RADII] as const
type RadiusChoice = typeof RADIUS_CHOICES[number]
const radiusItems = computed(() => RADIUS_CHOICES.map(choice => ({ label: t(`website.styles.clip.radii.${choice}`), value: choice })))
const radiusChoice = (radius: ClipRadius | undefined): RadiusChoice => (radius === undefined ? 'closest-side' : typeof radius === 'string' ? radius : 'length')
const radiusOf = (choice: RadiusChoice): ClipRadius => (choice === 'length' ? pct(50) : choice)

type Round = Extract<ClipValue, { shape: 'circle' | 'ellipse' }>
type RadiusPart = 'radius' | 'rx' | 'ry'
const radiusParts = (value: Round): RadiusPart[] => (value.shape === 'circle' ? ['radius'] : ['rx', 'ry'])
function radiusAt(value: Round, part: RadiusPart): ClipRadius | undefined {
  if (value.shape === 'circle') return part === 'radius' ? value.radius : undefined
  return part === 'rx' ? value.rx : part === 'ry' ? value.ry : undefined
}
function radiusLength(value: Round, part: RadiusPart): LengthValue | null {
  const radius = radiusAt(value, part)
  return typeof radius === 'object' ? radius : null
}
function withRadius(part: RadiusPart, radius: ClipRadius) {
  const value = props.modelValue
  if (value.shape === 'circle') set({ ...value, radius })
  else if (value.shape === 'ellipse') set(part === 'rx' ? { ...value, rx: radius } : { ...value, ry: radius })
}

/** The centre, in the middle when none is set; set to the middle on both axes, none is stored. */
const centreOf = (value: ClipValue): ClipPoint => ('at' in value && value.at ? value.at : { x: pct(50), y: pct(50) })
function withCentre(value: Round, axis: 'x' | 'y', length: LengthValue) {
  const { at: _at, ...rest } = value
  const at = { ...centreOf(value), [axis]: length }
  const middle = (part: LengthValue) => part.unit === '%' && part.value === 50
  set(middle(at.x) && middle(at.y) ? rest : { ...rest, at })
}

function withPoint(value: Extract<ClipValue, { shape: 'polygon' }>, index: number, point: ClipPoint | null) {
  const points = [...value.points]
  if (point === null) points.splice(index, 1)
  else points[index] = point
  set({ ...value, points })
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <USelect
      :model-value="modelValue.shape"
      :items="shapeItems"
      size="xs"
      variant="soft"
      :aria-label="`${label}: ${t('website.styles.clip.shape')}`"
      :disabled="disabled"
      @update:model-value="(shape: Shape) => set(shapeOf(shape))"
    />
    <template v-if="modelValue.shape === 'inset'">
      <div class="grid grid-cols-2 gap-1">
        <UFormField v-for="side in SIDES" :key="side" :label="t(`website.styles.clip.sides.${side}`)" size="xs">
          <StyleLength
            :model-value="modelValue[side]"
            :units="UNITS"
            :label="t(`website.styles.clip.sides.${side}`)"
            :disabled="disabled"
            @update:model-value="(length: LengthValue) => modelValue.shape === 'inset' && set({ ...modelValue, [side]: length })"
          />
        </UFormField>
      </div>
      <UFormField :label="t('website.styles.clip.round')" size="xs">
        <StyleLength
          :model-value="modelValue.round ?? { kind: 'length', value: 0, unit: 'px' }"
          :units="UNITS"
          :label="t('website.styles.clip.round')"
          :disabled="disabled"
          @update:model-value="(round: LengthValue) => modelValue.shape === 'inset' && set({ ...modelValue, round })"
        />
      </UFormField>
    </template>
    <template v-else-if="modelValue.shape === 'circle' || modelValue.shape === 'ellipse'">
      <UFormField v-for="part in radiusParts(modelValue)" :key="part" :label="t(`website.styles.clip.${part}`)" size="xs">
        <div class="flex flex-col gap-1">
          <USelect
            :model-value="radiusChoice(radiusAt(modelValue, part))"
            :items="radiusItems"
            size="xs"
            variant="soft"
            :aria-label="t(`website.styles.clip.${part}`)"
            :disabled="disabled"
            @update:model-value="(choice: RadiusChoice) => withRadius(part, radiusOf(choice))"
          />
          <StyleLength
            v-if="radiusLength(modelValue, part)"
            :model-value="radiusLength(modelValue, part)!"
            :units="UNITS"
            :label="t(`website.styles.clip.${part}`)"
            :disabled="disabled"
            @update:model-value="(length: LengthValue) => withRadius(part, length)"
          />
        </div>
      </UFormField>
      <div class="grid grid-cols-2 gap-1">
        <UFormField v-for="axis in (['x', 'y'] as const)" :key="axis" :label="t(`website.styles.clip.centre.${axis}`)" size="xs">
          <StyleLength
            :model-value="centreOf(modelValue)[axis]"
            :units="UNITS"
            :label="t(`website.styles.clip.centre.${axis}`)"
            :disabled="disabled"
            @update:model-value="(length: LengthValue) => (modelValue.shape === 'circle' || modelValue.shape === 'ellipse') && withCentre(modelValue, axis, length)"
          />
        </UFormField>
      </div>
    </template>
    <template v-else-if="modelValue.shape === 'polygon'">
      <div v-for="(point, index) in modelValue.points" :key="index" class="flex items-start gap-1">
        <StyleLength
          v-for="axis in (['x', 'y'] as const)"
          :key="axis"
          :model-value="point[axis]"
          :units="UNITS"
          :label="t(`website.styles.clip.point.${axis}`, { number: Number(index) + 1 })"
          :disabled="disabled"
          @update:model-value="(length: LengthValue) => modelValue.shape === 'polygon' && withPoint(modelValue, index, { ...point, [axis]: length })"
        />
        <UButton v-if="modelValue.points.length > 3" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.styles.remove')" :disabled="disabled" @click="modelValue.shape === 'polygon' && withPoint(modelValue, index, null)" />
      </div>
      <UButton
        v-if="modelValue.points.length < LIMITS.polygonPoints"
        icon="i-lucide-plus"
        :label="t('website.styles.clip.addPoint')"
        color="neutral"
        variant="ghost"
        size="xs"
        :disabled="disabled"
        @click="modelValue.shape === 'polygon' && set({ ...modelValue, points: [...modelValue.points, modelValue.points.at(-1)!] })"
      />
    </template>
  </div>
</template>
