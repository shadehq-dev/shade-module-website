import { DEFAULT_THEME as DEFAULT_TOKENS } from '@shadestack/styles'
import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, ThemeTokens } from '../../shared/theme'

describe('the theme schema', () => {
  it('starts a new site with the styles package default tokens', () => {
    expect(DEFAULT_THEME).toEqual({ ...DEFAULT_TOKENS, darkColors: null, webFonts: [] })
  })

  it('refuses what could end the CSS it is written into', () => {
    const refused = (theme: unknown) => ThemeTokens.safeParse(theme).success === false
    expect(refused({ ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: 'red;}body{' } })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, fonts: { ...DEFAULT_THEME.fonts, body: 'Inter; } * {' } })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, webFonts: [{ family: 'Evil"}', mediaId: '6f1c2a4e-1d3b-4c5a-9e7f-0a1b2c3d4e5f' }] })).toBe(true)
    expect(refused({ ...DEFAULT_THEME, webFonts: [{ family: 'Inter', mediaId: '6f1c2a4e-1d3b-4c5a-9e7f-0a1b2c3d4e5f' }] })).toBe(false)
  })
})
