import type { FieldDescriptor, InferSettings } from '@shadestack/plugin-sdk/shared'

/**
 * The plugin's settings (the Plugins page's form), in one constant: the manifest shows them, and the server reads them
 * typed (`WebsiteSettingValues`) through SHADE's `getPluginSettings`.
 */
export const SETTINGS_FIELDS = [
  { kind: 'url', name: 'previewUrl', label: 'website.settings.previewUrl', help: 'website.settings.previewUrlHelp' },
  { kind: 'text', name: 'buildHookUrl', label: 'website.settings.buildHookUrl', help: 'website.settings.buildHookUrlHelp', maxLength: 2000 }
] as const satisfies readonly FieldDescriptor[]

/** The settings' values as SHADE gives them: every field, a stored value that fits or else its default. */
export type WebsiteSettingValues = InferSettings<typeof SETTINGS_FIELDS>
