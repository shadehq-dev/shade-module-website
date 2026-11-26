import { describe, expect, it } from 'vitest'
import type { Interaction } from '@shadestack/interactions'
import { copiedInteractions, interactionsOf, nodesOfInteraction, playedIn, withRenamedPlays } from '../../shared/copying.ts'

const fade = { kind: 'keyframes', keyframes: [{ opacity: { kind: 'number', value: 0 } }, { opacity: { kind: 'number', value: 1 } }], timing: { duration: { kind: 'time', value: 300, unit: 'ms' } } }
const animations = [
  { id: 'rise', trigger: { on: 'inView', node: 'card', threshold: 0.5 }, targets: ['card-title'], animation: fade },
  { id: 'glow', trigger: { on: 'pointer', node: 'card' } },
  { id: 'steps', trigger: { on: 'load' }, targets: ['card'], animation: { kind: 'timeline', steps: [{ targets: ['card-title'], keyframes: fade.keyframes, timing: fade.timing }] } },
  { id: 'open', trigger: { on: 'action' }, targets: ['card-title'], animation: fade },
  { id: 'wide', trigger: { on: 'hover', node: 'card' }, targets: ['other'], animation: fade }
] as unknown as Interaction[]
const ids = new Map([['card', 'n1'], ['card-title', 'n2']])

describe('the animations that go with copied nodes', () => {
  it('names every node an animation starts from or plays on', () => {
    expect(nodesOfInteraction(animations[0]!)).toEqual(['card', 'card-title'])
    expect(nodesOfInteraction(animations[1]!)).toEqual(['card'])
    expect(nodesOfInteraction(animations[2]!)).toEqual(['card', 'card-title'])
  })

  it('takes those whose nodes were all copied, under new ids naming the copies', () => {
    expect(interactionsOf(animations, new Set(ids.keys())).map(item => item.id)).toEqual(['rise', 'glow', 'steps', 'open'])
    const { interactions, renamed } = copiedInteractions(animations, ids, ['rise', 'rise-copy', 'glow'])
    // An island's goes only when a copied node plays it; one naming a node left behind stays.
    expect(interactions.map(item => item.id)).toEqual(['rise-copy-2', 'glow-copy', 'steps-copy'])
    expect(interactions[0]).toMatchObject({ trigger: { on: 'inView', node: 'n1', threshold: 0.5 }, targets: ['n2'] })
    expect(interactions[1]).toEqual({ id: 'glow-copy', trigger: { on: 'pointer', node: 'n1' } })
    expect(interactions[2]).toMatchObject({ targets: ['n1'], animation: { steps: [{ targets: ['n2'] }] } })
    expect(renamed).toEqual(new Map([['rise', 'rise-copy-2'], ['glow', 'glow-copy'], ['steps', 'steps-copy']]))
    // The originals are as they were.
    expect(animations[0]).toMatchObject({ id: 'rise', targets: ['card-title'] })
  })

  it('takes an island\'s animation its copy plays, and renames what the copy plays', () => {
    const island = { id: 'n3', type: 'island', events: { click: [{ action: 'playInteraction', interaction: 'open' }, { action: 'playInteraction', interaction: 'elsewhere' }] } }
    expect(playedIn([island])).toEqual(new Set(['open', 'elsewhere']))
    const { interactions, renamed } = copiedInteractions(animations, ids, animations.map(item => item.id), playedIn([island]))
    expect(interactions.map(item => item.id)).toContain('open-copy')
    withRenamedPlays([island], renamed)
    expect(island.events.click).toEqual([{ action: 'playInteraction', interaction: 'open-copy' }, { action: 'playInteraction', interaction: 'elsewhere' }])
  })

  it('keeps a copy\'s id within the 64 characters an id may have', () => {
    const long = { ...animations[0]!, id: 'a'.repeat(64) } as Interaction
    const [copy] = copiedInteractions([long], ids, []).interactions
    expect(copy!.id).toHaveLength(57)
    expect(copiedInteractions([long], ids, [copy!.id]).interactions[0]!.id).toHaveLength(59)
  })
})
