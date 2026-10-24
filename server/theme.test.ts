import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getPublicSite, listAudit, tables, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { DEFAULT_THEME } from '@shadestack/plugin-sdk/server'
import { getClientCss, getTheme, themeDefaultVariables, themeMediaUses, updateClientCss, updateTheme } from './theme'
import { websiteTest, type WebsiteTest } from './test-support'
import { websiteTheme } from './website.sql'

/*
 * The theme and the client's CSS (decisions 0013, 0015), kept by the plugin and given to the site data. Moved from
 * core's settings/server/client-css.test.ts and settings.test.ts.
 */
describe.skipIf(!TEST_DATABASE_URL)('the theme', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  it('lets admins write CSS on top of the theme, and the site gets it', async () => {
    const admin = site.ctx('admin')
    expect(await getClientCss(admin)).toEqual({ css: '' })
    const css = '.site-header { border-bottom: 2px solid var(--color-primary); }'
    expect(await updateClientCss(admin, { css })).toEqual({ css })
    expect(site.rebuilds).toEqual(['website: update custom CSS'])
    expect((await getPublicSite(site.token())).clientCss).toBe(css)
    // The theme itself is untouched, and saving the theme keeps the CSS.
    expect(await getTheme(admin)).toEqual(DEFAULT_THEME)
    await updateTheme(admin, { ...DEFAULT_THEME, radius: 12 })
    expect((await getClientCss(admin)).css).toBe(css)
    expect((await getPublicSite(site.token())).theme.radius).toBe(12)

    // The same CSS again: no write, no rebuild.
    await updateClientCss(admin, { css })
    expect(site.rebuilds).toEqual(['website: update custom CSS', 'website: update theme'])
    expect((await listAudit(admin, { search: 'custom CSS' })).items).toHaveLength(1)
  })

  it('is for admins, and never closes its style element', async () => {
    await expect(updateClientCss(site.ctx('editor'), { css: 'a{}' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateTheme(site.ctx('editor'), DEFAULT_THEME)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await getTheme(site.ctx('editor'))).toEqual(DEFAULT_THEME)
    await expect(updateClientCss(site.ctx('admin'), { css: 'a{}</STYLE><script>alert(1)</script>' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateClientCss(site.ctx('admin'), { css: 'a'.repeat(100_001) })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await site.test.db.$count(websiteTheme)).toBe(0)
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
