// Test-only helper: the site's styles are saved against the revision they were read at (`saveStyles`), so a test that
// only wants its sheet stored reads the current revision first.
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { getStyles, saveStyles } from '../../server/styles.ts'

/** Saves `sheet` over whatever the styles are now (the revision read just before). */
export async function saveLatestStyles(ctx: ServiceContext, sheet: object) {
  return saveStyles(ctx, { ...sheet, revision: (await getStyles(ctx)).revision })
}
