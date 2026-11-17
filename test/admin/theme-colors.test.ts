import { describe, expect, it } from 'vitest'
import { contrastRatio, parseHex } from '@shadestack/styles'
import { contrastOf, startingDarkColors } from '../../admin/theme-colors.ts'
import { DEFAULT_DARK_COLORS, DEFAULT_THEME } from '../../shared/theme.ts'

const ratio = (foreground: string, background: string) => contrastRatio(parseHex(foreground)!, parseHex(background)!)

/** A grey site, as SHADE's own: a near-black primary, which can't stay as it is on a dark ground. */
const GREY = { primary: '#171717', primaryContrast: '#ffffff', secondary: '#525252', accent: '#737373', background: '#ffffff', surface: '#fafafa', text: '#404040', muted: '#6b6b6b', border: '#e5e5e5' }
/** A slate site with a blue primary (the default theme until 17 November 2026). */
const SLATE = { primary: '#2563eb', primaryContrast: '#ffffff', secondary: '#0f172a', accent: '#f59e0b', background: '#ffffff', surface: '#f8fafc', text: '#0f172a', muted: '#64748b', border: '#e2e8f0' }

describe('the theme\'s contrast', () => {
  it('rates a pair AAA, AA or low, and waits for a colour that is half typed', () => {
    expect(contrastOf('#000000', '#ffffff')).toEqual({ ratio: 21, level: 'AAA' })
    expect(contrastOf('#767676', '#ffffff')?.level).toBe('AA')
    expect(contrastOf('#aaaaaa', '#ffffff')?.level).toBe('low')
    expect(contrastOf('#12', '#ffffff')).toBeNull()
  })
})

describe('the dark colours a site starts with', () => {
  it('gives the default colours SHADE\'s own dark ones, whatever their case', () => {
    expect(startingDarkColors(DEFAULT_THEME.colors)).toEqual(DEFAULT_DARK_COLORS)
    expect(startingDarkColors({ ...DEFAULT_THEME.colors, border: DEFAULT_THEME.colors.border.toUpperCase() })).toEqual(DEFAULT_DARK_COLORS)
    // One colour changed and they follow the palette instead.
    expect(startingDarkColors({ ...DEFAULT_THEME.colors, primary: '#2563eb' })).not.toEqual(DEFAULT_DARK_COLORS)
  })

  it('follows the light palette: a dark ground from its text colour, its background as the text, readable', () => {
    for (const colors of [SLATE, GREY]) {
      const dark = startingDarkColors(colors)
      expect(dark.text).toBe(colors.background)
      expect(ratio(dark.text, dark.background)).toBeGreaterThanOrEqual(7)
      expect(ratio(dark.muted, dark.background)).toBeGreaterThanOrEqual(4.5)
      // The primary stands out on the ground (3:1, as a control must), and its own text reads on it.
      expect(ratio(dark.primary, dark.background)).toBeGreaterThanOrEqual(3)
      expect(ratio(dark.primaryContrast, dark.primary)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the slate of a slate site and the grey of a grey one', () => {
    // Slate: blue above red; grey: the channels equal.
    const slate = parseHex(startingDarkColors(SLATE).background)!
    expect(slate.b).toBeGreaterThan(slate.r)
    const grey = parseHex(startingDarkColors(GREY).background)!
    expect(grey.r).toBe(grey.b)
  })

  it('turns a near-black primary around: it becomes the light text colour, its text the dark primary', () => {
    const dark = startingDarkColors(GREY)
    expect(dark.primary).toBe('#ffffff')
    expect(dark.primaryContrast).toBe('#171717')
    // A primary that already stands out on the ground stays.
    expect(startingDarkColors(SLATE).primary).toBe(SLATE.primary)
  })
})
