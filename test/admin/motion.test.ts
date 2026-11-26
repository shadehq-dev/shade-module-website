import { describe, expect, it } from 'vitest'
import { validateTreeInteractions, type Interaction } from '@shadestack/interactions'
import { emptyStyleSheet } from '@shadestack/styles'
import type { NodeTree, TreeNode } from '@shadestack/tree'
import { changed, clickable, followsElsewhere, interactionsOf, isFromTo, newInteraction, partNumber, partValue, previewOf, PRESETS, triggerFor, usedParts, withState, withTrigger } from '../../admin/motion.ts'

/* The Motion tab's model (editor plan C7): presets, from/to states, what an element starts or moves, and the preview. */
const heading: TreeNode = { id: 'h', type: 'element', tag: 'h1', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: 'Hi' } } }] }
const link: TreeNode = { id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/' } }, children: [] }
const tree: NodeTree = { version: 2, nodes: [heading, link] }
const styles = emptyStyleSheet()

describe('the Motion tab', () => {
  it('starts every preset as an animation that saves: the element animating itself when it comes into view', () => {
    const made = PRESETS.map((preset, index) => newInteraction(preset, 'h', PRESETS.slice(0, index), preset))
    expect(made.map(item => item.id)).toEqual([...PRESETS])
    expect(made[0]).toMatchObject({ trigger: { on: 'inView', node: 'h' }, targets: ['h'] })
    expect(validateTreeInteractions('page-1', made, { trees: () => tree, styles }).ok).toBe(true)
    // A taken id gets a number.
    expect(newInteraction('fadeIn', 'h', ['fadeIn', 'fadeIn-2'], 'x').id).toBe('fadeIn-3')
  })

  it('offers clicks only on what takes them, and lists what an element starts or moves', () => {
    expect(clickable(link)).toBe(true)
    expect(clickable(heading)).toBe(false)
    const started = { ...newInteraction('grow', 'a', [], 'x'), targets: ['h'] }
    expect(interactionsOf([started], 'a')).toEqual([started])
    expect(interactionsOf([started], 'h')).toEqual([started])
    expect(interactionsOf([started], 'x')).toEqual([])
    expect(triggerFor('scrollProgress', 'h')).toEqual({ on: 'scrollProgress', node: 'h', start: 0, end: 1 })
  })

  it('changes a part of the from or to state, and takes it out when emptied', () => {
    const slide = newInteraction('slideUp', 'h', [], 'Slide')
    const moved = withState(slide, 0, 'translateY', partValue('translateY', 48))
    expect(isFromTo(moved) && partNumber(moved.animation.keyframes[0]!, 'translateY')).toBe(48)
    const still = withState(moved, 0, 'translateY', undefined)
    expect(isFromTo(still) && still.animation.keyframes[0]!.translateY).toBeUndefined()
    expect(changed([slide], slide.id, item => ({ ...item, label: 'Up' }))[0]!.label).toBe('Up')
  })

  it('tilts, swings and moves closer in degrees and pixels, which the editor saves', () => {
    const tilt = withState(withState(withState(newInteraction('fadeIn', 'a', [], 'Tilt'), 1, 'rotateX', partValue('rotateX', 55)), 1, 'translateZ', partValue('translateZ', 120)), 0, 'rotateY', partValue('rotateY', -10))
    expect(isFromTo(tilt) && tilt.animation.keyframes[1]).toMatchObject({ rotateX: { kind: 'angle', value: 55, unit: 'deg' }, translateZ: { kind: 'length', value: 120, unit: 'px' } })
    expect(usedParts(tilt)).toEqual(['opacity', 'translateZ', 'rotateX', 'rotateY'])
    expect(validateTreeInteractions('page-1', [tilt], { trees: () => tree, styles }).ok).toBe(true)
    // One axis per state: a tilt and a swing in one state are refused, as the panel's check shows.
    expect(validateTreeInteractions('page-1', [withState(tilt, 1, 'rotateY', partValue('rotateY', 5))], { trees: () => tree, styles }).ok).toBe(false)
  })

  it('keeps "Repeat forever" where the new trigger can repeat forever, and drops it where it cannot', () => {
    const spin = newInteraction('spin', 'a', [], 'Spin')
    const forever = { ...spin, animation: { ...spin.animation, timing: { ...(spin.animation as { timing: object }).timing, iterations: 'infinite' } } } as typeof spin
    const timing = (interaction: Interaction) => (isFromTo(interaction) ? interaction.animation.timing.iterations : null)
    for (const on of ['hover', 'load', 'inView', 'action'] as const) expect(timing(withTrigger(forever, on, 'a')), on).toBe('infinite')
    for (const on of ['click', 'scrollProgress'] as const) expect(timing(withTrigger(forever, on, 'a')), on).toBeUndefined()
    expect(withTrigger(forever, 'click', 'a').trigger).toEqual({ on: 'click', node: 'a' })
    // On hover it saves without a pause control; the preview plays it twice instead of forever.
    expect(validateTreeInteractions('page-1', [withTrigger(forever, 'hover', 'a')], { trees: () => tree, styles }).ok).toBe(true)
    expect(validateTreeInteractions('page-1', [withTrigger(forever, 'load', 'a')], { trees: () => tree, styles }).ok).toBe(false)
    const [played] = previewOf(forever, 'page-1', styles)!.interactions
    expect(played && 'steps' in played && played.steps[0]!.iterations).toBe(2)
  })

  it('follows the pointer with nothing to play, and starts a fade again when it no longer does', () => {
    const grow = { ...newInteraction('grow', 'h', [], 'Glow'), scope: { base: false, breakpoints: ['desktop'] } }
    const light = withTrigger(grow, 'pointer', 'h')
    expect(light).toEqual({ id: 'grow', label: 'Glow', scope: { base: false, breakpoints: ['desktop'] }, trigger: { on: 'pointer', node: 'h' } })
    expect(validateTreeInteractions('page-1', [light], { trees: () => tree, styles }).ok).toBe(true)
    expect(isFromTo(light)).toBe(false)
    expect(usedParts(light)).toEqual([])
    expect(interactionsOf([light], 'h')).toEqual([light])
    expect(interactionsOf([light], 'a')).toEqual([])
    // A tree follows one node: a second is offered only to the one that follows it already.
    expect(followsElsewhere([light, grow], 'other')).toBe(true)
    expect(followsElsewhere([light], light.id)).toBe(false)
    const back = withTrigger(light, 'hover', 'h')
    expect(back).toMatchObject({ id: 'grow', label: 'Glow', trigger: { on: 'hover', node: 'h' }, targets: ['h'], animation: { kind: 'keyframes' } })
    expect(isFromTo(back) && usedParts(back)).toEqual(['opacity'])
  })

  it('previews one animation as starting at once, at every width', () => {
    const played = previewOf({ ...newInteraction('spin', 'a', [], 'Spin'), trigger: { on: 'click', node: 'a' }, scope: { base: false, breakpoints: ['tablet'] } }, 'page-1', styles)
    expect(played).toMatchObject({ version: 1, interactions: [{ tree: 'page-1', id: 'spin', trigger: { on: 'load' }, targets: ['a'] }] })
    expect(played!.interactions[0]!.bands).toBeUndefined()
  })
})

describe('the rows of an animation', () => {
  it('lists only the parts its start or end sets, in the panel\'s order, and drops one taken out of both', () => {
    const slide = newInteraction('slideUp', 'h', [], 'slideUp')
    const parts = usedParts(slide)
    expect(parts.length).toBeGreaterThan(0)
    expect(parts).toContain('translateY')
    const without = withState(withState(slide, 0, 'translateY', undefined), 1, 'translateY', undefined)
    expect(usedParts(without)).not.toContain('translateY')
    expect(usedParts(withState(without, 1, 'blur', partValue('blur', 4)))).toContain('blur')
  })
})
