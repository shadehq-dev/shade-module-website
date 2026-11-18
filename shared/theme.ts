import * as z from 'zod'
// SHADE's look, generated from shade-brand's tokens (plan theme-source-2026-11-16): never edited here, `pnpm brand:check`
// in the workspace names it when it is out of date.
import shadeTheme from './shade-theme.website.json' with { type: 'json' }

/*
 * The theme (decisions 0013, 0015): the site's design tokens, kept by this plugin alone. Core keeps no theme: a
 * frontend without the website plugin styles itself. The tokens are the default variables of the editor's styles
 * (`@shadestack/styles`' `themeVariables`), and `themeToCss` and `fontFacesCss` (`@shadestack/styles`, given again by
 * `@shadestack/render`) write them as CSS for the site. The schema is what keeps that CSS injection-safe: the hex and
 * font patterns below are never to be relaxed.
 */

export const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, 'Hex colour, e.g. #1a2b3c')

/** A CSS font-family stack. Quotes allowed, no semicolons or braces (it is emitted into CSS). */
export const FontStack = z.string().min(1).max(200).regex(/^[\w\s,'"-]+$/, 'Font family names only')

/**
 * A self-hosted web font: a `.woff2` file from the media library under a family name, which the font stacks can then
 * name (`"Inter", system-ui, sans-serif`). `variable` covers every weight (a variable font); otherwise the file is one
 * weight. The client checks the font's licence allows web use.
 */
export const WebFont = z.object({
  family: z.string().trim().min(1).max(60).refine(value => /^[\w -]+$/.test(value), { message: 'Letters, digits, spaces and dashes only', params: { key: 'website.errors.fontFamily' } }),
  mediaId: z.uuid(),
  weight: z.enum(['variable', 'normal', 'bold']).default('variable'),
  style: z.enum(['normal', 'italic']).default('normal')
})
export type WebFont = z.infer<typeof WebFont>

/** The theme's colours: one set for the light look, and the same set for the dark one when the site has it. */
export const ThemeColors = z.object({
  primary: HexColor,
  /** Text colour on top of `primary`. */
  primaryContrast: HexColor,
  secondary: HexColor,
  accent: HexColor,
  background: HexColor,
  surface: HexColor,
  text: HexColor,
  muted: HexColor,
  border: HexColor
})
export type ThemeColors = z.infer<typeof ThemeColors>

/** The site's design tokens, as the site data gives them (`theme`, `@shadestack/render`'s `PublishedTheme`). */
export const ThemeTokens = z.object({
  colors: ThemeColors,
  /**
   * The colours in dark mode, or none: a site without them looks the same in both. With them the site follows the
   * visitor's light or dark setting, and a mode switch on the page (`shade:mode-switch`) changes it.
   */
  darkColors: ThemeColors.nullable().default(null),
  /**
   * The mode a page starts in, with dark colours (`@shadestack/render`'s `startingMode`): `system` follows the
   * visitor's setting, `light` or `dark` starts there whatever it is. A mode switch still changes it, and the visitor's
   * choice is remembered on their device.
   */
  defaultMode: z.enum(['system', 'light', 'dark']).default('system'),
  fonts: z.object({
    heading: FontStack,
    body: FontStack,
    mono: FontStack
  }),
  /** Modular type scale: `--text-base` = base px, each step multiplies by `ratio`. */
  typeScale: z.object({
    base: z.number().min(12).max(24),
    ratio: z.number().min(1.05).max(1.618)
  }),
  /** Spacing unit in px; `--space-N` = N × unit. */
  spacingUnit: z.number().int().min(2).max(16),
  /** Border radius in px for buttons, cards, images. */
  radius: z.number().min(0).max(48),
  /** Max content width in px. */
  containerWidth: z.number().int().min(640).max(1920),
  /** Self-hosted web fonts, by family (at most 12 files). */
  webFonts: z.array(WebFont).max(12).default([])
})
export type ThemeTokens = z.infer<typeof ThemeTokens>

/**
 * The theme as the Theme screen reads it (`GET /theme`), with its revision: when it was last saved (ISO 8601), or null
 * while nothing was saved yet. Saving (`PUT /theme`) sends the revision it was based on (W7, concurrency pass).
 */
export type SavedTheme = ThemeTokens & { revision: string | null }

/**
 * The theme a new site starts with: SHADE's own colours, fonts, spacing and radius (`shade-theme.website.json`), with
 * no dark colours yet; the type scale and the content width are the website plugin's own. Blue on white with system
 * fonts until 17 November 2026.
 */
export const DEFAULT_THEME: ThemeTokens = ThemeTokens.parse({
  colors: shadeTheme.colors,
  darkColors: null,
  fonts: shadeTheme.fonts,
  typeScale: { base: 16, ratio: 1.25 },
  spacingUnit: shadeTheme.spacingUnit,
  radius: shadeTheme.radius,
  containerWidth: 1200,
  webFonts: []
})

/** SHADE's own dark colours: what the default colours get when dark mode is switched on (`startingDarkColors`). */
export const DEFAULT_DARK_COLORS: ThemeColors = ThemeColors.parse(shadeTheme.darkColors)
