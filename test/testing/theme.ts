// Test-only helpers: the theme is the `website-theme` entry, saved against the version it was read at (CONFLICT
// otherwise), so a test that only wants its tokens stored reads the latest version first.
import { eq } from 'drizzle-orm'
import { publishEntry, saveEntry, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { THEME } from '../../shared/collections.ts'
import { websiteTheme } from '../../server/collections.generated.sql.ts'
import type { ThemeTokens } from '../../shared/theme.ts'

/** The theme's latest version: what a save is based on (null before its first save). */
export async function latestThemeVersion(ctx: ServiceContext): Promise<string | null> {
  const [row] = await ctx.db.select({ latest: websiteTheme.latestVersionId }).from(websiteTheme).where(eq(websiteTheme.id, 1))
  return row?.latest ?? null
}

/** Saves `tokens` as the theme's draft over whatever it is now. */
export async function saveThemeDraft(ctx: ServiceContext, tokens: ThemeTokens) {
  return saveEntry(ctx, THEME, '1', { data: { tokens }, baseVersionId: await latestThemeVersion(ctx) })
}

/** Saves `tokens` as the theme's draft and publishes it. */
export async function publishTheme(ctx: ServiceContext, tokens: ThemeTokens) {
  await saveThemeDraft(ctx, tokens)
  return publishEntry(ctx, THEME, '1', {})
}
