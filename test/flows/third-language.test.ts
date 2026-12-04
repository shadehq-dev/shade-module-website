import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '@shadestack/module-sdk/server'
import { setModuleLocales } from '@shadestack/module-sdk/testing'
import { addStarter, listStarters } from '../../server/starters/index.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * A third language needs no code (SHADE batch ES2): one more `locales/de.json` gives a starter's labels and its words on
 * the pages, and a key it lacks falls back to the site's default language. The two shipped files hold the same keys, and
 * every key the starters use is in them.
 */
const LOCALES = fileURLToPath(new URL('../../locales', import.meta.url))
const SOURCE = fileURLToPath(new URL('../../server', import.meta.url))

const keysOf = (value: unknown, prefix = ''): string[] =>
  value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => keysOf(item, prefix ? `${prefix}.${key}` : key)) : [prefix]
const read = (language: string): unknown => JSON.parse(readFileSync(join(LOCALES, `${language}.json`), 'utf8'))

describe('the website plugin\'s locale files', () => {
  it('hold the same keys in English and Dutch', () => {
    expect(keysOf(read('nl')).sort()).toEqual(keysOf(read('en')).sort())
  })

  it('hold every key the plugin\'s code names', () => {
    const have = new Set(keysOf(read('en')))
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))
    const used = files(SOURCE).flatMap(file => [...readFileSync(file, 'utf8').matchAll(/\bt\('(starters\.[\w.-]+)'\)/g)].map(match => match[1]!))
    expect(used.length).toBeGreaterThan(100)
    expect(used.filter(key => !have.has(key))).toEqual([])
    // The keys written with a number (`t(`starters.grid.item-${n}`)`).
    for (const key of ['starters.grid.item-1', 'starters.grid.item-3', 'starters.features.feature-1', 'starters.features.feature-3']) expect(have.has(key)).toBe(true)
  })
})

describe('a third language for the website\'s own starters', () => {
  let site: WebsiteTest
  const admin = (): ServiceContext => site.ctx('admin')

  beforeEach(async () => {
    site = await websiteTest()
    const dir = mkdtempSync(join(tmpdir(), 'website-locales-'))
    cpSync(LOCALES, dir, { recursive: true })
    writeFileSync(join(dir, 'de.json'), `${JSON.stringify({ starters: { hero: { 'label': 'Aufmacher', 'a-headline-that-says-what-you-do': 'Eine Überschrift, die sagt, was Sie tun' } } }, null, 2)}\n`)
    setModuleLocales('website', dir)
  })
  afterEach(async () => {
    setModuleLocales('website', LOCALES)
    await site.drop()
  })

  it('shows a German label on the Components screen, and the default language\'s for a key de.json lacks', async () => {
    const listed = await listStarters(admin(), 'de')
    expect(listed.find(starter => starter.name === 'hero')?.label).toBe('Aufmacher')
    // The test site's default language is Dutch.
    expect(listed.find(starter => starter.name === 'section')?.label).toBe('Sectie')
  })

  it('builds German words for a site that has German among its languages', async () => {
    const hero = await addStarter(admin(), 'hero', { locale: 'de' })
    expect(hero.label).toBe('Aufmacher')
    expect(hero.defaults.headline).toEqual({ nl: 'Een kop die zegt wat je doet', en: 'A headline that says what you do', de: 'Eine Überschrift, die sagt, was Sie tun' })
    // A key without a German text takes the site's default language.
    expect(hero.props.image).toMatchObject({ label: 'Afbeelding' })
  })
})
