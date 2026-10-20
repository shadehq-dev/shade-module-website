import { eq, sql } from 'drizzle-orm'
import {
  assertCan,
  ClientCss,
  DEFAULT_THEME,
  getMedia,
  isShadeError,
  parseInput,
  recordAudit,
  requestRebuild,
  SYSTEM_ACTOR_ID,
  ThemeTokens,
  validation,
  type DbOrTx,
  type PluginMediaUse,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { themeVariables, type VariableCollection } from '@shadestack/styles'
import { websiteTheme } from './website.sql'

/*
 * The theme (decisions 0018, 0059): the site's design tokens and the client's own CSS on top, kept by the plugin. The
 * read API's site data gives them to the site (server/read.ts), and its tokens are the default variables of the
 * editor's styles (`themeVariables`, decision 0062).
 */

const ROW_ID = 1

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)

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

/**
 * Current theme tokens.
 * - Permission: `website.theme.read`.
 * - No row yet → `DEFAULT_THEME`. Stored JSON is parsed with `ThemeTokens`, falling back to defaults per section.
 */
export async function getTheme(ctx: ServiceContext): Promise<ThemeTokens> {
  assertCan(ctx.actor, 'website.theme.read')
  return readThemeTokens(ctx.db)
}

/**
 * Replaces the theme tokens (the editor always sends the full object).
 * - Permission: `website.theme.update`. Validated with `ThemeTokens`: values end up in CSS, so the schema's hex and
 *   font patterns are the injection guard. Every web font must be a WOFF2 file of the media library.
 * - Upserts row id 1. Audits `website.theme.update` with the changed token paths.
 * - After commit asks for a rebuild: the theme is baked into the static site. No change → no write.
 */
export async function updateTheme(ctx: ServiceContext, input: ThemeTokens): Promise<ThemeTokens> {
  assertCan(ctx.actor, 'website.theme.update')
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
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(websiteTheme).where(eq(websiteTheme.id, ROW_ID)).for('update')
    changed = changedPaths(row ? readTheme(row.tokens) : DEFAULT_THEME, tokens)
    if (!changed.length) return
    await tx.insert(websiteTheme)
      .values({ id: ROW_ID, tokens, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: websiteTheme.id, set: { tokens, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, { action: 'website.theme.update', targetType: 'theme', summary: 'Updated the theme', meta: { changed } })
  })
  if (changed.length) requestRebuild(ctx, 'update theme')
  return tokens
}

/** The client's own CSS (decision 0018). Permission `website.theme.read`. Empty when there is none. */
export async function getClientCss(ctx: ServiceContext): Promise<ClientCss> {
  assertCan(ctx.actor, 'website.theme.read')
  return { css: await readClientCss(ctx.db) }
}

/** The client's CSS for the site data; no permission check. */
export async function readClientCss(db: DbOrTx): Promise<string> {
  const [row] = await db.select({ css: websiteTheme.customCss }).from(websiteTheme).where(eq(websiteTheme.id, ROW_ID))
  return row?.css ?? ''
}

/**
 * Saves the client's own CSS (decision 0018). Permission `website.theme.update` (admins). VALIDATION over 100,000
 * characters or with `</style`. Audited as `website.theme.update`; the site rebuilds. No change → no write.
 */
export async function updateClientCss(ctx: ServiceContext, input: ClientCss): Promise<ClientCss> {
  assertCan(ctx.actor, 'website.theme.update')
  const { css } = parseInput(ClientCss, input)
  let changed = false
  await ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(websiteTheme).where(eq(websiteTheme.id, ROW_ID)).for('update')
    if ((row?.customCss ?? '') === css) return
    changed = true
    await tx.insert(websiteTheme)
      .values({ id: ROW_ID, tokens: row ? row.tokens : DEFAULT_THEME, customCss: css, updatedBy: userIdOf(ctx) })
      .onConflictDoUpdate({ target: websiteTheme.id, set: { customCss: css, updatedBy: userIdOf(ctx), updatedAt: new Date() } })
    await recordAudit(tx, ctx, { action: 'website.theme.update', targetType: 'theme', summary: 'Changed the custom CSS', meta: { characters: css.length } })
  })
  if (changed) requestRebuild(ctx, 'update custom CSS')
  return { css }
}

/**
 * The theme's tokens as the default variables of the editor's styles (decisions 0059, 0062): one collection,
 * `theme`, whose variables (`color-primary`, `text-lg`, `space-4`…) the site's own styles may refer to. Their names
 * are the theme's CSS custom properties, so the old blocks and the new styles share one design.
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
