<script setup lang="ts">
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import type { PreviewLink } from '@shadestack/plugin-sdk/shared'
import type { NodeTree } from '@shadestack/tree'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, type BridgePayload, type EditorToCanvasMessage } from '@shadestack/tree/canvas'
import { compileStyles, emptyStyleSheet, fontFacesCss, themeToCss, themeVariables, type StyleSheet } from '@shadestack/styles'
import SegmentedButtons from './SegmentedButtons.vue'
import StyleNumber from './StyleNumber.vue'
import { THEME_COLLECTION } from './site-styles'
import { CONTRAST_PAIRS, contrastOf, startingDarkColors } from './theme-colors'
import { THEME } from '../shared/collections'
import { GoogleFontInput } from '../shared/google-fonts'
import { DEFAULT_THEME, ThemeTokens } from '../shared/theme'

/**
 * The theme as a full-page editor (decisions website:0001, 0015), the editor of the `website-theme` entry: the tokens on the
 * left, the site's home page on the right on the site's edit route (the canvas, decision website:0002), following every change
 * before it is saved: the site's styles compiled with the unsaved tokens as their theme variables, sent as the
 * canvas's `styles` message. Saving keeps a draft (against the version it was read at: CONFLICT when someone saved
 * since); Publish saves what is unsaved and puts the draft on the site, which rebuilds. History lists its versions,
 * and what other plugins add beside Publish (Schedule, Add to release: the editorial plugin) is SHADE's entry-action
 * slot. Admins change and publish it by default (the collection's update and publish actions); others read it.
 */
const { t } = useI18n()

useSeoMeta({ title: () => t('website.theme.title') })

const can = useCan()
const readonly = computed(() => !can(`collections.${THEME}.update`))
const mayPublish = computed(() => can(`collections.${THEME}.publish`))

const toast = useToast()
const confirm = useConfirm()
type FormErrors = ReturnType<typeof apiFormErrors>
// Typed by what useApiAction uses: inferred from the template, it would depend on onSubmit, which depends on it.
const form = useTemplateRef<{ setErrors: (errors: FormErrors) => void }>('form')
/** The tokens' own fields, which the form shows an issue under. */
const FIELD = /^(colors|darkColors|fonts|typeScale|webFonts)\.|^(defaultMode|spacingUnit|radius|containerWidth)$/
/**
 * The form as the API's issues reach it: under the entry's field (`data.tokens.colors.primary`, or `tokens.colors` from
 * a publish), so the token's own path; one no field shows (the consent banner's contrast) is said in a toast.
 */
const formErrors = computed(() => form.value && {
  setErrors: (errors: FormErrors) => {
    const own = errors.map(error => ({ ...error, name: error.name.replace(/^(data\.)?tokens\.?/, '') }))
    form.value?.setErrors(own.filter(error => FIELD.test(error.name)))
    for (const error of own.filter(error => !FIELD.test(error.name))) toast.add({ title: t('website.theme.saveFailed'), description: error.message, color: 'error' })
  }
})

/** The theme's entry as SHADE's collections API gives it. */
interface ThemeEntry {
  id: string
  data: { tokens: ThemeTokens | null }
  meta: { latestVersionId: string | null, publishedVersionId: string | null, status?: 'draft' | 'published', hasUnpublishedChanges?: boolean }
}
const API = `/api/collections/${THEME}`
// The singleton's draft (its defaults before its first save), and the version a save is based on.
const { data: entry, refresh } = await useFetch<ThemeEntry>(`${API}/singleton`)
const saved = computed<ThemeTokens>(() => entry.value?.data.tokens ?? structuredClone(DEFAULT_THEME))
/** A plain copy of the tokens (the compiled package has no Vue `toRaw`). */
const copy = <T extends ThemeTokens>(value: T): T => JSON.parse(JSON.stringify(value)) as T
// The draft, and the question before leaving with changes that are not saved.
const { state, dirty, markSaved, reset: readAgain } = useSettingsForm(saved)
/** Someone else saved the theme since it was read: nothing more is sent until it is read again. */
const conflict = ref(false)

const colorFields = computed<{ key: keyof ThemeTokens['colors'], label: string }[]>(() => (
  ['primary', 'primaryContrast', 'secondary', 'accent', 'background', 'surface', 'text', 'muted', 'border'] as const
).map(key => ({ key, label: t(`website.theme.colors.${key}`) })))

/** Whether the site has dark colours: switching it on starts them, off removes them. */
const darkMode = computed({
  get: () => state.value.darkColors !== null,
  set: (on: boolean) => {
    state.value.darkColors = on ? startingDarkColors(state.value.colors) : null
  }
})

/** Where a page starts with dark colours: the visitor's setting, or always light or dark until they switch. */
const startItems = computed(() => (['system', 'light', 'dark'] as const).map(value => ({ label: t(`website.theme.dark.start.${value}`), value })))

/** The pairs of colours checked for contrast, in the light colours or the dark ones. */
const contrasts = (colors: ThemeTokens['colors']) => CONTRAST_PAIRS.map(pair => ({ key: pair.key, label: t(`website.theme.contrast.${pair.key}`), result: contrastOf(colors[pair.foreground], colors[pair.background]) }))
const contrastColor = (level: string | undefined) => (level === 'AAA' || level === 'AA' ? 'success' : 'warning')

/**
 * Saves the form as the theme's draft, based on the version it was read at; false when someone else saved since (the
 * theme is replaced whole, so theirs would be lost) and nothing was saved.
 */
async function saveDraft(): Promise<boolean> {
  // A copy of the draft: what is typed while the save runs is not what was sent.
  const sent = copy(state.value)
  try {
    const result = await $fetch<ThemeEntry>(`${API}/1`, { method: 'PUT', body: { data: { tokens: sent }, baseVersionId: entry.value?.meta.latestVersionId ?? null } })
    markSaved(sent)
    entry.value = result
    return true
  } catch (error) {
    if (apiErrorOf(error)?.code === 'CONFLICT') {
      conflict.value = true
      return false
    }
    throw error
  }
}

const { busy: saving, run: onSubmit } = useApiAction(async () => {
  if (conflict.value) return
  if (await saveDraft()) toast.add({ title: t('website.theme.saved'), color: 'success' })
}, { failed: 'website.theme.saveFailed', form: formErrors })

// ─── publishing and history ──────────────────────────────────────────────────────────────────────

const live = computed(() => entry.value?.meta.status === 'published')
/** Live and up to date: nothing to publish. */
const upToDate = computed(() => live.value && !dirty.value && !entry.value?.meta.hasUnpublishedChanges)
const publishLabel = computed(() => (upToDate.value ? t('website.publish.upToDate') : live.value ? t('website.publish.publishChanges') : t('website.publish.publish')))

/** Saves what is unsaved (the defaults too, before the first save), then puts the draft on the site. */
const { busy: publishing, run: publish } = useApiAction(async () => {
  if (conflict.value) return
  if ((dirty.value || !entry.value?.meta.latestVersionId) && !await saveDraft()) return
  entry.value = await $fetch<ThemeEntry>(`${API}/1/publish`, { method: 'POST', body: {} })
  toast.add({ title: t('website.theme.published'), description: t('website.siteWillRebuild'), color: 'success' })
}, { failed: 'website.theme.publishFailed', form: formErrors })

const historyOpen = ref(false)
/** Restoring a version replaces the draft: what is typed here and not saved goes, after a question. */
async function confirmBeforeRestore(): Promise<boolean> {
  if (!dirty.value) return true
  return confirm({ title: t('website.theme.restore.title'), description: t('website.theme.restore.description'), confirmLabel: t('website.theme.restore.confirm'), danger: true })
}
async function restored() {
  await refresh()
  readAgain()
}

/** Restores the default tokens in the form; nothing is saved until "Save". */
async function reset() {
  const ok = await confirm({
    title: t('website.theme.reset.title'),
    description: t('website.theme.reset.description'),
    confirmLabel: t('website.theme.reset.confirm'),
    danger: true
  })
  if (ok) state.value = copy(DEFAULT_THEME)
}

/** Reads the theme again after someone else saved it: the changes made here go. */
async function reload() {
  await refresh()
  readAgain()
  conflict.value = false
}

// ─── web fonts ───────────────────────────────────────────────────────────────────────────────────

/** The fonts' files, by media id: their names and addresses (for the list and the preview). */
const fontFiles = ref<Record<string, { filename: string, url: string }>>({})
watch(() => state.value.webFonts.map(font => font.mediaId), async (ids) => {
  for (const id of ids.filter(id => !fontFiles.value[id])) {
    const media = await $fetch<{ filename: string, url: string }>(`/api/media/${id}`).catch(() => null)
    if (media) fontFiles.value = { ...fontFiles.value, [id]: media }
  }
}, { immediate: true })
/** The font file being added: chosen in the media library's fonts. */
const newFont = ref<{ mediaId: string } | null>(null)
const fontField = computed(() => ({ kind: 'file' as const, name: 'font', label: t('website.theme.webFonts.add'), accept: ['font/woff2'] }))
watch(newFont, async (value) => {
  if (!value) return
  const media = await $fetch<{ filename: string, url: string }>(`/api/media/${value.mediaId}`).catch(() => null)
  if (media) fontFiles.value = { ...fontFiles.value, [value.mediaId]: media }
  // A family name from the file name to start with: "Inter-Variable.woff2" → "Inter Variable".
  const family = (media?.filename ?? '').replace(/\.woff2$/i, '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Web font'
  state.value.webFonts.push({ family, mediaId: value.mediaId, weight: 'variable', style: 'normal' })
  newFont.value = null
})
/**
 * A Google Fonts family to import: SHADE downloads its files once into the media library and they join the draft's web
 * fonts (saved with "Save"). The site serves them itself; visitors never contact Google.
 */
const googleFont = ref({ family: '', italic: false })
const googleFontValid = computed(() => GoogleFontInput.safeParse(googleFont.value).success)
const { busy: importing, run: importGoogleFont } = useApiAction(async () => {
  if (!googleFontValid.value) return
  const { fonts } = await $fetch<{ fonts: ThemeTokens['webFonts'] }>('/api/plugins/website/theme/google-fonts', { method: 'POST', body: googleFont.value })
  state.value.webFonts.push(...fonts)
  const family = fonts[0]?.family ?? googleFont.value.family
  toast.add({ title: t('website.theme.webFonts.google.imported', { family }), description: t('website.theme.webFonts.google.use', { family }), color: 'success' })
  googleFont.value = { family: '', italic: false }
}, { failed: 'website.theme.webFonts.google.failed' })
const weightItems = computed(() => (['variable', 'normal', 'bold'] as const).map(value => ({ label: t(`website.theme.webFonts.weights.${value}`), value })))
const styleItems = computed(() => (['normal', 'italic'] as const).map(value => ({ label: t(`website.theme.webFonts.styles.${value}`), value })))

// ─── live preview ────────────────────────────────────────────────────────────────────────────────

/** Which colours the preview shows when the theme has dark ones. */
const previewMode = ref<'light' | 'dark'>('light')
const previewModeItems = computed(() => [{ label: t('website.theme.preview.light'), value: 'light' }, { label: t('website.theme.preview.dark'), value: 'dark' }])
watch(() => state.value.darkColors, (dark) => {
  if (!dark) previewMode.value = 'light'
})

const frame = useTemplateRef<HTMLIFrameElement>('frame')
const link = ref<(PreviewLink & { pageId: string }) | null>(null)
const previewError = ref<string | null>(null)
const siteOrigin = computed(() => (link.value ? new URL(link.value.url).origin : ''))
/** The previewed page's draft tree, which the canvas renders; and the site's styles, which the theme is part of. */
const tree = ref<NodeTree | null>(null)
const sheet = ref<StyleSheet>(emptyStyleSheet())

onMounted(async () => {
  try {
    link.value = await $fetch<PreviewLink & { pageId: string }>('/api/plugins/website/theme/preview', { method: 'POST' })
    const [page, styles] = await Promise.all([
      $fetch<{ data: { content?: NodeTree } }>(`/api/collections/website-pages/${link.value.pageId}`),
      // Without the styles' permission, the theme alone.
      $fetch<StyleSheet>('/api/plugins/website/styles').catch(() => emptyStyleSheet())
    ])
    tree.value = page.data.content ?? null
    sheet.value = styles
    sendAll()
  } catch (error) {
    previewError.value = apiErrorMessage(error)
  }
})

/** Posts to the canvas with its own origin as the target (never '*'), as plain data. */
function send(message: BridgePayload<EditorToCanvasMessage>) {
  if (!siteOrigin.value) return
  frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({ ...message, source: 'shade', v: CANVAS_PROTOCOL_VERSION })), siteOrigin.value)
}

/**
 * Sends the tokens as they are in the form, as CSS in place of what the last publish compiled: the web fonts, the
 * theme's custom properties, and the site's styles with the tokens as their theme variables. Invalid tokens
 * (half-typed colours) wait until they are valid.
 */
function sendTheme() {
  const parsed = ThemeTokens.safeParse(copy(state.value))
  if (!parsed.success) return
  const fontFaces = parsed.data.webFonts.flatMap(font => (fontFiles.value[font.mediaId] ? [{ family: font.family, url: fontFiles.value[font.mediaId]!.url, weight: font.weight, style: font.style }] : []))
  const styles = { ...sheet.value, variables: [themeVariables(parsed.data), ...sheet.value.variables.filter(collection => collection.id !== THEME_COLLECTION)] }
  // Background images in the styles are left out: the theme doesn't change them.
  const compiled = compileStyles(styles, { resolveMedia: () => null })
  const css = fontFacesCss(fontFaces) + themeToCss(parsed.data) + (compiled.ok ? compiled.css : '')
  if (!css.includes('<')) send({ type: 'styles', css })
}

/** The page and the theme, once the canvas listens and the page is loaded. */
function sendAll() {
  if (!tree.value) return
  send({ type: 'tree', tree: tree.value, revision: 0 })
  sendTheme()
  sendMode()
}
/** The preview's colour mode: the dark colours only when the theme has them and Dark is picked. */
function sendMode() {
  send({ type: 'mode', mode: state.value.darkColors && previewMode.value === 'dark' ? 'dark' : 'light' })
}
watch(previewMode, sendMode)

/** Runs `run` once things settle: `wait` ms after the last change. */
function debounced(run: () => void, wait: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(run, wait)
  }
}
watch(() => JSON.stringify(state.value), debounced(sendTheme, 150))

// The canvas says it is ready after each (re)load, and asks again when it lost the page: send the page and the tokens.
useEventListener(window, 'message', (event: MessageEvent) => {
  if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== frame.value?.contentWindow) return
  const message = CanvasToEditorMessage.safeParse(event.data)
  if (!message.success) return
  if (message.data.type === 'ready' || message.data.type === 'resync') sendAll()
  else if (message.data.type === 'error') previewError.value = t(message.data.reason === 'expired' ? 'website.theme.preview.expired' : 'website.theme.preview.failed')
})
</script>

<template>
  <UDashboardPanel id="website-theme" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar :title="t('website.theme.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UBadge v-if="dirty" :label="t('website.theme.unsaved')" color="warning" variant="subtle" data-testid="website-theme-unsaved" />
          <UButton
            v-if="!readonly"
            color="neutral"
            variant="ghost"
            :label="t('website.theme.reset.button')"
            @click="reset"
          />
          <UButton
            v-if="entry?.meta.latestVersionId"
            color="neutral"
            variant="ghost"
            icon="i-lucide-history"
            :label="t('website.theme.history')"
            data-testid="website-theme-history"
            @click="historyOpen = true"
          />
          <!-- What other plugins add next to Publish (SHADE's entry actions): Schedule and Add to release come from the
               editorial plugin. -->
          <PluginEntrySlots
            v-if="entry"
            kind="entry-action"
            :collection="THEME"
            :drafts="true"
            :entry="entry"
            :can-publish="mayPublish"
            :dirty="dirty"
            @changed="refresh"
          />
          <UButton
            v-if="!readonly"
            form="website-theme-form"
            type="submit"
            :label="t('website.common.save')"
            :variant="dirty && !mayPublish ? 'solid' : 'outline'"
            :disabled="!dirty || conflict"
            :loading="saving"
            data-testid="website-theme-save"
          />
          <UButton
            v-if="mayPublish"
            :label="publishLabel"
            :icon="upToDate ? 'i-lucide-check' : 'i-lucide-globe'"
            :disabled="upToDate || conflict"
            :loading="publishing"
            data-testid="website-theme-publish"
            @click="publish()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full min-h-0">
        <UForm
          id="website-theme-form"
          ref="form"
          :validate-on="['input', 'change']"
          :schema="ThemeTokens"
          :state="state"
          :disabled="readonly"
          class="flex w-full shrink-0 flex-col gap-6 overflow-y-auto p-4 sm:p-6 lg:w-[30rem] lg:border-e lg:border-default"
          @submit="onSubmit"
        >
          <UAlert
            v-if="conflict"
            class="shrink-0"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="t('website.theme.conflict.title')"
            :description="t('website.theme.conflict.description')"
            :actions="[{ label: t('website.theme.conflict.reload'), color: 'warning', variant: 'solid', onClick: reload }]"
            data-testid="website-theme-conflict"
          />
          <PageHeader :lead="t('website.theme.lead')" />
          <!-- The live preview is beside the form from lg; narrower, there is no room for it. -->
          <UAlert
            class="shrink-0 lg:hidden"
            color="neutral"
            variant="subtle"
            icon="i-lucide-monitor"
            :description="t('website.theme.narrow')"
          />
          <UPageCard :title="t('website.theme.colors.title')" variant="subtle">
            <div class="grid gap-4 sm:grid-cols-3">
              <UFormField
                v-for="color in colorFields"
                :key="color.key"
                :label="color.label"
                :name="`colors.${color.key}`"
              >
                <UInput v-model="state.colors[color.key]" class="w-full font-mono">
                  <template #leading>
                    <UPopover :disabled="readonly">
                      <button
                        type="button"
                        class="block size-5 rounded-sm shadow-inner ring ring-accented"
                        :style="{ background: state.colors[color.key] }"
                        :aria-label="t('website.theme.colors.pick', { name: color.label.toLowerCase() })"
                      />
                      <template #content>
                        <UColorPicker v-model="state.colors[color.key]" format="hex" class="p-2" />
                      </template>
                    </UPopover>
                  </template>
                </UInput>
              </UFormField>
            </div>
            <ul class="flex flex-wrap gap-1.5" data-testid="website-theme-contrast">
              <li v-for="check in contrasts(state.colors)" :key="check.key">
                <UBadge
                  :color="contrastColor(check.result?.level)"
                  variant="subtle"
                  :icon="check.result?.level === 'low' ? 'i-lucide-triangle-alert' : 'i-lucide-check'"
                  :label="check.result ? `${check.label} ${check.result.ratio}:1 · ${t(`website.theme.contrast.levels.${check.result.level}`)}` : check.label"
                />
              </li>
            </ul>
          </UPageCard>

          <UPageCard :title="t('website.theme.dark.title')" :description="t('website.theme.dark.description')" variant="subtle">
            <USwitch v-model="darkMode" :label="t('website.theme.dark.on')" :disabled="readonly" data-testid="website-theme-dark" />
            <UFormField v-if="state.darkColors" :label="t('website.theme.dark.start.label')" :description="t('website.theme.dark.start.description')" name="defaultMode">
              <SegmentedButtons
                v-model="state.defaultMode"
                :items="startItems"
                :label="t('website.theme.dark.start.label')"
                :disabled="readonly"
                class="max-w-md"
                data-testid="website-theme-default-mode"
              />
            </UFormField>
            <div v-if="state.darkColors" class="grid gap-4 sm:grid-cols-3">
              <UFormField
                v-for="color in colorFields"
                :key="color.key"
                :label="color.label"
                :name="`darkColors.${color.key}`"
              >
                <UInput v-model="state.darkColors[color.key]" class="w-full font-mono">
                  <template #leading>
                    <UPopover :disabled="readonly">
                      <button
                        type="button"
                        class="block size-5 rounded-sm shadow-inner ring ring-accented"
                        :style="{ background: state.darkColors[color.key] }"
                        :aria-label="t('website.theme.dark.pick', { name: color.label.toLowerCase() })"
                      />
                      <template #content>
                        <UColorPicker v-model="state.darkColors[color.key]" format="hex" class="p-2" />
                      </template>
                    </UPopover>
                  </template>
                </UInput>
              </UFormField>
            </div>
            <ul v-if="state.darkColors" class="flex flex-wrap gap-1.5" data-testid="website-theme-dark-contrast">
              <li v-for="check in contrasts(state.darkColors)" :key="check.key">
                <UBadge
                  :color="contrastColor(check.result?.level)"
                  variant="subtle"
                  :icon="check.result?.level === 'low' ? 'i-lucide-triangle-alert' : 'i-lucide-check'"
                  :label="check.result ? `${check.label} ${check.result.ratio}:1 · ${t(`website.theme.contrast.levels.${check.result.level}`)}` : check.label"
                />
              </li>
            </ul>
          </UPageCard>

          <UPageCard :title="t('website.theme.fonts.title')" :description="t('website.theme.fonts.description')" variant="subtle">
            <UFormField :label="t('website.theme.fonts.heading')" name="fonts.heading">
              <UInput v-model="state.fonts.heading" class="w-full" />
            </UFormField>
            <UFormField :label="t('website.theme.fonts.body')" name="fonts.body">
              <UInput v-model="state.fonts.body" class="w-full" />
            </UFormField>
            <UFormField :label="t('website.theme.fonts.mono')" name="fonts.mono">
              <UInput v-model="state.fonts.mono" class="w-full" />
            </UFormField>
          </UPageCard>

          <UPageCard
            :title="t('website.theme.webFonts.title')"
            :description="t('website.theme.webFonts.description')"
            variant="subtle"
            data-testid="web-fonts"
          >
            <!-- One row per font file: its family, weight and style, the file, remove. -->
            <div v-if="state.webFonts.length" class="grid grid-cols-[minmax(8rem,1fr)_8rem_6.5rem_auto] items-center gap-x-2 gap-y-1.5">
              <span class="text-xs font-medium text-muted">{{ t('website.theme.webFonts.family') }}</span>
              <span class="text-xs font-medium text-muted">{{ t('website.theme.webFonts.weight') }}</span>
              <span class="text-xs font-medium text-muted">{{ t('website.theme.webFonts.style') }}</span>
              <span />
              <template v-for="(font, index) in state.webFonts" :key="font.mediaId + index">
                <UFormField :name="`webFonts.${index}.family`" :help="fontFiles[font.mediaId]?.filename" :ui="{ help: 'mt-0.5 truncate text-xs' }">
                  <UInput v-model="font.family" size="sm" class="w-full" :aria-label="t('website.theme.webFonts.family')" />
                </UFormField>
                <USelect v-model="font.weight" :items="weightItems" value-key="value" size="sm" class="self-start" :aria-label="t('website.theme.webFonts.weight')" />
                <USelect v-model="font.style" :items="styleItems" value-key="value" size="sm" class="self-start" :aria-label="t('website.theme.webFonts.style')" />
                <UButton
                  icon="i-lucide-x"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  class="self-start"
                  :aria-label="t('website.theme.webFonts.remove', { family: font.family })"
                  :title="t('website.theme.webFonts.remove', { family: font.family })"
                  @click="state.webFonts.splice(index, 1)"
                />
              </template>
            </div>
            <FieldFile v-if="!readonly && state.webFonts.length < 12" v-model="newFont" :field="fontField" />
            <div v-if="!readonly && state.webFonts.length < 12" class="flex flex-wrap items-end gap-2" data-testid="google-fonts">
              <UFormField :label="t('website.theme.webFonts.google.family')" :help="t('website.theme.webFonts.google.help')" class="min-w-48 flex-1">
                <UInput
                  v-model="googleFont.family"
                  placeholder="Open Sans"
                  class="w-full"
                  @keydown.enter.prevent="importGoogleFont()"
                />
                <UCheckbox v-model="googleFont.italic" :label="t('website.theme.webFonts.google.italic')" class="mt-2" />
              </UFormField>
              <UButton
                type="button"
                icon="i-lucide-download"
                :label="t('website.theme.webFonts.google.import')"
                :disabled="!googleFontValid"
                :loading="importing"
                @click="importGoogleFont()"
              />
            </div>
          </UPageCard>

          <UPageCard :title="t('website.theme.sizing.title')" variant="subtle">
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('website.theme.sizing.baseFontSize')" name="typeScale.base">
                <StyleNumber v-model="state.typeScale.base" integer :min="12" :max="24" suffix="px" :label="t('website.theme.sizing.baseFontSize')" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.typeScaleRatio')" name="typeScale.ratio">
                <StyleNumber v-model="state.typeScale.ratio" :min="1.05" :max="1.618" :label="t('website.theme.sizing.typeScaleRatio')" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.spacingUnit')" name="spacingUnit">
                <StyleNumber v-model="state.spacingUnit" integer :min="2" :max="16" suffix="px" :label="t('website.theme.sizing.spacingUnit')" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.radius')" name="radius">
                <StyleNumber v-model="state.radius" integer :min="0" :max="48" suffix="px" :label="t('website.theme.sizing.radius')" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.containerWidth')" name="containerWidth">
                <StyleNumber v-model="state.containerWidth" integer :min="640" :max="1920" suffix="px" :label="t('website.theme.sizing.containerWidth')" />
              </UFormField>
            </div>
          </UPageCard>

        </UForm>
        <div class="hidden min-w-0 flex-1 lg:flex lg:flex-col" data-testid="theme-preview">
          <UEmpty
            v-if="previewError"
            icon="i-lucide-eye-off"
            :title="t('website.theme.preview.unavailable')"
            :description="previewError"
            class="h-full"
          />
          <div v-if="!previewError && state.darkColors" class="flex justify-center border-b border-default bg-muted px-4 pt-3">
            <div class="w-48">
              <SegmentedButtons v-model="previewMode" :items="previewModeItems" :label="t('website.theme.preview.mode')" />
            </div>
          </div>
          <div v-if="!previewError" class="flex flex-1 justify-center overflow-auto bg-muted p-4">
            <iframe
              v-if="link"
              ref="frame"
              :src="link.url"
              :title="t('website.theme.title')"
              class="h-full w-full rounded-md bg-white shadow-sm ring ring-default"
            />
          </div>
        </div>
      </div>
      <EditorVersionHistory
        v-if="entry?.meta.latestVersionId"
        v-model:open="historyOpen"
        :base-path="`${API}/1`"
        :published-version-id="entry.meta.publishedVersionId"
        :base-version-id="entry.meta.latestVersionId"
        :can-restore="!readonly"
        :before-restore="confirmBeforeRestore"
        @restored="restored"
      />
    </template>
  </UDashboardPanel>
</template>
