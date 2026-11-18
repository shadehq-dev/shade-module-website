import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { definePlugin, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { setPluginLocales, setPluginSwitch } from '@shadestack/plugin-sdk/testing'
import { getComponent } from '../../server/components.ts'
import { addStarter, listStarters } from '../../server/starters/index.ts'
import { getStyles } from '../../server/styles.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * Starters other plugins give the editor (SHADE decision 0009): listed beside the website's own with the plugin's name,
 * added like them, their texts fitted to the site's languages, checked as any component; never raw HTML.
 */

/** A text of the fake plugin: its key in the locale files the tests write for it. */
const words = (key: string) => ({ $t: key })
/** The fake plugin's texts, which a real plugin keeps in `locales/en.json` and `locales/nl.json`. */
const REVIEW_TEXTS = {
  en: { starters: { latest: { label: 'Latest reviews', description: 'Shows the latest reviews.', load: 'Show reviews', heading: 'Heading', quiet: 'Quiet', reviews: 'Reviews' }, raw: { label: 'Raw', description: 'Holds raw HTML.' }, hero: { label: 'Hero', description: 'x' } } },
  nl: { starters: { latest: { label: 'Nieuwste beoordelingen', description: 'Toont de nieuwste beoordelingen.', load: 'Toon beoordelingen', heading: 'Kop', quiet: 'Rustig', reviews: 'Beoordelingen' }, raw: { label: 'Ruw', description: 'Bevat ruwe HTML.' }, hero: { label: 'Opening', description: 'x' } } }
}
/** Writes the fake plugin's locale files into a new folder, `extra` being more languages by name. */
export function writeReviewLocales(extra: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'reviews-locales-'))
  for (const [language, texts] of Object.entries({ ...REVIEW_TEXTS, ...extra })) writeFileSync(join(dir, `${language}.json`), `${JSON.stringify(texts, null, 2)}
`)
  return dir
}
const call = { action: 'callRoute', plugin: 'reviews', route: '/latest', method: 'GET', result: 'latest', status: 'how' }

/** A small plugin with a route that says what it answers, and starters for the editor. */
const reviews = definePlugin({
  name: 'reviews',
  version: '1.0.0',
  description: 'Reviews',
  capabilities: { http: {} },
  server: {
    routes: [{
      method: 'GET',
      path: '/latest',
      auth: 'public',
      rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
      answer: z.object({ items: z.array(z.object({ title: z.string() })) }),
      handler: async () => ({ items: [{ title: 'Great' }] })
    }]
  },
  contributes: {
    website: {
      starters: [
        {
          name: 'reviews-latest',
          label: words('starters.latest.label'),
          description: words('starters.latest.description'),
          component: {
            tree: {
              version: 2,
              nodes: [{
                id: 'root',
                type: 'island',
                render: 'client',
                state: {
                  latest: { type: 'answer', route: { plugin: 'reviews', method: 'GET', route: '/latest' }, initial: { kind: 'literal', value: null } },
                  how: { type: 'text', initial: { kind: 'literal', value: '' } }
                },
                children: [{
                  id: 'box',
                  type: 'element',
                  tag: 'section',
                  children: [
                    { id: 'load', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events: [{ on: 'click', actions: [call] }], children: [{ id: 'load-text', type: 'text', value: { kind: 'literal', value: words('starters.latest.load') } }] },
                    { id: 'list', type: 'each', source: { kind: 'binding', expression: { type: 'path', root: 'state', keys: ['latest', 'items'] } }, item: 'review', key: { type: 'path', root: 'review', keys: ['title'] }, children: [{ id: 'title', type: 'element', tag: 'p', children: [{ id: 'title-text', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'review', keys: ['title'] } } }] }] }
                  ]
                }]
              }]
            },
            props: { heading: { type: 'text', label: words('starters.latest.heading') } },
            variants: { quiet: { label: words('starters.latest.quiet'), classes: ['reviews-quiet'] } },
            defaults: { heading: words('starters.latest.reviews') }
          },
          local: { box: { rules: [{ declarations: { 'row-gap': { kind: 'var', name: 'space-4' } } }] } },
          classes: [{ id: 'reviews-quiet', name: 'reviews-quiet', rules: [{ declarations: { opacity: { kind: 'number', value: 0.8 } } }] }]
        },
        {
          name: 'reviews-raw',
          label: words('starters.raw.label'),
          description: words('starters.raw.description'),
          component: { tree: { version: 2, nodes: [{ id: 'raw', type: 'embed', html: '<p>Hi</p>' }] } }
        },
        // Not named after the plugin: left out, so plugins never take each other's names.
        { name: 'hero-two', label: words('starters.hero.label'), description: words('starters.hero.description'), component: { tree: { version: 2, nodes: [] } } }
      ]
    }
  }
})

describe('starters other plugins give (decision 0009)', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest({ plugins: [reviews] })
    setPluginLocales('reviews', writeReviewLocales())
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')

  it('are listed beside the website\'s own, with the plugin they come from, in the admin\'s language', async () => {
    const listed = await listStarters(site.ctx('editor'), 'nl')
    expect(listed.find(starter => starter.name === 'reviews-latest')).toEqual({ name: 'reviews-latest', label: 'Nieuwste beoordelingen', description: 'Toont de nieuwste beoordelingen.', plugin: 'reviews', added: false })
    expect(listed.map(starter => starter.name)).not.toContain('hero-two')
    // A plugin that is off gives nothing.
    setPluginSwitch(['website', 'reviews'], ['website'])
    expect((await listStarters(site.ctx('editor'), 'nl')).map(starter => starter.name)).not.toContain('reviews-latest')
  })

  it('are added as ordinary components, their texts in each of the site\'s languages, their route calls checked', async () => {
    await expect(addStarter(site.ctx('editor'), 'reviews-latest', { locale: 'en' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const added = await addStarter(admin(), 'reviews-latest', { locale: 'en' })
    expect(added).toMatchObject({ name: 'reviews-latest', label: 'Latest reviews', props: { heading: { type: 'text', label: 'Heading' } }, variants: { quiet: { label: 'Quiet', classes: ['reviews-quiet'] } } })
    // Each language its own text; a language with no file takes the site's default (here Dutch).
    expect(added.defaults.heading).toEqual({ nl: 'Beoordelingen', en: 'Reviews', de: 'Beoordelingen' })
    expect(JSON.stringify((await getComponent(admin(), 'reviews-latest')).tree)).toContain('"nl":"Toon beoordelingen"')
    const styles = await getStyles(admin())
    expect(styles.classes.map(item => item.id)).toContain('reviews-quiet')
    expect((await listStarters(admin(), 'en')).find(starter => starter.name === 'reviews-latest')?.added).toBe(true)
    await expect(addStarter(admin(), 'reviews-latest', { locale: 'en' })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('read the giving plugin’s own catalogue, so a third language is one more file', async () => {
    setPluginLocales('reviews', writeReviewLocales({ de: { starters: { latest: { label: 'Neueste Bewertungen', reviews: 'Bewertungen' } } } }))
    expect((await listStarters(admin(), 'de')).find(starter => starter.name === 'reviews-latest')).toMatchObject({ label: 'Neueste Bewertungen', description: 'Toont de nieuwste beoordelingen.' })
    const added = await addStarter(admin(), 'reviews-latest', { locale: 'de' })
    expect(added.label).toBe('Neueste Bewertungen')
    // German where the file has it; the site's default language (Dutch) for a key it lacks.
    expect(added.defaults.heading).toEqual({ nl: 'Beoordelingen', en: 'Reviews', de: 'Bewertungen' })
    expect(JSON.stringify((await getComponent(admin(), 'reviews-latest')).tree)).toContain('"de":"Toon beoordelingen"')
  })

  it('never bring raw HTML: an embed is the admin\'s own, behind its own permission', async () => {
    await expect(addStarter(admin(), 'reviews-raw', { locale: 'en' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('can\'t be added while the route they call is gone', async () => {
    setPluginSwitch(['website', 'reviews'], ['website'])
    await expect(addStarter(admin(), 'reviews-latest', { locale: 'en' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
