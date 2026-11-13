import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { emptyStyleSheet } from '@shadestack/styles'
import { saveLatestStyles } from '../testing/styles.ts'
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
    await expect(updateTheme(site.ctx('editor'), DEFAULT_THEME)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await getTheme(site.ctx('editor'))).toEqual(DEFAULT_THEME)
    expect(await site.test.db.$count(websiteTheme)).toBe(0)
    await updateTheme(site.ctx('admin'), { ...DEFAULT_THEME, radius: 12 })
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
    await expect(updateTheme(admin, { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#f1f5f9' } })).rejects.toMatchObject({ code: 'VALIDATION' })
    await updateTheme(admin, { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#020617' } })
  })

  it('takes web fonts from the media library\'s WOFF2 files only, and tells media where they are used', async () => {
    const [font] = await site.test.db.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    const [image] = await site.test.db.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10 }).returning()
    await expect(updateTheme(site.ctx('admin'), { ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: image!.id, weight: 'variable', style: 'normal' }] })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'webFonts.0.mediaId' }] })
    await updateTheme(site.ctx('admin'), { ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: font!.id, weight: 'variable', style: 'normal' }] })
    expect(await themeMediaUses(site.test.db, font!.id)).toEqual([{ title: 'Theme', locations: ['webFonts.Inter'] }])
    expect(await themeMediaUses(site.test.db, image!.id)).toEqual([])
  })

  // Decision 0013 (B3, 0015): the theme's tokens are the editor's default variables.
  it('gives its tokens as the default variables of the site\'s styles', async () => {
    await updateTheme(site.ctx('admin'), { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#123456' } })
    const variables = await themeDefaultVariables(site.test.db)
    expect(variables.id).toBe('theme')
    expect(variables.variables.find(variable => variable.name === 'color-primary')?.values.light).toEqual({ kind: 'color', hex: '#123456' })
  })
})
