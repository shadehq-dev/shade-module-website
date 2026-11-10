import { pluginContributions } from '@shadestack/plugin-sdk/server'
import { slot, tree, when, words } from '../../sdk/index.ts'
import type { LocalStyle, StyleClass } from '@shadestack/styles'
import type { ComponentInput } from '../../shared/components.ts'
import type { ContributedStarter, StarterInfo } from '../../shared/starters.ts'
import { type BuiltStarter, type Words, text } from './helpers.ts'
import { STARTERS } from './library.ts'

// ─── starters other plugins give ─────────────────────────────────────────────────────────────────────────────────

/** A starter another plugin gives (SHADE decision 0009), with the plugin it comes from. */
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

/** A given starter as the Components screen lists it, in the admin's language. */
export function givenStarterInfo({ plugin, starter }: GivenStarter, locale: string): StarterInfo {
  const nl = locale.startsWith('nl')
  return {
    name: starter.name,
    label: nl ? starter.label.nl : starter.label.en,
    description: nl ? starter.description.nl : starter.description.en,
    plugin,
    ...(starter.requires?.length ? { requires: [...starter.requires] } : {})
  }
}

/** Whether `value` is a text in English and Dutch, as given starters write their texts. */
const isWords = (value: unknown): value is Words =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'en')
  && Object.entries(value).every(([key, text]) => (key === 'en' || key === 'nl') && typeof text === 'string')

/** `value` with every `{ en, nl }` text in each of `languages`: its own, or the English. */
function inLanguages(value: unknown, languages: readonly string[]): unknown {
  if (isWords(value)) return Object.fromEntries(languages.map(language => [language, language.startsWith('nl') && value.nl ? value.nl : value.en]))
  if (Array.isArray(value)) return value.map(item => inLanguages(item, languages))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inLanguages(item, languages)]))
  return value
}

/** A given starter built for a site with these languages, labels in `locale`; checked as any component when added. */
export function buildGivenStarter({ starter }: GivenStarter, options: { locale: string, languages: readonly string[] }): BuiltStarter {
  const nl = options.locale.startsWith('nl')
  const label = (words: Words) => (nl ? words.nl : words.en)
  const { component } = starter
  return {
    name: starter.name,
    input: {
      label: label(starter.label),
      tree: inLanguages(component.tree, options.languages),
      props: Object.fromEntries(Object.entries(component.props).map(([name, property]) => [name, { ...property, label: label(property.label) }])) as ComponentInput['props'],
      slots: Object.fromEntries(Object.entries(component.slots).map(([name, slot]) => [name, { ...slot, label: label(slot.label) }])),
      variants: Object.fromEntries(Object.entries(component.variants).map(([name, variant]) => [name, { ...variant, label: label(variant.label) }])),
      ...(component.defaultVariant ? { defaultVariant: component.defaultVariant } : {}),
      defaults: inLanguages(component.defaults, options.languages) as ComponentInput['defaults']
    },
    local: starter.local as Record<string, LocalStyle>,
    classes: starter.classes as StyleClass[]
  }
}
