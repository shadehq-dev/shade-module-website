import { getPluginSettings, type ServiceContext } from '@shadestack/plugin-sdk/server'
import type { WebsiteSettingValues } from '../shared/settings.ts'

/** The plugin's settings that say where the site is built and previewed. */
export interface SiteAddresses {
  /** Where the site's preview server answers (decision website:0001): `<previewUrl>/preview?token=…`. Empty: no live preview. */
  previewUrl: string | null
  /** The site's build hook (Coolify's, or the site runner's `/rebuild`); empty: no automatic rebuilds of the site. */
  buildHookUrl: string | null
}

const clean = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().replace(/\/+$/, '') : null)

/** The plugin's site addresses (its settings), on a context SHADE made for the plugin. */
export async function siteAddresses(ctx: ServiceContext): Promise<SiteAddresses> {
  const settings = await getPluginSettings<WebsiteSettingValues>(ctx, 'website')
  return { previewUrl: clean(settings.previewUrl), buildHookUrl: settings.buildHookUrl?.trim() || null }
}
