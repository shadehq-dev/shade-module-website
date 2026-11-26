import { messages, pluginContributions, slugify, type ServiceContext } from '@shadestack/plugin-sdk/server'
import type { LocalStyle, StyleClass } from '@shadestack/styles'
import type { ComponentInput } from '../../shared/components.ts'
import type { ContributedStarter, StarterInfo } from '../../shared/starters.ts'
import { type BuiltStarter, type WordsResolver, wordsResolver } from './helpers.ts'
import { STARTERS } from './library.ts'

// ─── starters other plugins give ─────────────────────────────────────────────────────────────────────────────────

/** A starter another plugin gives (SHADE decision 0012), with the plugin it comes from. */
export interface GivenStarter {
  plugin: string
  starter: ContributedStarter
}

/**
 * The starters other plugins that are on give the editor, each named with its plugin's name first (`appointments-…`);
 * one named otherwise, or like the website's own, is left out.
 */
export function givenStarters(): GivenStarter[] {
  const own = new Set(STARTERS.map(starter => starter.name))
  return pluginContributions<ContributedStarter[]>('website', 'starters').flatMap(({ plugin, value }) => value
    .filter(starter => starter.name.startsWith(`${plugin}-`) && !own.has(starter.name))
    .map(starter => ({ plugin, starter })))
}

/** A given starter as the Components screen lists it, in the admin's language, from its plugin's own catalogue. */
export async function givenStarterInfo(ctx: ServiceContext, { plugin, starter }: GivenStarter, locale: string): Promise<StarterInfo> {
  const found = await messages(ctx, locale, { plugin })
  return {
    name: starter.name,
    label: found.t(starter.label.$t),
    description: found.t(starter.description.$t),
    plugin,
    ...(starter.requires?.length ? { requires: [...starter.requires] } : {}),
    ...(starter.pick ? { pick: { source: starter.pick.source, label: found.t(starter.pick.label.$t) } } : {})
  }
}

/**
 * A picked starter's name: the starter's, then the item's title as a slug (`forms-form-contact`), or its id's start
 * when the title has no letters or digits; at most 54 characters.
 */
export function pickedName(name: string, item: { id: string, title: string }): string {
  return `${name}-${slugify(item.title) || item.id.slice(0, 8)}`.slice(0, 54).replace(/-+$/, '')
}

/** Whether `value` is a text key, as given starters write their texts (`{ $t }`). */
const isKey = (value: unknown): value is { $t: string } =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { $t?: unknown }).$t === 'string'

/** `value` with every `{ $t }` text in each of the site's languages, from the giving plugin's catalogue. */
function inLanguages(value: unknown, say: WordsResolver['say']): unknown {
  if (isKey(value)) return say(value)
  if (Array.isArray(value)) return value.map(item => inLanguages(item, say))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inLanguages(item, say)]))
  return value
}

/**
 * A given starter built for a site with these languages, labels in `locale`; checked as any component when added.
 * With a pick (SHADE decision 0012 point 26), the item picked: its source property's default, and its name's end.
 */
export async function buildGivenStarter(ctx: ServiceContext, { plugin, starter }: GivenStarter, options: { locale: string, languages: readonly string[], picked?: { id: string, title: string } }): Promise<BuiltStarter> {
  const { say, label } = await wordsResolver(ctx, plugin, options.locale, options.languages)
  const { component, pick } = starter
  const picked = pick && options.picked ? { [pick.prop]: { source: pick.source, parameters: { [pick.parameter]: options.picked.id } } } : {}
  return {
    name: pick && options.picked ? pickedName(starter.name, options.picked) : starter.name,
    input: {
      label: label(starter.label),
      tree: inLanguages(component.tree, say),
      props: Object.fromEntries(Object.entries(component.props).map(([name, property]) => [name, { ...property, label: label(property.label) }])) as ComponentInput['props'],
      slots: Object.fromEntries(Object.entries(component.slots).map(([name, slot]) => [name, { ...slot, label: label(slot.label) }])),
      variants: Object.fromEntries(Object.entries(component.variants).map(([name, variant]) => [name, { ...variant, label: label(variant.label) }])),
      ...(component.defaultVariant ? { defaultVariant: component.defaultVariant } : {}),
      defaults: { ...inLanguages(component.defaults, say) as ComponentInput['defaults'], ...picked }
    },
    local: starter.local as Record<string, LocalStyle>,
    classes: starter.classes as StyleClass[]
  }
}
