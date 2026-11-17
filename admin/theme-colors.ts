import { contrastRatio, meetsContrast, parseHex, type Rgba } from '@shadestack/styles'
import { DEFAULT_DARK_COLORS, DEFAULT_THEME, type ThemeTokens } from '../shared/theme.ts'

/*
 * The Theme screen's colour logic, apart from the screen so it can be tested: how well the theme's colours read on each
 * other (WCAG contrast), and the dark colours a site starts with when dark mode is switched on.
 */

type Colors = ThemeTokens['colors']

/** How a pair of colours reads as text: AAA (7:1), AA (4.5:1), or too low. */
export type ContrastLevel = 'AAA' | 'AA' | 'low'

/** The pairs the screen checks: text on the background, the primary's own text on the primary, muted text on the background. */
export const CONTRAST_PAIRS = [
  { key: 'text', foreground: 'text', background: 'background' },
  { key: 'primary', foreground: 'primaryContrast', background: 'primary' },
  { key: 'muted', foreground: 'muted', background: 'background' }
] as const satisfies readonly { key: string, foreground: keyof Colors, background: keyof Colors }[]

/** The contrast of `foreground` on `background` and its level; null while either isn't a colour yet (half typed). */
export function contrastOf(foreground: string, background: string): { ratio: number, level: ContrastLevel } | null {
  const fg = parseHex(foreground)
  const bg = parseHex(background)
  if (!fg || !bg) return null
  const ratio = contrastRatio(fg, bg)
  const level: ContrastLevel = meetsContrast(ratio, { level: 'AAA' }) ? 'AAA' : meetsContrast(ratio, { level: 'AA' }) ? 'AA' : 'low'
  return { ratio: Math.round(ratio * 10) / 10, level }
}

const hex = (color: Rgba) => `#${[color.r, color.g, color.b].map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
/** `color` moved `amount` (0 to 1) of the way toward `toward`, in sRGB. */
function mix(color: string, toward: string, amount: number): string {
  const from = parseHex(color)
  const to = parseHex(toward)
  if (!from || !to) return color
  return hex({ r: from.r + (to.r - from.r) * amount, g: from.g + (to.g - from.g) * amount, b: from.b + (to.b - from.b) * amount, a: 1 })
}
const readsOn = (foreground: string, background: string, minimum: number) => {
  const fg = parseHex(foreground)
  const bg = parseHex(background)
  return !!fg && !!bg && contrastRatio(fg, bg) >= minimum
}

/**
 * The dark colours a site starts with when dark mode is switched on. With the default colours, SHADE's own dark ones
 * (`DEFAULT_DARK_COLORS`). Otherwise they follow its light palette: the dark ground is
 * its text colour taken toward black (a slate site gets slate, a grey one grey), the text its light background. A
 * primary or accent that wouldn't stand out on that ground (3:1, as a control must) is turned around: the primary
 * swaps with its own text colour, the accent is lightened. To be changed to the site's own.
 */
export function startingDarkColors(colors: Colors): Colors {
  const defaults = DEFAULT_THEME.colors
  if ((Object.keys(defaults) as (keyof Colors)[]).every(key => colors[key].toLowerCase() === defaults[key])) return { ...DEFAULT_DARK_COLORS }
  const background = mix(colors.text, '#000000', 0.6)
  const dark: Colors = {
    ...colors,
    background,
    surface: mix(colors.text, '#000000', 0.35),
    border: mix(colors.text, '#ffffff', 0.15),
    text: colors.background,
    secondary: colors.surface,
    muted: readsOn(colors.muted, background, 4.5) ? colors.muted : mix(colors.muted, '#ffffff', 0.4)
  }
  if (!readsOn(colors.primary, background, 3)) {
    dark.primary = readsOn(colors.primaryContrast, background, 3) ? colors.primaryContrast : '#fafafa'
    dark.primaryContrast = colors.primary
  }
  if (!readsOn(colors.accent, background, 3)) dark.accent = mix(colors.accent, '#ffffff', 0.5)
  return dark
}
