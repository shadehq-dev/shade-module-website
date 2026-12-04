import { eq, inArray } from 'drizzle-orm'
import * as z from 'zod'
import {
  assertCan,
  conflict,
  findMediaTypes,
  saveEntry,
  type ServiceContext,
  isShadeError,
  parseInput,
  versionsAwaitingPublish,
  type DbOrTx,
  type FieldCheck,
  type ModuleMediaUse,
  type PublishCheck,
  type SaveCheck,
  type ValueChange,
  type ValueChanges
} from '@shadestack/module-sdk/server'
import { consentContrastIssues, themeVariables } from '@shadestack/styles'
import { THEME } from '../shared/collections.ts'
import { DEFAULT_THEME, ThemeColors, ThemeTokens } from '../shared/theme.ts'
import { websiteTheme, websiteThemeVersions } from './collections.generated.sql.ts'
import { readStyleSheet, THEME_COLLECTION } from './styles.ts'
import { websiteStyles } from './website.sql.ts'

/*
 * The theme (decisions website:0001, 0015): the site's design tokens, the single entry of the module's collection
 * `website-theme` (shared/collections.ts), saved as a draft and published like any entry. Its one json field `tokens`
 * is checked here (`website:theme`); its published version is what the site shows (the site data, `/theme.css`,
 * SHADE's link page, the generated social image, the styles the publish compiles), its latest draft what the editors
 * show (the Theme page, the visual editor's styles and canvas).
 */

/** The singleton's one row. */
const ROW_ID = 1

type Issue = { path: string, message: string }

/** Paths (`colors.primary`) whose values differ between two plain objects. */
function changedPaths(before: unknown, after: unknown, base = ''): string[] {
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    return [...keys].flatMap(key => changedPaths(
      (before as Record<string, unknown>)[key],
      (after as Record<string, unknown>)[key],
      base ? `${base}.${key}` : key
    ))
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [base]
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Tokens with the defaults of the sections or keys they lack (added to the theme after they were saved). */
function withDefaults(value: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  for (const [section, defaults] of Object.entries(DEFAULT_THEME)) {
    const current = value[section]
    merged[section] = isRecord(defaults) ? { ...defaults, ...(isRecord(current) ? current : {}) } : current ?? defaults
  }
  return merged
}

/** Stored tokens as the readers use them: the defaults where they lack something, `DEFAULT_THEME` for none. */
function readTokens(stored: unknown): ThemeTokens {
  if (!isRecord(stored)) return DEFAULT_THEME
  const parsed = ThemeTokens.safeParse(withDefaults(stored))
  return parsed.success ? parsed.data : DEFAULT_THEME
}

/**
 * The published theme, without a permission check, for the module's read models and services: the site data and
 * `/theme.css`, SHADE's link page, the social image and the styles a publish compiles. `DEFAULT_THEME` while it was
 * never published.
 */
export async function readPublishedTheme(db: DbOrTx): Promise<ThemeTokens> {
  const [row] = await db.select({ tokens: websiteThemeVersions.tokens })
    .from(websiteTheme)
    .innerJoin(websiteThemeVersions, eq(websiteThemeVersions.id, websiteTheme.publishedVersionId))
    .where(eq(websiteTheme.id, ROW_ID))
  return readTokens(row?.tokens)
}

/**
 * The theme's latest draft (the entry's working copy), without a permission check, for what the editors show: the
 * visual editor's styles and canvas. `DEFAULT_THEME` while it was never saved.
 */
export async function readDraftTheme(db: DbOrTx): Promise<ThemeTokens> {
  const [row] = await db.select({ tokens: websiteTheme.tokens }).from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  return readTokens(row?.tokens)
}

// ─── the AI's tools ──────────────────────────────────────────────────────────────────────────────

/** What `website_save_theme_draft` may change: sections or single tokens, strictly (a key it doesn't know is refused). */
export const ThemeChanges = z.strictObject({
  colors: z.strictObject(ThemeColors.shape).partial().optional(),
  darkColors: z.strictObject(ThemeColors.shape).partial().nullable().optional(),
  defaultMode: ThemeTokens.shape.defaultMode.optional(),
  fonts: z.strictObject(ThemeTokens.shape.fonts.shape).partial().optional(),
  typeScale: z.strictObject(ThemeTokens.shape.typeScale.shape).partial().optional(),
  spacingUnit: ThemeTokens.shape.spacingUnit.optional(),
  radius: ThemeTokens.shape.radius.optional(),
  containerWidth: ThemeTokens.shape.containerWidth.optional(),
  webFonts: ThemeTokens.shape.webFonts.optional()
})
export type ThemeChanges = z.infer<typeof ThemeChanges>

/** The schema's rules in a line, for the model (`website_get_theme`). */
export const THEME_RULES = 'Colours are hex (#rgb or #rrggbb). Fonts are family names with commas and quotes only, no semicolons or braces. typeScale.base is 12 to 24, typeScale.ratio 1.05 to 1.618, spacingUnit a whole number 2 to 16, radius 0 to 48, containerWidth a whole number 640 to 1920. darkColors is a full set of colours or null for no dark look; a first darkColors change starts from the light colours. webFonts (at most 12) name WOFF2 files of the media library by mediaId, and replace the list as a whole. The consent banner must stay readable against the site\'s styles.'

/**
 * `tokens` with `changes` merged in: a section's keys one by one (dark colours starting from the light ones when there
 * are none), a single token or the web fonts list replaced. The result is checked as a whole by the save.
 */
export function mergeTheme(tokens: ThemeTokens, changes: ThemeChanges): ThemeTokens {
  const merged: ThemeTokens = { ...tokens }
  if (changes.colors) merged.colors = { ...tokens.colors, ...changes.colors }
  if (changes.darkColors !== undefined) merged.darkColors = changes.darkColors && { ...(tokens.darkColors ?? tokens.colors), ...changes.darkColors }
  if (changes.fonts) merged.fonts = { ...tokens.fonts, ...changes.fonts }
  if (changes.typeScale) merged.typeScale = { ...tokens.typeScale, ...changes.typeScale }
  for (const key of ['defaultMode', 'spacingUnit', 'radius', 'containerWidth', 'webFonts'] as const) {
    if (changes[key] !== undefined) Object.assign(merged, { [key]: changes[key] })
  }
  return merged
}

/** The theme's draft and published tokens with their versions, for an actor who may read it (`website_get_theme`). */
export async function getThemeState(ctx: ServiceContext) {
  assertCan(ctx.actor, `collections.${THEME}.read`)
  const [row] = await ctx.db.select({ latestVersionId: websiteTheme.latestVersionId, publishedVersionId: websiteTheme.publishedVersionId }).from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  const latest = row?.latestVersionId ?? null
  const published = row?.publishedVersionId ?? null
  return {
    draftVersionId: latest,
    draft: await readDraftTheme(ctx.db),
    publishedVersionId: published,
    published: await readPublishedTheme(ctx.db),
    hasUnpublishedChanges: latest !== null && latest !== published,
    rules: THEME_RULES
  }
}

/**
 * Saves `changes` merged onto the theme's draft as a new draft version (never published: that is a person's). With
 * `baseVersionId` (the `draftVersionId` the model read) a draft that changed since is a CONFLICT; the entry's own save
 * checks the merged theme as a whole. Returns the version it saved.
 */
export async function saveThemeChanges(ctx: ServiceContext, changes: ThemeChanges, options: { baseVersionId?: string, note?: string } = {}): Promise<string> {
  const state = await getThemeState(ctx)
  if (options.baseVersionId && options.baseVersionId.toLowerCase() !== state.draftVersionId) {
    throw conflict('The theme changed since you read it: call website_get_theme again and redo the change on the current draft')
  }
  const saved = await saveEntry(ctx, THEME, String(ROW_ID), {
    data: { tokens: mergeTheme(state.draft, changes) },
    baseVersionId: state.draftVersionId,
    ...(options.note ? { note: options.note } : {})
  })
  return saved.meta.latestVersionId!
}

// ─── the field check ─────────────────────────────────────────────────────────────────────────────

/** A token's name for a person, by its path (`website.theme.changes.paths.*` in the admin). */
const PATHS: Record<string, string> = {
  'colors.primary': 'Primary colour',
  'colors.primaryContrast': 'Text on primary',
  'colors.secondary': 'Secondary colour',
  'colors.accent': 'Accent colour',
  'colors.background': 'Background colour',
  'colors.surface': 'Surface colour',
  'colors.text': 'Text colour',
  'colors.muted': 'Muted text colour',
  'colors.border': 'Border colour',
  'darkColors': 'Dark colours',
  'defaultMode': 'Starting mode',
  'fonts.heading': 'Heading font',
  'fonts.body': 'Body font',
  'fonts.mono': 'Monospace font',
  'typeScale.base': 'Base font size',
  'typeScale.ratio': 'Type scale ratio',
  'spacingUnit': 'Spacing unit',
  'radius': 'Corner radius',
  'containerWidth': 'Container width',
  'webFonts': 'Web fonts'
}

/** A token's path as a person reads it: a dark colour is its light one's name in dark mode. */
function labelOf(path: string): ValueChange['label'] {
  const dark = path.startsWith('darkColors.')
  const own = dark ? `colors.${path.slice('darkColors.'.length)}` : path
  const words = PATHS[own]
  if (!words) return { message: path }
  return dark ? { message: `${words} (dark)`, key: `website.theme.changes.dark.${own.slice('colors.'.length)}` } : { message: words, key: `website.theme.changes.paths.${own}` }
}

/** A token's value in a few words: a colour or number as it is, the web fonts by family. */
function wordsOf(path: string, value: unknown): string {
  if (value === undefined || value === null) return '–'
  if (path === 'webFonts' && Array.isArray(value)) return value.map(font => (isRecord(font) ? String(font.family) : '')).join(', ') || '–'
  if (path === 'darkColors' && isRecord(value)) return String(value.primary ?? '')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const at = (value: unknown, path: string): unknown => path.split('.').reduce<unknown>((part, key) => (isRecord(part) ? part[key] : undefined), value)

/**
 * What changed between two versions of the theme, for SHADE's version history, reviews and AI changes: each changed
 * token with its old and new value ("Primary colour #1a2b3c → #22334d"); the dark colours added or removed as a whole.
 */
export function themeChanges(before: unknown, after: unknown): ValueChanges {
  const old = readTokens(before)
  const now = readTokens(after)
  const paths = changedPaths(old, now)
  const changes = paths.map((path): ValueChange => {
    const kind = path === 'darkColors' ? (old.darkColors ? 'removed' : 'added') : 'changed'
    const excerpt = kind === 'changed' ? `${wordsOf(path, at(old, path))} → ${wordsOf(path, at(now, path))}` : undefined
    return { kind, label: labelOf(path), ...(excerpt ? { excerpt: excerpt.slice(0, 200) } : {}) }
  })
  return { changes, more: 0 }
}

/**
 * The check of the theme's json field `tokens` (`website:theme`), at every save, restore and publish: the tokens as
 * `ThemeTokens` parses them, since they end up in CSS and its hex and font patterns are the injection guard. Refused,
 * never repaired, except that a section or key added to the theme later takes its default. A missing value is the
 * default theme (the editor always sends the whole theme).
 */
export const themeCheck: FieldCheck = {
  empty: () => structuredClone(DEFAULT_THEME),
  changes: themeChanges,
  check: (value) => {
    if (!isRecord(value)) return { value, issues: [{ path: '', message: 'Not a theme: its tokens are an object' }] }
    try {
      return { value: parseInput(ThemeTokens, withDefaults(value)), issues: [] }
    } catch (error) {
      if (isShadeError(error) && error.code === 'VALIDATION') return { value, issues: error.issues ?? [] }
      throw error
    }
  }
}

// ─── the save and publish checks ────────────────────────────────────────────────────────────────

/** Every web font a WOFF2 file of the media library. */
async function webFontIssues(db: DbOrTx, tokens: ThemeTokens): Promise<Issue[]> {
  if (!tokens.webFonts.length) return []
  const mimes = await findMediaTypes(db, [...new Set(tokens.webFonts.map(font => font.mediaId))])
  return tokens.webFonts.flatMap((font, index) => (mimes.get(font.mediaId) === 'font/woff2'
    ? []
    : [{ path: `tokens.webFonts.${index}.mediaId`, message: 'Choose a WOFF2 font file from the media library' }]))
}

/** The consent banner's colours fall back to the theme's: a theme that makes the site's banner unreadable is refused. */
async function consentIssues(db: DbOrTx, tokens: ThemeTokens): Promise<Issue[]> {
  const sheet = await readStyleSheet(db)
  return consentContrastIssues({ variables: [themeVariables(tokens), ...sheet.variables.filter(collection => collection.id !== THEME_COLLECTION)] })
    .map(issue => ({ path: 'tokens.colors', message: issue.message }))
}

/** The tokens of an entry being written or published, once its field check passed them; null otherwise (it said why). */
const tokensOf = (data: Record<string, unknown>): ThemeTokens | null => {
  const parsed = ThemeTokens.safeParse(data.tokens)
  return parsed.success ? parsed.data : null
}

/**
 * Saving a draft of the theme: its web fonts are WOFF2 files of the media library, and the consent banner stays
 * readable against the site's styles as they are, an early answer the publish gives again.
 */
export const themeSaveCheck: SaveCheck = async (tx, entry) => {
  const tokens = tokensOf(entry.data)
  if (!tokens) return []
  return [...await webFontIssues(tx, tokens), ...await consentIssues(tx, tokens)]
}

/**
 * Publishing the theme (a person's publish, a schedule's or a release's): the save's checks again, since the styles or
 * the media may have changed since the version was saved. The styles' row is locked (shared) first, the order a
 * styles save takes it in (W7): a styles save at the same moment either comes before and is seen, or waits for this
 * publish and checks against the theme it put live.
 */
export const themePublishCheck: PublishCheck = async (tx, entry) => {
  await tx.select({ id: websiteStyles.id }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID)).for('share')
  const tokens = tokensOf(entry.data)
  if (!tokens) return []
  return [...await webFontIssues(tx, tokens), ...await consentIssues(tx, tokens)]
}

/**
 * Where the theme uses a media item (its web fonts), for the item's usage (the manifest's `mediaUsers`): in its latest
 * draft, its published version, or a version waiting to be published (a schedule's, a release's), so a font one of
 * them needs is kept.
 */
export async function themeMediaUses(db: DbOrTx, mediaId: string): Promise<ModuleMediaUse[]> {
  const [row] = await db.select({ tokens: websiteTheme.tokens, publishedVersionId: websiteTheme.publishedVersionId }).from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  if (!row) return []
  const versionIds = [...new Set([row.publishedVersionId, ...await versionsAwaitingPublish(db, THEME, String(ROW_ID))].filter((id): id is string => !!id))]
  const versions = versionIds.length ? await db.select({ tokens: websiteThemeVersions.tokens }).from(websiteThemeVersions).where(inArray(websiteThemeVersions.id, versionIds)) : []
  const families = new Set([row.tokens, ...versions.map(version => version.tokens)].flatMap(tokens => (tokens?.webFonts ?? []).filter(font => font.mediaId === mediaId).map(font => font.family)))
  return families.size ? [{ title: 'Theme', locations: [...families].map(family => `webFonts.${family}`) }] : []
}
