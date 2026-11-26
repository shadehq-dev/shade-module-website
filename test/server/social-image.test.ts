import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decompress } from 'wawoff2'
import { drawSocialImage, socialImageFont, socialImageInput, socialImageKey, socialImageSvg } from '../../server/social-image.ts'
import { DEFAULT_THEME, type ThemeTokens } from '../../shared/theme.ts'
import { pngSize } from '../testing/png.ts'

/*
 * The generated social image (server/social-image.ts): which of the theme's web fonts it is drawn in, what its key
 * follows, and the PNG itself, drawn in Geist (test/testing/fixtures, under the SIL Open Font License).
 */
const geist = new Uint8Array(readFileSync(new URL('../testing/fixtures/Geist-Variable.woff2', import.meta.url)))
const HEADING = '00000000-0000-4000-8000-000000000001'
const BODY = '00000000-0000-4000-8000-000000000002'

const theme = (changes: Partial<ThemeTokens> = {}): ThemeTokens => ({
  ...DEFAULT_THEME,
  fonts: { heading: '"Geist", system-ui, sans-serif', body: 'Inter, sans-serif', mono: 'monospace' },
  webFonts: [
    { family: 'Inter', mediaId: BODY, weight: 'variable', style: 'normal' },
    { family: 'Geist', mediaId: HEADING, weight: 'variable', style: 'normal' }
  ],
  ...changes
})

describe('the generated social image', () => {
  it('is drawn in the heading font\'s web font, else the body\'s, else any; a theme without one gets none', () => {
    expect(socialImageFont(theme())?.mediaId).toBe(HEADING)
    expect(socialImageFont(theme({ fonts: { heading: 'Georgia, serif', body: '"Inter"', mono: 'monospace' } }))?.mediaId).toBe(BODY)
    expect(socialImageFont(theme({ fonts: { heading: 'Georgia, serif', body: 'Arial', mono: 'monospace' } }))?.mediaId).toBe(BODY)
    expect(socialImageFont(theme({ webFonts: [] }))).toBeNull()
    expect(socialImageInput(theme({ webFonts: [] }), 'Over ons', 'Voorbeeld')).toBeNull()
  })

  it('takes an upright bold file of the family before a variable one, and that before a regular one', () => {
    const files = (['normal', 'variable', 'bold'] as const).map((weight, index) => ({ family: 'Geist', mediaId: `00000000-0000-4000-8000-00000000001${index}`, weight, style: 'normal' as const }))
    expect(socialImageFont(theme({ webFonts: [{ ...files[2]!, style: 'italic' }, ...files] }))?.mediaId).toBe(files[2]!.mediaId)
    expect(socialImageFont(theme({ webFonts: files.slice(0, 2) }))?.mediaId).toBe(files[1]!.mediaId)
  })

  it('has a key that changes with the title, the theme\'s colours or font and the site name, and only then', () => {
    const key = socialImageKey(socialImageInput(theme(), 'Over ons', 'Voorbeeld')!)
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect(socialImageKey(socialImageInput(theme(), '  Over   ons ', 'Voorbeeld')!)).toBe(key)
    expect(socialImageKey(socialImageInput(theme({ radius: 2 }), 'Over ons', 'Voorbeeld')!)).toBe(key)
    expect(socialImageKey(socialImageInput(theme(), 'Contact', 'Voorbeeld')!)).not.toBe(key)
    expect(socialImageKey(socialImageInput(theme(), 'Over ons', 'Ander')!)).not.toBe(key)
    expect(socialImageKey(socialImageInput(theme({ colors: { ...DEFAULT_THEME.colors, background: '#000000' } }), 'Over ons', 'Voorbeeld')!)).not.toBe(key)
    expect(socialImageKey(socialImageInput(theme({ fonts: { heading: 'Inter', body: 'Inter', mono: 'monospace' } }), 'Over ons', 'Voorbeeld')!)).not.toBe(key)
  })

  it('uses the dark colours of a site that starts dark', () => {
    const dark = { ...DEFAULT_THEME.colors, background: '#0a0a0a', text: '#fafafa' }
    expect(socialImageInput(theme({ darkColors: dark, defaultMode: 'dark' }), 'Over ons', 'Voorbeeld')!.colors.background).toBe('#0a0a0a')
    expect(socialImageInput(theme({ darkColors: dark, defaultMode: 'system' }), 'Over ons', 'Voorbeeld')!.colors.background).toBe(DEFAULT_THEME.colors.background)
  })

  it('is a PNG of 1200 by 630, for a short title and a long one', async () => {
    const font = await decompress(geist)
    for (const title of ['Over ons', 'Een veel langere titel die over meer regels loopt dan de ruimte heeft, met nog meer woorden erachter, en nog meer, tot hij wordt afgekapt']) {
      const png = await drawSocialImage(socialImageInput(theme(), title, 'Voorbeeld')!, font)
      expect(pngSize(png)).toEqual({ width: 1200, height: 630 })
    }
  })

  it('is an SVG whose paths carry no box attributes, which the upload check refuses', async () => {
    const svg = await socialImageSvg(socialImageInput(theme(), 'Over ons', 'Voorbeeld')!, await decompress(geist))
    expect(svg).toMatch(/<path /)
    expect(svg).not.toMatch(/<path\b[^>]* (?:x|y|width|height)="/)
  })
})
