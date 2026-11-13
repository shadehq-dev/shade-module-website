import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { emptyStyleSheet } from '@shadestack/styles'
import { sql } from 'drizzle-orm'
import { saveLatestStyles } from '../testing/styles.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { updateLatestTheme } from '../testing/theme.ts'
import { getTheme, themeDefaultVariables, themeMediaUses, updateTheme } from '../../server/theme.ts'
import { publicSite, websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { websiteTheme } from '../../server/website.sql.ts'
import { DEFAULT_THEME } from '../../shared/theme.ts'

/*
 * The theme (decisions 0013, 0015), kept by the plugin and given to the site data. Moved from core's
 * settings/server/settings.test.ts.
 */
describe.skipIf(!TEST_DATABASE_URL)('the theme', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  it('is changed by admins, and the site gets it', async () => {
    await expect(updateLatestTheme(site.ctx('editor'), DEFAULT_THEME)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await getTheme(site.ctx('editor'))).toEqual({ ...DEFAULT_THEME, revision: null })
    expect(await site.test.db.$count(websiteTheme)).toBe(0)
    await updateLatestTheme(site.ctx('admin'), { ...DEFAULT_THEME, radius: 12 })
    expect(site.rebuilds).toEqual(['website: update theme'])
    expect((await publicSite(site.token())).theme?.radius).toBe(12)
  })

  it('keeps the consent banner readable: its own colours and the theme\'s it falls back to (decision 0018)', async () => {
    const admin = site.ctx('admin')
    const banner = (hex: string) => ({ ...emptyStyleSheet(), variables: [{ id: 'consent', modes: ['light'], variables: [{ name: 'consent-background', type: 'color', values: { light: { kind: 'color', hex } } }] }] })
    // A dark banner behind the theme's dark text is refused; a light one is fine.
    await expect(saveLatestStyles(admin, banner('#1f2937'))).rejects.toMatchObject({ code: 'VALIDATION', issues: expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining('consent banner') })]) })
    await saveLatestStyles(admin, banner('#f8fafc'))
    // The banner's text is the theme's: a theme whose text is as light as the banner is refused.
    await expect(updateLatestTheme(admin, { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#f1f5f9' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await updateLatestTheme(admin, { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#020617' } })
  })

  it('takes web fonts from the media library\'s WOFF2 files only, and tells media where they are used', async () => {
    const [font] = await site.test.db.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    const [image] = await site.test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10 }).returning()
    await expect(updateLatestTheme(site.ctx('admin'), { ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: image!.id, weight: 'variable', style: 'normal' }] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'webFonts.0.mediaId' }] })
    await updateLatestTheme(site.ctx('admin'), { ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable', style: 'normal' }] })
    expect(await themeMediaUses(site.test.db, font!.id)).toEqual([{ title: 'Theme', locations: ['webFonts.Inter'] }])
    expect(await themeMediaUses(site.test.db, image!.id)).toEqual([])
  })

  // Decision 0013 (B3, 0015): the theme's tokens are the editor's default variables.
  it('gives its tokens as the default variables of the site\'s styles', async () => {
    await updateLatestTheme(site.ctx('admin'), { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#123456' } })
    const variables = await themeDefaultVariables(site.test.db)
    expect(variables.id).toBe('theme')
    expect(variables.variables.find(variable => variable.name === 'color-primary')?.values.light).toEqual({ kind: 'color', hex: '#123456' })
  })

  it('is saved against the revision it was read at: a form opened before another admin saved is a CONFLICT (W7)', async () => {
    const admin = site.ctx('admin')
    const read = await getTheme(admin)
    await updateTheme(admin, { ...read, colors: { ...read.colors, primary: '#123456' } })
    // The second form, read before that save, changes a font: refused, and the first change stays.
    await expect(updateTheme(admin, { ...read, fonts: { ...read.fonts, heading: 'Georgia, serif' } })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await getTheme(admin)).colors.primary).toBe('#123456')
    // Without a revision it is refused as well.
    await expect(updateTheme(admin, DEFAULT_THEME as never)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps the consent banner readable when the theme and the styles are saved at once (W7)', async () => {
    const admin = site.ctx('admin')
    const banner = { ...emptyStyleSheet(), variables: [{ id: 'consent', modes: ['light'], variables: [{ name: 'consent-background', type: 'color', values: { light: { kind: 'color', hex: '#f8fafc' } } }] }] }
    const lightText = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#f1f5f9' } }
    // Each alone is fine: a light banner behind the theme's dark text, light text without a banner of the site's own.
    for (const first of ['styles', 'theme'] as const) {
      await saveLatestStyles(admin, emptyStyleSheet())
      await updateLatestTheme(admin, DEFAULT_THEME)
      const themeRead = (await getTheme(admin)).revision
      const saveBanner = () => saveLatestStyles(admin, banner)
      const saveText = () => updateTheme(admin, { ...lightText, revision: themeRead })
      // The first has written and stops before it commits (at its audit entry) while the second is saved.
      const release = await holdLock(site.test.db, sql`lock table audit_log in exclusive mode`)
      const one = first === 'styles' ? saveBanner() : saveText()
      await untilWaiting(site.test.db, 1, one)
      const two = first === 'styles' ? saveText() : saveBanner()
      await untilWaiting(site.test.db, 2, two)
      await release()
      // The second sees the first and is refused: never both.
      expect(await Promise.all([outcomeOf(one), outcomeOf(two)]), first).toEqual(['ok', 'VALIDATION'])
    }
  })
})
