import type { FieldDescriptor, InferSettings } from '@shadestack/module-sdk/shared'

/**
 * The module's settings (the Modules page's form), in one constant: the manifest shows them, and the server reads them
 * typed (`WebsiteSettingValues`) through SHADE's `getModuleSettings`.
 */
export const SETTINGS_FIELDS = [
  { kind: 'url', name: 'previewUrl', label: 'website.settings.previewUrl', help: 'website.settings.previewUrlHelp' },
  { kind: 'text', name: 'buildHookUrl', label: 'website.settings.buildHookUrl', help: 'website.settings.buildHookUrlHelp', maxLength: 2000 }
] as const satisfies readonly FieldDescriptor[]

/** The settings' values as SHADE gives them: every field, a stored value that fits or else its default. */
export type WebsiteSettingValues = InferSettings<typeof SETTINGS_FIELDS>
