import { eq, sql } from 'drizzle-orm'
import {
  assertCan,
  conflict,
  getMedia,
  isShadeError,
  parseInput,
  recordAudit,
  requestRebuild,
  teamMemberIdOf,
  validation,
  type DbOrTx,
  type PluginMediaUse,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { consentContrastIssues, themeVariables, type VariableCollection } from '@shadestack/styles'
import { readStyleSheet, THEME_COLLECTION } from './styles.ts'
import { websiteStyles, websiteTheme } from './website.sql.ts'
import { DEFAULT_THEME, ThemeTokens, type SavedTheme } from '../shared/theme.ts'

/*
 * The theme (decisions 0013, 0015): the site's design tokens, kept by the plugin. The read API's site data gives them
 * to the site (server/read.ts), and its tokens are the default variables of the
 * editor's styles (`themeVariables`, decision 0015).
 */

const ROW_ID = 1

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

/** Stored theme JSON with per-section fallback to defaults (older rows may lack newer keys). */
function readTheme(stored: unknown): ThemeTokens {
  const value = (stored ?? {}) as Record<string, unknown>
  const merged: Record<string, unknown> = {}
  for (const [section, defaults] of Object.entries(DEFAULT_THEME)) {
    const current = value[section]
    merged[section] = defaults && typeof defaults === 'object' && !Array.isArray(defaults)
      ? { ...defaults, ...(current && typeof current === 'object' ? current : {}) }
      : current ?? defaults
  }
  const parsed = ThemeTokens.safeParse(merged)
  return parsed.success ? parsed.data : DEFAULT_THEME
}

/** The theme without a permission check, for the plugin's read models (the site data) and its other services. */
export async function readThemeTokens(db: DbOrTx): Promise<ThemeTokens> {
  const [row] = await db.select().from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  return row ? readTheme(row.tokens) : DEFAULT_THEME
}

/** The theme's revision: when its row was last saved (ISO 8601), or null while nothing was saved yet. */
const revisionOf = (row: { updatedAt: Date } | undefined): string | null => row?.updatedAt.toISOString() ?? null

/**
 * Current theme tokens, with their revision (what the next save is based on).
 * - Permission: `website.theme.read`.
 * - No row yet → `DEFAULT_THEME`, revision null. Stored JSON is parsed with `ThemeTokens`, falling back to defaults per
 *   section.
 */
export async function getTheme(ctx: ServiceContext): Promise<SavedTheme> {
  assertCan(ctx.actor, 'website.theme.read')
  const [row] = await ctx.db.select().from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  return { ...(row ? readTheme(row.tokens) : DEFAULT_THEME), revision: revisionOf(row) }
}

/**
 * Replaces the theme tokens (the editor always sends the full object).
 * - Permission: `website.theme.update`. Validated with `ThemeTokens`: values end up in CSS, so the schema's hex and
 *   font patterns are the injection guard. Every web font must be a WOFF2 file of the media library.
 * - The body carries the `revision` of the theme it was based on (as `getTheme` gave it; null when none was saved
 *   yet), else VALIDATION. When someone saved the theme since, CONFLICT and nothing changes, since this replaces every
 *   token (W7). The row is locked for the check, so two saves never both pass it.
 * - The consent banner's colours fall back to the theme's: checked against the site's styles as they are in the
 *   transaction, whose row it locks (shared) first, so a styles save at the same moment either comes before and is
 *   seen, or waits and sees this theme (W7).
 * - Upserts row id 1. Audits `website.theme.update` with the changed token paths.
 * - After commit asks for a rebuild: the theme is baked into the static site. No change → no write.
 */
export async function updateTheme(ctx: ServiceContext, input: unknown): Promise<SavedTheme> {
  assertCan(ctx.actor, 'website.theme.update')
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input as { revision?: unknown } : {}
  const { revision } = body
  if (revision === undefined || (revision !== null && typeof revision !== 'string')) {
    throw validation('Invalid input', [{ path: 'revision', message: 'The revision of the theme this change is based on is needed (a string, or null when none was saved yet)' }])
  }
  const tokens = parseInput(ThemeTokens, input)
  const issues: { path: string, message: string }[] = []
  for (const [index, font] of tokens.webFonts.entries()) {
    const mime = await getMedia(ctx, font.mediaId).then(media => media.mime, (error: unknown) => {
      if (isShadeError(error) && error.code === 'NOT_FOUND') return null
      throw error
    })
    if (mime !== 'font/woff2') issues.push({ path: `webFonts.${index}.mediaId`, message: 'Choose a WOFF2 font file from the media library' })
  }
  if (issues.length) throw validation('Invalid input', issues)
  let changed: string[] = []
  let saved: Date | null = null
  await ctx.db.transaction(async (tx) => {
    // The styles' row first, then the theme's: the order a styles save takes them in, so the two never deadlock.
    await tx.select({ id: websiteStyles.id }).from(websiteStyles).where(eq(websiteStyles.id, ROW_ID)).for('share')
    const [row] = await tx.select().from(websiteTheme).where(eq(websiteTheme.id, ROW_ID)).for('update')
    if (revisionOf(row) !== revision) throw conflict('The theme was changed by someone else since you read it: read it again and redo the change')
    // The consent banner's colours fall back to the theme's: a theme that makes the site's banner unreadable is refused.
    const sheet = await readStyleSheet(tx)
    const unreadable = consentContrastIssues({ variables: [themeVariables(tokens), ...sheet.variables.filter(collection => collection.id !== THEME_COLLECTION)] })
    if (unreadable.length) throw validation('Invalid input', unreadable.map(issue => ({ path: 'colors', message: issue.message })))
    changed = changedPaths(row ? readTheme(row.tokens) : DEFAULT_THEME, tokens)
    if (!changed.length) return
    saved = new Date()
    await tx.insert(websiteTheme)
      .values({ id: ROW_ID, tokens, updatedBy: teamMemberIdOf(ctx), updatedAt: saved })
      .onConflictDoUpdate({ target: websiteTheme.id, set: { tokens, updatedBy: teamMemberIdOf(ctx), updatedAt: saved } })
    await recordAudit(tx, ctx, { action: 'website.theme.update', targetType: 'theme', summary: 'Updated the theme', meta: { changed } })
  })
  if (changed.length) requestRebuild(ctx, 'update theme')
  return { ...tokens, revision: saved ? revisionOf({ updatedAt: saved }) : revision }
}

/**
 * The theme's tokens as the default variables of the editor's styles (decisions 0013, 0015): one collection,
 * `theme`, whose variables (`color-primary`, `text-lg`, `space-4`…) the site's own styles may refer to. Their names
 * are the theme's CSS custom properties, so the theme and the styles share one design.
 */
export async function themeDefaultVariables(db: DbOrTx): Promise<VariableCollection> {
  return themeVariables(await readThemeTokens(db))
}

/** Where the theme uses a media item (its web fonts), for the item's usage (the manifest's `mediaUsers`). */
export async function themeMediaUses(db: DbOrTx, mediaId: string): Promise<PluginMediaUse[]> {
  const [row] = await db.select({ tokens: websiteTheme.tokens }).from(websiteTheme).where(sql`${websiteTheme.id} = ${ROW_ID}`)
  const fonts = ((row?.tokens as { webFonts?: { mediaId?: string, family?: string }[] } | undefined)?.webFonts ?? []).filter(font => font.mediaId === mediaId)
  return fonts.length ? [{ title: 'Theme', locations: fonts.map(font => `webFonts.${font.family ?? ''}`) }] : []
}
