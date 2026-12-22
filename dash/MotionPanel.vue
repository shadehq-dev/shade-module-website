<script setup lang="ts">
import { EASING_NAMES, ENDLESS_TRIGGERS, followsPointer, POINTER_LEAVE, REDUCED_MOTION, SELF_STARTED_TRIGGERS, type AnimatedInteraction, type Interaction, type InteractionKeyframe, type PointerTrigger, type Timing, type Trigger } from '@shadestack/interactions'
import type { StyleSheet } from '@shadestack/styles'
import type { TreeNode } from '@shadestack/tree'
import { fromSelect, toSelect, withNone } from './select-none'
import { changed, clickable, followsElsewhere, interactionsOf, isFromTo, newInteraction, partNumber, partValue, PRESETS, STATE_PARTS, TRIGGER_CHOICES, usedParts, withState, withTrigger, type Preset, type StatePart, type TriggerChoice } from './motion'

/**
 * The Motion tab (editor plan C7, decision 0015): the animations the selected element starts or animates. "Add an
 * animation" starts one from a preset (it animates the element when it comes into view); each can then be renamed, given
 * another trigger (one that can't repeat forever drops "Repeat forever"), more targets (picked in the structure panel: `pick` with its id, again or null to stop), a "from" and
 * a "to" state, its timing (repeating forever on hover or on what starts by itself, which needs the page's "Pause
 * animations"), the screens it plays on and what it does for visitors who ask for less motion, previewed on
 * the canvas (`preview`) and removed. Following the pointer (one node per tree) plays nothing: it has only what happens
 * when the pointer leaves, and the screens. Every change is one step of the editor's history (`change` with the tree's
 * interactions); `issues` are what the save would say, by the interaction's index in `interactions`.
 */
interface Props {
  node: TreeNode
  interactions: readonly Interaction[]
  sheet: StyleSheet
  labels: Record<string, { label: string }>
  editable: boolean
  picking: string | null
  issues: { index: number, message: string }[]
}
const props: Props = defineProps<Props>()
const emit = defineEmits<{ change: [interactions: Interaction[]], preview: [interaction: AnimatedInteraction], pick: [id: string | null] }>()
const { t } = useI18n()

const own = computed(() => interactionsOf(props.interactions, props.node.id))
const presetItems = computed(() => PRESETS.map(preset => ({ label: t(`website.motion.presets.${preset}`), value: preset })))
/** The triggers `interaction` may take: a click only on what takes clicks, the pointer only while no other follows it. */
const triggerItems = (interaction: Interaction) => TRIGGER_CHOICES
  .filter(on => (on !== 'click' || clickable(props.node)) && (on !== 'pointer' || !followsElsewhere(props.interactions, interaction.id)))
  .map(on => ({ label: t(`website.motion.triggers.${on}`), value: on }))
const leaveItems = computed(() => POINTER_LEAVE.map(leave => ({ label: t(`website.motion.leave.${leave}`), value: leave })))
const easingItems = EASING_NAMES.map(easing => ({ label: easing, value: easing }))
const reducedItems = computed(() => REDUCED_MOTION.map(choice => ({ label: t(`website.motion.reduced.${choice}`), value: choice })))
const directionItems = computed(() => [{ label: t('website.motion.directionNormal'), value: 'normal' }, { label: t('website.motion.directionAlternate'), value: 'alternate' }])
const colourItems = computed(() => withNone(
  t('website.motion.notAnimated'),
  props.sheet.variables.flatMap(collection => collection.variables.filter(variable => variable.type === 'color').map(variable => ({ label: variable.label || variable.name, value: variable.name })))
))
const breakpoints = computed(() => props.sheet.breakpoints)

const issuesOf = (interaction: Interaction) => {
  const index = props.interactions.indexOf(interaction)
  return props.issues.filter(issue => issue.index === index).map(issue => issue.message)
}

function add(preset: Preset) {
  const label = t(`website.motion.presets.${preset}`)
  emit('change', [...props.interactions, newInteraction(preset, props.node.id, props.interactions.map(item => item.id), label)])
}

/** The name or the screens, which every interaction has. */
const update = (interaction: Interaction, next: Partial<Pick<Interaction, 'label' | 'scope'>>) => emit('change', changed(props.interactions, interaction.id, item => ({ ...item, ...next })))
/** What only an animation has: its targets, timing and reduced motion. */
const updateAnimation = (interaction: AnimatedInteraction, next: Partial<AnimatedInteraction>) => emit('change', changed(props.interactions, interaction.id, item => (followsPointer(item) ? item : { ...item, ...next })))

function remove(interaction: Interaction) {
  if (props.picking === interaction.id) emit('pick', null)
  emit('change', props.interactions.filter(item => item.id !== interaction.id))
}

/** The trigger, keeping its node and options where the new one takes them. */
function setTrigger(interaction: Interaction, on: TriggerChoice) {
  const node = 'node' in interaction.trigger && interaction.trigger.node ? interaction.trigger.node : props.node.id
  emit('change', changed(props.interactions, interaction.id, item => withTrigger(item, on, node)))
}
const setTriggerPart = (interaction: Interaction, part: Record<string, unknown>) => emit('change', changed(props.interactions, interaction.id, item => (followsPointer(item)
  ? { ...item, trigger: { ...item.trigger, ...part } as PointerTrigger }
  : { ...item, trigger: { ...item.trigger, ...part } as Trigger })))

const timingOf = (interaction: Interaction): Timing | null => (!followsPointer(interaction) && interaction.animation.kind === 'keyframes' ? interaction.animation.timing : null)
function setTiming(interaction: Interaction, part: Partial<Timing>) {
  if (followsPointer(interaction) || interaction.animation.kind !== 'keyframes') return
  updateAnimation(interaction, { animation: { ...interaction.animation, timing: { ...interaction.animation.timing, ...part } } })
}
const endless = (interaction: Interaction) => timingOf(interaction)?.iterations === 'infinite'
const canRepeatForever = (interaction: Interaction) => !followsPointer(interaction) && ENDLESS_TRIGGERS.includes(interaction.trigger.on)
const needsPause = (interaction: Interaction) => endless(interaction) && !followsPointer(interaction) && SELF_STARTED_TRIGGERS.includes(interaction.trigger.on)
const milliseconds = (value: Timing['duration'] | undefined) => (value ? (value.unit === 's' ? value.value * 1000 : value.value) : 0)
const ms = (value: number) => ({ kind: 'time' as const, value, unit: 'ms' as const })
/** A whole number typed, or null when the field is empty or not a number. */
const typed = (event: Event): number | null => {
  const text = (event.target as HTMLInputElement).value.trim()
  return text === '' || !Number.isFinite(Number(text)) ? null : Number(text)
}

function setPart(interaction: Interaction, which: 0 | 1, part: StatePart, event: Event) {
  const value = typed(event)
  emit('change', changed(props.interactions, interaction.id, item => withState(item, which, part, value === null ? undefined : partValue(part, value))))
}
function setColour(interaction: Interaction, which: 0 | 1, part: StatePart, name: string) {
  emit('change', changed(props.interactions, interaction.id, item => withState(item, which, part, name ? { kind: 'var', name } as InteractionKeyframe[StatePart] : undefined)))
}
/**
 * The rows of an animation's start and end: the parts it sets, and those just added here (by animation id) that have
 * no value yet; adding one changes nothing until a value is typed. The others are in **Add property**.
 */
const added = ref<Record<string, StatePart[]>>({})
const shownParts = (interaction: Interaction) => STATE_PARTS.filter(part => usedParts(interaction).includes(part) || added.value[interaction.id]?.includes(part))
const partChoices = (interaction: Interaction) => [STATE_PARTS.filter(part => !shownParts(interaction).includes(part)).map(part => ({
  label: t(`website.motion.parts.${part}`),
  onSelect: () => { added.value = { ...added.value, [interaction.id]: [...(added.value[interaction.id] ?? []), part] } }
}))]
/** Takes a part out of both states (and out of the rows). */
function removePart(interaction: Interaction, part: StatePart) {
  added.value = { ...added.value, [interaction.id]: (added.value[interaction.id] ?? []).filter(item => item !== part) }
  if (usedParts(interaction).includes(part)) emit('change', changed(props.interactions, interaction.id, item => withState(withState(item, 0, part, undefined), 1, part, undefined)))
}

const frameOf = (interaction: Interaction, which: 0 | 1): InteractionKeyframe => (isFromTo(interaction) ? interaction.animation.keyframes[which]! : {})
const colourOf = (interaction: Interaction, which: 0 | 1, part: StatePart) => ((frameOf(interaction, which)[part] as { name?: string } | undefined)?.name ?? '')

/** The screens it plays on: every one (no scope), or the base and the breakpoints ticked. */
const playsAt = (interaction: Interaction, id: string | null) => !interaction.scope || (id === null ? interaction.scope.base : interaction.scope.breakpoints.includes(id))
function setScreen(interaction: Interaction, id: string | null, on: boolean) {
  const scope = interaction.scope ?? { base: true, breakpoints: breakpoints.value.map(breakpoint => breakpoint.id) }
  const next = id === null ? { ...scope, base: on } : { ...scope, breakpoints: on ? [...new Set([...scope.breakpoints, id])] : scope.breakpoints.filter(item => item !== id) }
  const every = next.base && breakpoints.value.every(breakpoint => next.breakpoints.includes(breakpoint.id))
  update(interaction, { scope: every ? undefined : next })
}

const targetLabel = (id: string) => props.labels[id]?.label ?? id
const removeTarget = (interaction: AnimatedInteraction, id: string) => updateAnimation(interaction, { targets: interaction.targets.filter(target => target !== id) })
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-motion">
    <p class="text-xs text-muted">
      {{ t('website.motion.help') }}
    </p>
    <USelectMenu
      v-if="editable"
      :items="presetItems"
      value-key="value"
      :placeholder="t('website.motion.add')"
      :search-input="false"
      class="w-full"
      data-testid="website-motion-add"
      @update:model-value="(preset: Preset) => preset && add(preset)"
    />
    <p v-if="!own.length" class="text-sm text-muted">
      {{ t('website.motion.none') }}
    </p>
    <section
      v-for="interaction in own"
      :key="interaction.id"
      class="flex flex-col gap-3 rounded-md border border-default p-3"
      :data-testid="`website-motion-${interaction.id}`"
    >
      <div class="flex items-center gap-1">
        <UInput
          :model-value="interaction.label ?? interaction.id"
          :aria-label="t('website.motion.name')"
          :disabled="!editable"
          size="sm"
          class="min-w-0 flex-1"
          @change="(event: Event) => update(interaction, { label: (event.target as HTMLInputElement).value.trim() || undefined })"
        />
        <UButton v-if="!followsPointer(interaction)" icon="i-lucide-play" color="neutral" variant="ghost" size="sm" :aria-label="t('website.motion.preview')" :title="t('website.motion.preview')" data-testid="website-motion-preview" @click="emit('preview', interaction)" />
        <UButton v-if="editable" icon="i-lucide-trash-2" color="neutral" variant="ghost" size="sm" :aria-label="t('website.motion.remove')" :title="t('website.motion.remove')" @click="remove(interaction)" />
      </div>
      <UAlert v-for="message in issuesOf(interaction)" :key="message" color="warning" variant="subtle" :title="message" />

      <UFormField :label="t('website.motion.trigger')">
        <USelect :model-value="interaction.trigger.on" :items="triggerItems(interaction)" :disabled="!editable" class="w-full" @update:model-value="(on: TriggerChoice) => setTrigger(interaction, on)" />
      </UFormField>
      <template v-if="interaction.trigger.on === 'inView'">
        <UFormField :label="t('website.motion.threshold')">
          <UInput :model-value="String(Math.round(interaction.trigger.threshold * 100))" type="number" :disabled="!editable" class="w-full" @change="(event: Event) => setTriggerPart(interaction, { threshold: Math.min(1, Math.max(0, (typed(event) ?? 25) / 100)) })" />
        </UFormField>
        <USwitch :model-value="interaction.trigger.once !== false" :label="t('website.motion.once')" :disabled="!editable" @update:model-value="(once: boolean) => setTriggerPart(interaction, { once })" />
      </template>
      <USwitch v-else-if="interaction.trigger.on === 'click'" :model-value="interaction.trigger.toggle === true" :label="t('website.motion.toggle')" :disabled="!editable" @update:model-value="(toggle: boolean) => setTriggerPart(interaction, { toggle })" />
      <div v-else-if="interaction.trigger.on === 'scrollProgress'" class="grid grid-cols-2 gap-2">
        <UFormField :label="t('website.motion.scrollStart')">
          <UInput :model-value="String(Math.round(interaction.trigger.start * 100))" type="number" :disabled="!editable" @change="(event: Event) => setTriggerPart(interaction, { start: Math.min(1, Math.max(0, (typed(event) ?? 0) / 100)) })" />
        </UFormField>
        <UFormField :label="t('website.motion.scrollEnd')">
          <UInput :model-value="String(Math.round(interaction.trigger.end * 100))" type="number" :disabled="!editable" @change="(event: Event) => setTriggerPart(interaction, { end: Math.min(1, Math.max(0, (typed(event) ?? 100) / 100)) })" />
        </UFormField>
      </div>
      <p v-else-if="interaction.trigger.on === 'action'" class="text-xs text-muted">
        {{ t('website.motion.actionHelp', { id: interaction.id }) }}
      </p>

      <template v-if="followsPointer(interaction)">
        <UFormField :label="t('website.motion.leave.label')">
          <USelect :model-value="interaction.trigger.leave ?? 'stay'" :items="leaveItems" :disabled="!editable" class="w-full" data-testid="website-motion-leave" @update:model-value="(leave: string) => setTriggerPart(interaction, { leave })" />
        </UFormField>
        <p class="text-xs text-muted">
          {{ t('website.motion.pointerHelp') }}
        </p>
      </template>
      <UFormField v-if="!followsPointer(interaction)" :label="t('website.motion.targets')">
        <div class="flex flex-wrap items-center gap-1">
          <UBadge v-for="target in interaction.targets" :key="target" color="neutral" variant="subtle">
            {{ targetLabel(target) }}
            <UButton v-if="editable && interaction.targets.length > 1" icon="i-lucide-x" color="neutral" variant="link" size="xs" :aria-label="t('website.motion.removeTarget', { name: targetLabel(target) })" @click="removeTarget(interaction, target)" />
          </UBadge>
          <UButton
            v-if="editable"
            :label="picking === interaction.id ? t('website.motion.pickDone') : t('website.motion.pick')"
            :color="picking === interaction.id ? 'primary' : 'neutral'"
            variant="outline"
            size="xs"
            data-testid="website-motion-pick"
            @click="emit('pick', picking === interaction.id ? null : interaction.id)"
          />
        </div>
      </UFormField>

      <template v-if="isFromTo(interaction)">
        <!-- Only the parts it animates, each from and to; the others are added from the menu below. -->
        <div v-if="shownParts(interaction).length" class="grid grid-cols-[minmax(0,1fr)_4rem_4rem_auto] items-center gap-x-1.5 gap-y-1 text-sm">
          <span />
          <span class="text-xs font-medium text-muted">{{ t('website.motion.from') }}</span>
          <span class="text-xs font-medium text-muted">{{ t('website.motion.to') }}</span>
          <span />
          <template v-for="part in shownParts(interaction)" :key="part">
            <span class="truncate" :title="t(`website.motion.parts.${part}`)">{{ t(`website.motion.parts.${part}`) }}</span>
            <template v-for="which in ([0, 1] as const)" :key="which">
              <USelect
                v-if="part === 'color' || part === 'backgroundColor'"
                :model-value="toSelect(colourOf(interaction, which, part))"
                :items="colourItems"
                :disabled="!editable"
                size="xs"
                :aria-label="`${t(`website.motion.parts.${part}`)}, ${which ? t('website.motion.to') : t('website.motion.from')}`"
                @update:model-value="(name: string) => setColour(interaction, which, part, fromSelect(name))"
              />
              <UInput
                v-else
                :model-value="partNumber(frameOf(interaction, which), part)?.toString() ?? ''"
                type="number"
                step="any"
                size="xs"
                :disabled="!editable"
                :aria-label="`${t(`website.motion.parts.${part}`)}, ${which ? t('website.motion.to') : t('website.motion.from')}`"
                :data-testid="`website-motion-${part}-${which}`"
                @change="(event: Event) => setPart(interaction, which, part, event)"
              />
            </template>
            <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.motion.removePart', { part: t(`website.motion.parts.${part}`) })" :title="t('website.motion.removePart', { part: t(`website.motion.parts.${part}`) })" :disabled="!editable" @click="removePart(interaction, part)" />
          </template>
        </div>
        <UDropdownMenu v-if="editable && partChoices(interaction)[0]!.length" :items="partChoices(interaction)">
          <UButton icon="i-lucide-plus" :label="t('website.motion.addPart')" color="neutral" variant="outline" size="xs" class="self-start" data-testid="website-motion-add-part" />
        </UDropdownMenu>
        <div class="grid grid-cols-2 gap-2">
          <UFormField :label="t('website.motion.duration')">
            <UInput :model-value="String(milliseconds(timingOf(interaction)?.duration))" type="number" :disabled="!editable" data-testid="website-motion-duration" @change="(event: Event) => setTiming(interaction, { duration: ms(Math.max(0, typed(event) ?? 0)) })" />
          </UFormField>
          <UFormField :label="t('website.motion.delay')">
            <UInput :model-value="String(milliseconds(timingOf(interaction)?.delay))" type="number" :disabled="!editable" @change="(event: Event) => setTiming(interaction, { delay: (typed(event) ?? 0) > 0 ? ms(typed(event)!) : undefined })" />
          </UFormField>
          <UFormField :label="t('website.motion.easing')">
            <USelect :model-value="timingOf(interaction)?.easing ?? 'ease'" :items="easingItems" :disabled="!editable" @update:model-value="(easing: string) => setTiming(interaction, { easing: easing as Timing['easing'] })" />
          </UFormField>
          <UFormField :label="t('website.motion.repeat')">
            <UInput :model-value="endless(interaction) ? '' : String(timingOf(interaction)?.iterations ?? 1)" type="number" min="1" max="10" :disabled="!editable || endless(interaction)" @change="(event: Event) => setTiming(interaction, { iterations: Math.min(10, Math.max(1, Math.round(typed(event) ?? 1))) })" />
          </UFormField>
          <div v-if="canRepeatForever(interaction)" class="col-span-2 flex flex-col gap-1">
            <UCheckbox :model-value="endless(interaction)" :label="t('website.motion.forever')" :disabled="!editable" data-testid="website-motion-forever" @update:model-value="(on: boolean | 'indeterminate') => setTiming(interaction, { iterations: on === true ? 'infinite' : undefined })" />
            <p v-if="needsPause(interaction)" class="text-xs text-muted">
              {{ t('website.motion.foreverPause') }}
            </p>
          </div>
          <UFormField :label="t('website.motion.direction')" class="col-span-2">
            <USelect :model-value="timingOf(interaction)?.direction ?? 'normal'" :items="directionItems" :disabled="!editable" @update:model-value="(direction: string) => setTiming(interaction, { direction: direction as Timing['direction'] })" />
          </UFormField>
        </div>
      </template>
      <p v-else-if="!followsPointer(interaction)" class="text-xs text-muted">
        {{ t('website.motion.steps') }}
      </p>

      <UFormField :label="t('website.motion.screens')">
        <div class="flex flex-wrap gap-3">
          <UCheckbox :model-value="playsAt(interaction, null)" :label="t('website.motion.base')" :disabled="!editable" @update:model-value="(on: boolean | 'indeterminate') => setScreen(interaction, null, on === true)" />
          <UCheckbox v-for="breakpoint in breakpoints" :key="breakpoint.id" :model-value="playsAt(interaction, breakpoint.id)" :label="breakpoint.label || breakpoint.id" :disabled="!editable" @update:model-value="(on: boolean | 'indeterminate') => setScreen(interaction, breakpoint.id, on === true)" />
        </div>
      </UFormField>
      <UFormField v-if="!followsPointer(interaction)" :label="t('website.motion.reducedMotion')">
        <USelect :model-value="interaction.reducedMotion ?? 'opacity'" :items="reducedItems" :disabled="!editable" class="w-full" @update:model-value="(choice: string) => updateAnimation(interaction, { reducedMotion: choice as AnimatedInteraction['reducedMotion'] })" />
      </UFormField>
    </section>
  </div>
</template>
