import type { Interaction } from '@shadestack/interactions'
import type { Declarations, LengthValue, LocalStyle, StyleRule } from '@shadestack/styles'
import { t, columns, el, kw, literal, pct, px, radius, rem, sides, slot, stack, style, themeBorder, tree, v, words } from '../../sdk/index.ts'
import type { BuildContext, Starter } from './helpers.ts'

/*
 * Scroll scenes: a section several screens long whose frame stays on screen (sticky) while its parts move with the
 * scroll, by a `scrollProgress` timeline tied to the stretch the frame is pinned for. On a phone nothing is pinned and
 * the timeline doesn't play: the parts sit in order. Under reduced motion the scene is laid out as on a phone at every
 * width (`calm`), so nothing is held on screen while the page scrolls, and the timeline shows its end state at once.
 */

/** How many screens long a scene may be: its variants, each a class setting the section's height. */
export const SCENE_SCREENS = [2, 3, 4, 5] as const
const SCREEN_NAMES = { 2: 'two', 3: 'three', 4: 'four', 5: 'five' } as const

const vh = (value: number): LengthValue => ({ kind: 'length', value, unit: 'vh' })
const deg = (value: number) => ({ kind: 'angle' as const, value, unit: 'deg' as const })

/**
 * Rules that hold `wide` everywhere but on a phone and `phone` on a phone: the narrowest band, below the first
 * breakpoint when the site starts mobile-first, at its narrowest breakpoint when it starts desktop-first. A site
 * without breakpoints has no phone band of its own: `wide` everywhere. `always` holds at every width, first.
 */
export function phoneRules(wide: Declarations, phone: Declarations, sheet: BuildContext['sheet'], always: Declarations = {}): StyleRule[] {
  const narrowest = [...sheet.breakpoints].sort((a, b) => a.width - b.width)[0]
  const rules: StyleRule[] = []
  const add = (declarations: Declarations, breakpoint?: string) => {
    if (Object.keys(declarations).length) rules.push(breakpoint ? { breakpoint, declarations } : { declarations })
  }
  if (!narrowest) add({ ...always, ...wide })
  else if (sheet.base === 'desktop-first') {
    add({ ...always, ...wide })
    add(phone, narrowest.id)
  } else {
    add({ ...always, ...phone })
    add(wide, narrowest.id)
  }
  return rules
}

/** A rule for visitors who ask for less motion: the phone's layout, written over what the wider screens set. */
const calm = (declarations: Declarations): StyleRule => ({ media: 'reduced-motion', declarations })

/** The widths a scene's timeline plays at: every one but a phone's (`phoneRules`' narrowest band). */
export function beyondPhone(sheet: BuildContext['sheet']): Interaction['scope'] {
  const ordered = [...sheet.breakpoints].sort((a, b) => a.width - b.width)
  if (!ordered.length) return undefined
  return sheet.base === 'desktop-first'
    ? { base: true, breakpoints: ordered.slice(1).map(breakpoint => breakpoint.id) }
    : { base: false, breakpoints: ordered.map(breakpoint => breakpoint.id) }
}

const LAYERS = [1, 2, 3] as const

/** Each layer's depth at the end of the scroll: the top one comes closer, the bottom one goes back. */
const LAYER_DEPTH: Record<typeof LAYERS[number], number> = { 1: 160, 2: 0, 3: -160 }

/** How far the stack tilts back by the end of the scroll. */
const TILT = 50

const TIMING = { duration: { kind: 'time' as const, value: 1000, unit: 'ms' as const }, easing: 'linear' as const }

export const SCENE_STARTERS: readonly Starter[] = [
  {
    name: 'pinned-scene',
    label: t('starters.pinned-scene.label'),
    build: ({ say, label, sheet }) => {
      const local: Record<string, LocalStyle> = {
        // The section's height is its variant's (a class): its own styles only place what is inside.
        'pinned-scene-root': style({ position: kw('relative') }),
        // The stretch the frame is pinned for, from one screen below the section's top to one screen above its
        // bottom: the timeline's trigger, so it runs from 0 to 1 whatever the length. Empty, hidden and out of reach.
        'pinned-scene-track': { rules: phoneRules(
          { 'display': kw('block'), 'position': kw('absolute'), 'top': vh(100), 'bottom': vh(100), 'left': px(0), 'right': px(0), 'visibility': kw('hidden'), 'pointer-events': kw('none') },
          { display: kw('none') },
          sheet
        ).concat(calm({ display: kw('none') })) },
        'pinned-scene-frame': { rules: phoneRules(
          { 'position': kw('sticky'), 'top': px(0), 'height': vh(100), 'overflow-x': kw('hidden'), 'overflow-y': kw('hidden'), 'grid-template-columns': columns(2), 'align-items': kw('center') },
          {},
          sheet,
          { ...stack('space-8'), ...sides('padding', v('space-12'), v('space-4')), 'max-width': v('container'), 'margin-left': kw('auto'), 'margin-right': kw('auto') }
        ).concat(calm({ 'position': kw('static'), 'height': kw('auto'), 'overflow-x': kw('visible'), 'overflow-y': kw('visible'), 'grid-template-columns': kw('none'), 'align-items': kw('normal') })) },
        'pinned-scene-text': style(stack('space-4')),
        'pinned-scene-stage': style({ 'display': kw('grid'), 'perspective': px(1200), 'justify-items': kw('center') }),
        'pinned-scene-stack': style({ ...stack('space-4'), 'width': pct(100), 'max-width': rem(28), 'transform-style': kw('preserve-3d') }),
        ...Object.fromEntries(LAYERS.map(n => [`pinned-scene-layer-${n}`, { rules: phoneRules(
          // In one cell beyond a phone, so they lie on one another until the scroll moves them apart.
          { 'grid-column': { kind: 'placement', start: 1 }, 'grid-row': { kind: 'placement', start: 1 } },
          {},
          sheet,
          { ...sides('padding', v('space-6'), v('space-6')), 'background-color': v('color-surface'), ...themeBorder(), ...radius(v('radius')), 'backface-visibility': kw('hidden') }
        ).concat(calm({ 'grid-column': kw('auto'), 'grid-row': kw('auto') })) } satisfies LocalStyle]))
      }
      const scope = beyondPhone(sheet)
      const timeline: Interaction = {
        id: 'scene',
        label: label(t('starters.pinned-scene.timeline')),
        trigger: { on: 'scrollProgress', node: 'pinned-scene-track', start: 0, end: 1 },
        targets: ['pinned-scene-stack', ...LAYERS.map(n => `pinned-scene-layer-${n}`)],
        animation: {
          kind: 'timeline',
          steps: [
            // The stack tilts back…
            { targets: ['pinned-scene-stack'], keyframes: [{ rotateX: deg(0) }, { rotateX: deg(TILT) }], timing: TIMING },
            // …and its layers come apart in depth.
            ...LAYERS.filter(n => LAYER_DEPTH[n] !== 0).map(n => ({
              targets: [`pinned-scene-layer-${n}`],
              keyframes: [{ translateZ: px(0) }, { translateZ: px(LAYER_DEPTH[n]) }],
              timing: TIMING
            }))
          ]
        },
        ...(scope ? { scope } : {}),
        // Nothing moves over time: the stack shows tilted and apart at once.
        reducedMotion: 'end'
      }
      return {
        input: {
          label: label(t('starters.pinned-scene.label')),
          tree: tree(el('pinned-scene-root', 'section', [
            el('pinned-scene-track', 'div', [], { 'aria-hidden': literal('true') }),
            el('pinned-scene-frame', 'div', [
              el('pinned-scene-text', 'div', [slot('pinned-scene-text-slot', 'text', [
                el('pinned-scene-text-empty', 'p', [words('pinned-scene-text-empty-words', say(t('starters.pinned-scene.what-the-scroll-shows')))])
              ])]),
              el('pinned-scene-stage', 'div', [
                el('pinned-scene-stack', 'div', LAYERS.map(n => el(`pinned-scene-layer-${n}`, 'div', [slot(`pinned-scene-layer-${n}-slot`, `layer${n}`, [
                  el(`pinned-scene-layer-${n}-empty`, 'p', [words(`pinned-scene-layer-${n}-words`, say(t(`starters.pinned-scene.layer-${n}`)))])
                ])])))
              ])
            ])
          ])),
          props: {},
          slots: {
            text: { label: label(t('starters.pinned-scene.text')) },
            ...Object.fromEntries(LAYERS.map(n => [`layer${n}`, { label: label(t(`starters.pinned-scene.layer-${n}-slot`)) }]))
          },
          variants: Object.fromEntries(SCENE_SCREENS.map(n => [SCREEN_NAMES[n], { label: label(t(`starters.pinned-scene.screens-${n}`)), classes: [`pinned-scene-${n}`] }])),
          defaultVariant: 'three',
          defaults: {}
        },
        local,
        // A scene's length, by variant: n screens beyond a phone, as long as its parts on one or under reduced motion.
        classes: SCENE_SCREENS.map(n => ({ id: `pinned-scene-${n}`, name: `Pinned scene, ${n} screens`, rules: [...phoneRules({ height: vh(n * 100) }, {}, sheet), calm({ height: kw('auto') })] })),
        interactions: [timeline]
      }
    }
  }
]
