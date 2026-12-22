import { ENDLESS_TRIGGERS, followsPointer, pageInteraction, PAGE_VERSION, type AnimatedInteraction, type Interaction, type InteractionKeyframe, type PageInteractions, type Timing, type Trigger } from '@shadestack/interactions'
import type { StyleSheet } from '@shadestack/styles'
import type { ElementNode, TreeNode } from '@shadestack/tree'

/*
 * The Motion tab's model (editor plan C7, decision 0015), without Vue: the presets an animation starts from, its
 * "from" and "to" states (the two keyframes of a `keyframes` animation), what the selected element starts or animates,
 * and the preview the canvas plays. Timelines of several steps are kept as they are and shown read-only (the API and
 * MCP make them). Following the pointer is a trigger too: it plays nothing, so it has no targets, states or timing.
 */

export const PRESETS = ['fadeIn', 'slideUp', 'slideIn', 'grow', 'spin', 'blurIn'] as const
export type Preset = typeof PRESETS[number]

/** The parts of a state the panel edits, in order. */
export const STATE_PARTS = ['opacity', 'translateX', 'translateY', 'translateZ', 'scale', 'rotate', 'rotateX', 'rotateY', 'blur', 'color', 'backgroundColor'] as const
export type StatePart = typeof STATE_PARTS[number]

/** The triggers the panel offers, in order. */
export const TRIGGER_CHOICES = ['inView', 'load', 'hover', 'click', 'scrollProgress', 'action', 'pointer'] as const
export type TriggerChoice = typeof TRIGGER_CHOICES[number]

const num = (value: number) => ({ kind: 'number' as const, value })
const px = (value: number) => ({ kind: 'length' as const, value, unit: 'px' as const })
const deg = (value: number) => ({ kind: 'angle' as const, value, unit: 'deg' as const })
const ms = (value: number) => ({ kind: 'time' as const, value, unit: 'ms' as const })

/** Each preset's from and to states and timing. */
const PRESET_ANIMATIONS: Record<Preset, { from: InteractionKeyframe, to: InteractionKeyframe, timing: Timing }> = {
  fadeIn: { from: { opacity: num(0) }, to: { opacity: num(1) }, timing: { duration: ms(400), easing: 'ease-out' } },
  slideUp: { from: { opacity: num(0), translateY: px(24) }, to: { opacity: num(1), translateY: px(0) }, timing: { duration: ms(500), easing: 'ease-out-cubic' } },
  slideIn: { from: { opacity: num(0), translateX: px(-32) }, to: { opacity: num(1), translateX: px(0) }, timing: { duration: ms(500), easing: 'ease-out-cubic' } },
  grow: { from: { opacity: num(0), scale: num(0.9) }, to: { opacity: num(1), scale: num(1) }, timing: { duration: ms(400), easing: 'ease-out-back' } },
  spin: { from: { rotate: deg(0) }, to: { rotate: deg(360) }, timing: { duration: ms(800), easing: 'ease-in-out' } },
  blurIn: { from: { opacity: num(0), blur: px(8) }, to: { opacity: num(1), blur: px(0) }, timing: { duration: ms(500), easing: 'ease-out' } }
}

/** Buttons, links, summaries and button-like inputs take clicks (the runtime's own rule): only they offer "click". */
export function clickable(node: TreeNode | null | undefined): boolean {
  if (!node || node.type !== 'element') return false
  const element = node as ElementNode
  const attribute = (name: string) => {
    const value = element.attributes?.[name]
    return value?.kind === 'literal' ? value.value : undefined
  }
  if (element.tag === 'button' || element.tag === 'summary') return true
  if (element.tag === 'a') return attribute('href') !== undefined
  return element.tag === 'input' && ['button', 'submit', 'reset', 'checkbox', 'radio'].includes(String(attribute('type') ?? ''))
}

/** A new id among `taken`: the preset's name, then `-2`, `-3`… */
function freeId(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

/** The trigger a choice means for `nodeId` (its defaults: a quarter in view, once; the whole scroll). */
export function triggerFor(on: Exclude<TriggerChoice, 'pointer'>, nodeId: string): Trigger {
  switch (on) {
    case 'inView': return { on, node: nodeId, threshold: 0.25, once: true }
    case 'hover': return { on, node: nodeId }
    case 'click': return { on, node: nodeId }
    case 'scrollProgress': return { on, node: nodeId, start: 0, end: 1 }
    default: return { on }
  }
}

/**
 * `interaction` started by `on` from `nodeId`; repeating forever is dropped where `on` can't (a click, the scroll), in
 * every step. Following the pointer keeps only the name and the screens; leaving it starts a fade on `nodeId` (it had no
 * animation to keep).
 */
export function withTrigger(interaction: Interaction, on: TriggerChoice, nodeId: string): Interaction {
  const { id, label, scope } = interaction
  if (on === 'pointer') return { id, label, scope, trigger: { on, node: nodeId } }
  const trigger = triggerFor(on, nodeId)
  if (followsPointer(interaction)) {
    const { from, to, timing } = PRESET_ANIMATIONS.fadeIn
    return { id, label, scope, trigger, targets: [nodeId], animation: { kind: 'keyframes', keyframes: [structuredClone(from), structuredClone(to)], timing: structuredClone(timing) } }
  }
  if (ENDLESS_TRIGGERS.includes(on)) return { ...interaction, trigger }
  const finite = (timing: Timing): Timing => (timing.iterations === 'infinite' ? { ...timing, iterations: undefined } : timing)
  const animation = interaction.animation
  return {
    ...interaction,
    trigger,
    animation: animation.kind === 'keyframes'
      ? { ...animation, timing: finite(animation.timing) }
      : { ...animation, steps: animation.steps.map(step => ({ ...step, timing: finite(step.timing) })) }
  }
}

/** A new animation of the selected element from `preset`: it animates itself when it comes into view. */
export function newInteraction(preset: Preset, nodeId: string, taken: readonly string[], label: string): AnimatedInteraction {
  const { from, to, timing } = PRESET_ANIMATIONS[preset]
  return {
    id: freeId(preset, taken),
    label,
    trigger: triggerFor('inView', nodeId),
    targets: [nodeId],
    animation: { kind: 'keyframes', keyframes: [structuredClone(from), structuredClone(to)], timing: structuredClone(timing) }
  }
}

/** The interactions of a tree the selected node starts or animates. */
export function interactionsOf(interactions: readonly Interaction[], nodeId: string): Interaction[] {
  return interactions.filter(interaction => ('node' in interaction.trigger && interaction.trigger.node === nodeId) || (!followsPointer(interaction) && interaction.targets.includes(nodeId)))
}

/** Whether the tree has an interaction following the pointer other than `id` (a tree follows one node at most). */
export const followsElsewhere = (interactions: readonly Interaction[], id: string): boolean => interactions.some(item => item.id !== id && followsPointer(item))

/** Whether the panel edits it: one step from one state to another. */
export const isFromTo = (interaction: Interaction): interaction is AnimatedInteraction & { animation: { kind: 'keyframes' } } =>
  !followsPointer(interaction) && interaction.animation.kind === 'keyframes' && interaction.animation.keyframes.length === 2

/** `interactions` with the one of id `id` replaced by `change(it)`. */
export function changed(interactions: readonly Interaction[], id: string, change: (interaction: Interaction) => Interaction): Interaction[] {
  return interactions.map(interaction => (interaction.id === id ? change(interaction) : interaction))
}

/** A from/to animation with part `part` of state `which` set to `value`, or taken out for `undefined`. */
export function withState(interaction: Interaction, which: 0 | 1, part: StatePart, value: InteractionKeyframe[StatePart] | undefined): Interaction {
  if (!isFromTo(interaction)) return interaction
  const keyframes = interaction.animation.keyframes.map((frame, index) => {
    if (index !== which) return frame
    const next = { ...frame }
    if (value === undefined) delete next[part]
    else (next as Record<string, unknown>)[part] = value
    return next
  })
  return { ...interaction, animation: { ...interaction.animation, keyframes } }
}

/** What a part of a state is written as, from the number typed: opacity and scale plain, moves and blur in px, turns in degrees. */
export function partValue(part: StatePart, value: number): InteractionKeyframe[StatePart] {
  switch (part) {
    case 'opacity':
    case 'scale': return num(value)
    case 'rotate':
    case 'rotateX':
    case 'rotateY': return deg(value)
    case 'translateX':
    case 'translateY':
    case 'translateZ':
    case 'blur': return px(value)
    default: return undefined
  }
}

/** The number a part of a state shows, or null when it isn't set (or is a colour). */
export function partNumber(frame: InteractionKeyframe, part: StatePart): number | null {
  const value = frame[part] as { value?: unknown } | undefined
  return typeof value?.value === 'number' ? value.value : null
}

/**
 * What the canvas plays to preview `interaction` (the `play` message): it alone, starting at once, at every width; a
 * step that repeats forever plays twice. Null when it can't be made (its styles' colours are missing): the panel's
 * check says why. Following the pointer plays nothing, so it has no preview.
 */
export function previewOf(interaction: AnimatedInteraction, treeId: string, styles: StyleSheet): PageInteractions | null {
  try {
    const played = pageInteraction(treeId, { ...interaction, trigger: { on: 'load' }, scope: undefined }, styles)
    if (played) played.steps = played.steps.map(step => (step.iterations === 'infinite' ? { ...step, iterations: 2 } : step))
    return played ? { version: PAGE_VERSION, interactions: [played] } : null
  } catch {
    return null
  }
}

/** The parts a from/to animation sets in its start or end state, in the panel's order: the rows it shows. */
export function usedParts(interaction: Interaction): StatePart[] {
  if (!isFromTo(interaction)) return []
  const [from, to] = interaction.animation.keyframes
  return STATE_PARTS.filter(part => from?.[part] !== undefined || to?.[part] !== undefined)
}
