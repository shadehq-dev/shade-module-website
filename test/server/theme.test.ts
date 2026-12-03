import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getEntry, publishEntry, saveEntry } from '@shadestack/plugin-sdk/server'
import { holdLock, outcomeOf, tables, untilWaiting } from '@shadestack/plugin-sdk/testing'
import { emptyStyleSheet } from '@shadestack/styles'
import { eq, sql } from 'drizzle-orm'
import { saveLatestStyles } from '../testing/styles.ts'
import { latestThemeVersion, publishTheme, saveThemeDraft } from '../testing/theme.ts'
import { readStyleSheet } from '../../server/styles.ts'
import { readDraftTheme, readPublishedTheme, themeChanges, themeMediaUses } from '../../server/theme.ts'
import { publicSite, websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { THEME } from '../../shared/collections.ts'
import { DEFAULT_THEME, type ThemeTokens } from '../../shared/theme.ts'

/*
 * The theme (decisions website:0001, 0015): the single entry of the plugin's collection `website-theme`, saved as a draft and
 * published like any entry. The site shows its published version, the editors its latest draft.
 */
describe('the theme', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const radiusOf = (sheet: Awaited<ReturnType<typeof readStyleSheet>>) => sheet.variables[0]!.variables.find(variable => variable.name === 'radius')!.values.light
  const banner = (hex: string) => ({ ...emptyStyleSheet(), variables: [{ id: 'consent', modes: ['light'], variables: [{ name: 'consent-background', type: 'color', values: { light: { kind: 'color', hex } } }] }] })
  const lightText: ThemeTokens = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#f1f5f9' } }

  it('is a draft until it is published: the site shows the published version, the editors the draft', async () => {
    const admin = site.ctx('admin')
    await saveThemeDraft(admin, { ...DEFAULT_THEME, radius: 12 })
    expect((await publicSite(site.token())).theme?.radius).toBe(DEFAULT_THEME.radius)
    expect((await readDraftTheme(site.ctx().db)).radius).toBe(12)
    expect(await readPublishedTheme(site.ctx().db)).toEqual(DEFAULT_THEME)
    // The editor's styles hold the draft's variables, the styles a publish compiles the published ones.
    expect(radiusOf(await readStyleSheet(site.ctx().db))).toMatchObject({ value: 12 })
    expect(radiusOf(await readStyleSheet(site.ctx().db, true))).toMatchObject({ value: DEFAULT_THEME.radius })

    // Published (SHADE then rebuilds the site, as for any collection on the public API).
    await publishEntry(admin, THEME, '1', {})
    expect((await publicSite(site.token())).theme?.radius).toBe(12)
    expect(radiusOf(await readStyleSheet(site.ctx().db, true))).toMatchObject({ value: 12 })
  })

  it('is changed and published by admins; editors read it', async () => {
    const editor = site.ctx('editor')
    await expect(saveThemeDraft(editor, DEFAULT_THEME)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await saveThemeDraft(site.ctx('admin'), { ...DEFAULT_THEME, radius: 4 })
    expect((await getEntry(editor, THEME, '1')).data.tokens).toMatchObject({ radius: 4 })
    await expect(publishEntry(editor, THEME, '1', {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('takes only tokens its schema accepts, filling a section added later with its default', async () => {
    const admin = site.ctx('admin')
    // A colour that isn't one, and a font stack that would end the CSS rule: refused, never repaired.
    await expect(saveThemeDraft(admin, { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: 'red' } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'data.tokens.colors.primary' })] })
    await expect(saveThemeDraft(admin, { ...DEFAULT_THEME, fonts: { ...DEFAULT_THEME.fonts, body: 'x; } body { color: red' } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'data.tokens.fonts.body' })] })
    await expect(saveEntry(admin, THEME, '1', { data: { tokens: 'dark' }, baseVersionId: null })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Tokens saved before `defaultMode` existed take its default.
    const { defaultMode: _mode, ...older } = DEFAULT_THEME
    const saved = await saveEntry(admin, THEME, '1', { data: { tokens: older }, baseVersionId: null })
    expect(saved.data.tokens).toEqual(DEFAULT_THEME)
  })

  it('is saved against the version it was read at: a form opened before another admin saved is a CONFLICT', async () => {
    const admin = site.ctx('admin')
    await saveThemeDraft(admin, DEFAULT_THEME)
    const read = await latestThemeVersion(admin)
    await saveEntry(admin, THEME, '1', { data: { tokens: { ...DEFAULT_THEME, radius: 2 } }, baseVersionId: read })
    await expect(saveEntry(admin, THEME, '1', { data: { tokens: { ...DEFAULT_THEME, radius: 3 } }, baseVersionId: read })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await readDraftTheme(site.ctx().db)).radius).toBe(2)
  })

  it('takes web fonts from the media library\'s WOFF2 files only, at the save and again at the publish', async () => {
    const admin = site.ctx('admin')
    const [font] = await site.test.owner.insert(tables.media).values({ filename: 'Inter.woff2', storageKey: 'inter.woff2', mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning()
    const [image] = await site.test.owner.insert(tables.media).values({ filename: 'voorbeeld.jpg', storageKey: 'voorbeeld.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10 }).returning()
    const withFont = (mediaId: string): ThemeTokens => ({ ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId, weight: 'variable', style: 'normal' }] })
    await expect(saveThemeDraft(admin, withFont(image!.id))).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'data.tokens.webFonts.0.mediaId' })] })
    await saveThemeDraft(admin, withFont(font!.id))
    // The file isn't a WOFF2 font any more when the draft is published: refused.
    await site.test.owner.update(tables.media).set({ mime: 'font/ttf' }).where(eq(tables.media.id, font!.id))
    await expect(publishEntry(admin, THEME, '1', {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'tokens.webFonts.0.mediaId' })] })
    await site.test.owner.update(tables.media).set({ mime: 'font/woff2' }).where(eq(tables.media.id, font!.id))
    await publishEntry(admin, THEME, '1', {})
    expect(await themeMediaUses(site.ctx().db, image!.id)).toEqual([])
  })

  it('tells the media library which fonts its draft, its published version and a version waiting to go live use', async () => {
    const admin = site.ctx('admin')
    const insertFont = async (filename: string) => (await site.test.owner.insert(tables.media).values({ filename, storageKey: filename, mime: 'font/woff2', size: 64, width: 0, height: 0 }).returning())[0]!
    const [inter, lora] = [await insertFont('Inter.woff2'), await insertFont('Lora.woff2')]
    await publishTheme(admin, { ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: inter.id, weight: 'variable', style: 'normal' }] })
    // The draft moves on to Lora: Inter is still live.
    await saveThemeDraft(admin, { ...DEFAULT_THEME, webFonts: [{ family: 'Lora', mediaId: lora.id, weight: 'variable', style: 'normal' }] })
    expect(await themeMediaUses(site.ctx().db, inter.id)).toEqual([{ title: 'Theme', locations: ['webFonts.Inter'] }])
    expect(await themeMediaUses(site.ctx().db, lora.id)).toEqual([{ title: 'Theme', locations: ['webFonts.Lora'] }])
  })

  it('keeps the consent banner readable: checked at the save, and at the publish against the styles as they are then (decision 0017)', async () => {
    const admin = site.ctx('admin')
    // A dark banner behind the published theme's dark text is refused; a light one is fine.
    await expect(saveLatestStyles(site.ctx('admin'), banner('#1f2937'))).rejects.toMatchObject({ code: 'VALIDATION', issues: expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining('consent banner') })]) })
    await saveLatestStyles(site.ctx('admin'), banner('#f8fafc'))
    // The banner's text is the theme's: a draft whose text is as light as the banner is refused.
    await expect(saveThemeDraft(admin, lightText)).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'data.tokens.colors' })] })
    // Saved while the site had no banner of its own, then the banner came: the publish refuses it.
    await saveLatestStyles(site.ctx('admin'), emptyStyleSheet())
    await saveThemeDraft(admin, lightText)
    await saveLatestStyles(site.ctx('admin'), banner('#f8fafc'))
    await expect(publishEntry(admin, THEME, '1', {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'tokens.colors' })] })
    expect(await readPublishedTheme(site.ctx().db)).toEqual(DEFAULT_THEME)
  })

  it('keeps the consent banner readable when the theme is published and the styles saved at once (W7)', async () => {
    const admin = site.ctx('admin')
    for (const first of ['styles', 'theme'] as const) {
      // Each alone is fine: a light banner behind the published theme's dark text, light text without a banner.
      await saveLatestStyles(site.ctx('admin'), emptyStyleSheet())
      await publishTheme(admin, DEFAULT_THEME)
      await saveThemeDraft(admin, lightText)
      const saveBanner = () => saveLatestStyles(site.ctx('admin'), banner('#f8fafc'))
      const publishText = () => publishEntry(admin, THEME, '1', {})
      // The first has written and stops before it commits (at its audit entry) while the second runs.
      const release = await holdLock(site.test.owner, sql`lock table audit_log in exclusive mode`)
      const one = first === 'styles' ? saveBanner() : publishText()
      await untilWaiting(site.test.owner, 1, one)
      const two = first === 'styles' ? publishText() : saveBanner()
      await untilWaiting(site.test.owner, 2, two)
      await release()
      // The second sees the first and is refused: never both.
      expect(await Promise.all([outcomeOf(one), outcomeOf(two)]), first).toEqual(['ok', 'VALIDATION'])
    }
  })

  it('says what changed between two versions, token by token', () => {
    const after: ThemeTokens = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#22334d' }, radius: 12, darkColors: { ...DEFAULT_THEME.colors } }
    const { changes, more } = themeChanges({ ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#1a2b3c' } }, after)
    expect(more).toBe(0)
    expect(changes).toEqual(expect.arrayContaining([
      { kind: 'changed', label: { message: 'Primary colour', key: 'website.theme.changes.paths.colors.primary' }, excerpt: '#1a2b3c → #22334d' },
      { kind: 'changed', label: { message: 'Corner radius', key: 'website.theme.changes.paths.radius' }, excerpt: `${DEFAULT_THEME.radius} → 12` }
    ]))
    // Dark colours switched on are added as a whole; changed later, colour by colour.
    expect(changes.find(change => change.label.key === 'website.theme.changes.paths.darkColors')?.kind).toBe('added')
    const darker = themeChanges(after, { ...after, darkColors: { ...after.darkColors!, primary: '#000000' } }).changes
    expect(darker).toEqual([{ kind: 'changed', label: { message: 'Primary colour (dark)', key: 'website.theme.changes.dark.primary' }, excerpt: `${after.darkColors!.primary} → #000000` }])
    expect(themeChanges(DEFAULT_THEME, DEFAULT_THEME).changes).toEqual([])
  })
})
