import { readFileSync } from 'node:fs'
import { themeWarnings } from '@shadestack/styles'
import { describe, expect, it } from 'vitest'
import { DEFAULT_DARK_COLORS, DEFAULT_THEME, ThemeTokens } from '../../shared/theme.ts'

/** shade-brand's generated theme variables, as this plugin keeps its copy of them. */
const generated = JSON.parse(readFileSync(new URL('../../shared/shade-theme.website.json', import.meta.url), 'utf8')) as Record<string, unknown>

describe('the theme schema', () => {
  it('starts a new site with a theme the styles take without a warning', () => {
    expect(themeWarnings(DEFAULT_THEME)).toEqual([])
    expect(DEFAULT_THEME).toMatchObject({ darkColors: null, webFonts: [] })
  })

  it('starts from SHADE\'s generated colours, fonts, spacing and radius, keeping its own type scale and width', () => {
    expect(DEFAULT_THEME).toMatchObject({ colors: generated.colors, fonts: generated.fonts, spacingUnit: generated.spacingUnit, radius: generated.radius })
    expect(DEFAULT_DARK_COLORS).toEqual(generated.darkColors)
    expect(DEFAULT_THEME).toMatchObject({ typeScale: { base: 16, ratio: 1.25 }, containerWidth: 1200 })
  })

  it('starts where the visitor\'s device says unless the theme names a mode, and takes only the three modes', () => {
    expect(DEFAULT_THEME.defaultMode).toBe('system')
    const { defaultMode: _defaultMode, ...saved } = DEFAULT_THEME
    expect(ThemeTokens.parse(saved).defaultMode).toBe('system')
    expect(ThemeTokens.parse({ ...DEFAULT_THEME, darkColors: DEFAULT_DARK_COLORS, defaultMode: 'dark' }).defaultMode).toBe('dark')
    expect(ThemeTokens.safeParse({ ...DEFAULT_THEME, defaultMode: 'night' }).success).toBe(false)
  })

  it('refuses what could end the CSS it is written into', () => {
    const refused = (theme: unknown) => ThemeTokens.safeParse(theme).success === false
    expect(refused({ ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: 'red;}body{' } })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, fonts: { ...DEFAULT_THEME.fonts, body: 'Inter; } * {' } })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, webFonts: [{ family: 'Evil"}', mediaId: '6f1c2a4e-1d3b-4c5a-9e7f-0a1b2c3d4e5f' }] })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: '6f1c2a4e-1d3b-4c5a-9e7f-0a1b2c3d4e5f' }] })).toBe(false)
  })
})
