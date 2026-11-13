// Test-only helper: the theme is saved against the revision it was read at (`updateTheme`, W7), so a test that only
// wants its tokens stored reads the current revision first.
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { getTheme, updateTheme } from '../../server/theme.ts'
import type { ThemeTokens } from '../../shared/theme.ts'

/** Saves `tokens` over whatever the theme is now (the revision read just before). */
export async function updateLatestTheme(ctx: ServiceContext, tokens: ThemeTokens) {
  return updateTheme(ctx, { ...tokens, revision: (await getTheme(ctx)).revision })
}
