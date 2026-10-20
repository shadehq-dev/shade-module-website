<script setup lang="ts">
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import { BRIDGE_PROTOCOL_VERSION, ClientCss, DEFAULT_THEME, PreviewToAdminMessage, ThemeTokens, type AdminToPreviewMessage, type BridgePayload, type PreviewLink } from '@shadestack/plugin-sdk/shared'

/**
 * The theme as a full-page editor (decisions 0008, 0018, 0059): the tokens on the left, the site's home page on the
 * right in its /preview (the plugin's Preview address), following every change before it is saved (the bridge's
 * `theme` and `css` messages). Saving stores the tokens and rebuilds the site. For those who may change the theme
 * (`website.theme.update`, admins); the server refuses others.
 */
const { t } = useI18n()

useSeoMeta({ title: () => t('website.theme.title') })

const can = useCan()
const readonly = computed(() => !can('website.theme.update'))

const toast = useToast()
const confirm = useConfirm()
const form = useTemplateRef('form')
const saving = ref(false)

const { data: saved, refresh } = await useFetch<ThemeTokens>('/api/plugins/website/theme', { default: () => structuredClone(DEFAULT_THEME) })
/** A plain copy of the tokens (the compiled package has no Vue `toRaw`). */
const copy = (value: ThemeTokens): ThemeTokens => JSON.parse(JSON.stringify(value)) as ThemeTokens
const state = reactive<ThemeTokens>(copy(saved.value))
watch(saved, value => Object.assign(state, copy(value)))
const dirty = computed(() => JSON.stringify(state) !== JSON.stringify(saved.value))
useUnsavedGuard(dirty)

const colorFields = computed<{ key: keyof ThemeTokens['colors'], label: string }[]>(() => (
  ['primary', 'primaryContrast', 'secondary', 'accent', 'background', 'surface', 'text', 'muted', 'border'] as const
).map(key => ({ key, label: t(`website.theme.colors.${key}`) })))

async function onSubmit(event: { data: ThemeTokens }) {
  saving.value = true
  try {
    await $fetch('/api/plugins/website/theme', { method: 'PUT', body: event.data })
    await refresh()
    toast.add({ title: t('website.theme.saved'), description: t('website.siteWillRebuild'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('website.theme.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Restores the default tokens in the form; nothing is saved until "Save". */
async function reset() {
  const ok = await confirm({
    title: t('website.theme.reset.title'),
    description: t('website.theme.reset.description'),
    confirmLabel: t('website.theme.reset.confirm'),
    danger: true
  })
  if (ok) Object.assign(state, structuredClone(DEFAULT_THEME))
}

// ─── web fonts ───────────────────────────────────────────────────────────────────────────────────

/** The fonts' files, by media id: their names and addresses (for the list and the preview). */
const fontFiles = ref<Record<string, { filename: string, url: string }>>({})
watch(() => state.webFonts.map(font => font.mediaId), async (ids) => {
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
  state.webFonts.push({ family, mediaId: value.mediaId, weight: 'variable', style: 'normal' })
  newFont.value = null
})
const weightItems = computed(() => (['variable', 'normal', 'bold'] as const).map(value => ({ label: t(`website.theme.webFonts.weights.${value}`), value })))
const styleItems = computed(() => (['normal', 'italic'] as const).map(value => ({ label: t(`website.theme.webFonts.styles.${value}`), value })))

// ─── the client's CSS (decision 0018), saved on its own ──────────────────────────────────────────

const { data: savedCss, refresh: refreshCss } = await useFetch<ClientCss>('/api/plugins/website/theme/css', { default: () => ({ css: '' }) })
const css = ref(savedCss.value.css)
watch(savedCss, value => (css.value = value.css))
const savingCss = ref(false)
const cssError = ref<string>()
async function saveCss() {
  savingCss.value = true
  cssError.value = undefined
  try {
    await $fetch('/api/plugins/website/theme/css', { method: 'PUT', body: { css: css.value } })
    await refreshCss()
    toast.add({ title: t('website.theme.css.saved'), description: t('website.siteWillRebuild'), color: 'success' })
  } catch (failure) {
    cssError.value = apiFormErrors(failure)[0]?.message ?? apiErrorMessage(failure)
  } finally {
    savingCss.value = false
  }
}

// ─── live preview ────────────────────────────────────────────────────────────────────────────────

const frame = useTemplateRef<HTMLIFrameElement>('frame')
const link = ref<PreviewLink | null>(null)
const previewError = ref<string | null>(null)
const siteOrigin = computed(() => (link.value ? new URL(link.value.url).origin : ''))

onMounted(async () => {
  try {
    link.value = await $fetch<PreviewLink>('/api/plugins/website/theme/preview', { method: 'POST' })
  } catch (error) {
    previewError.value = apiErrorMessage(error)
  }
})

/** Posts to the preview with its own origin as the target (never '*'), as plain data. */
function send(message: BridgePayload<AdminToPreviewMessage>) {
  if (!siteOrigin.value) return
  frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({ ...message, source: 'shade', v: BRIDGE_PROTOCOL_VERSION })), siteOrigin.value)
}

/** Sends the tokens as they are in the form; invalid ones (half-typed colours) wait until they are valid. */
function sendTheme() {
  const parsed = ThemeTokens.safeParse(copy(state))
  if (!parsed.success) return
  const fontFaces = parsed.data.webFonts.flatMap(font => (fontFiles.value[font.mediaId] ? [{ family: font.family, url: fontFiles.value[font.mediaId]!.url, weight: font.weight, style: font.style }] : []))
  send({ type: 'theme', theme: parsed.data, fontFaces })
}

/** The custom CSS as typed (decision 14): previewed before saving; CSS that could not be saved is not sent. */
function sendCss() {
  const parsed = ClientCss.safeParse({ css: css.value })
  if (parsed.success) send({ type: 'css', css: parsed.data.css })
}
/** Runs `run` once things settle: `wait` ms after the last change. */
function debounced(run: () => void, wait: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(run, wait)
  }
}
watch(() => JSON.stringify(state), debounced(sendTheme, 150))
watch(css, debounced(sendCss, 300))

// The preview says it is ready after each (re)load: send it the unsaved tokens and CSS.
useEventListener(window, 'message', (event: MessageEvent) => {
  if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== frame.value?.contentWindow) return
  const message = PreviewToAdminMessage.safeParse(event.data)
  if (message.success && message.data.type === 'ready') {
    sendTheme()
    sendCss()
  }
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
          <UButton
            v-if="!readonly"
            color="neutral"
            variant="ghost"
            :label="t('website.theme.reset.button')"
            @click="reset"
          />
          <UButton
            v-if="!readonly"
            form="website-theme-form"
            type="submit"
            :label="t('website.common.save')"
            :disabled="!dirty"
            :loading="saving"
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
                        class="block size-4 rounded-sm ring ring-default"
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
            <div v-for="(font, index) in state.webFonts" :key="font.mediaId + index" class="flex flex-wrap items-end gap-2">
              <UFormField :label="t('website.theme.webFonts.family')" :name="`webFonts.${index}.family`" class="min-w-48 flex-1">
                <UInput v-model="font.family" class="w-full" />
              </UFormField>
              <UFormField :label="t('website.theme.webFonts.weight')">
                <USelect
                  v-model="font.weight"
                  :items="weightItems"
                  value-key="value"
                  class="w-36"
                />
              </UFormField>
              <UFormField :label="t('website.theme.webFonts.style')">
                <USelect
                  v-model="font.style"
                  :items="styleItems"
                  value-key="value"
                  class="w-28"
                />
              </UFormField>
              <span class="pb-2 text-xs text-muted">{{ fontFiles[font.mediaId]?.filename }}</span>
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                :aria-label="t('website.theme.webFonts.remove', { family: font.family })"
                @click="state.webFonts.splice(index, 1)"
              />
            </div>
            <FieldFile v-if="!readonly && state.webFonts.length < 12" v-model="newFont" :field="fontField" />
          </UPageCard>

          <UPageCard :title="t('website.theme.sizing.title')" variant="subtle">
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('website.theme.sizing.baseFontSize')" name="typeScale.base">
                <UInputNumber v-model="state.typeScale.base" :min="12" :max="24" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.typeScaleRatio')" name="typeScale.ratio">
                <UInputNumber
                  v-model="state.typeScale.ratio"
                  :min="1.05"
                  :max="1.618"
                  :step="0.005"
                />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.spacingUnit')" name="spacingUnit">
                <UInputNumber v-model="state.spacingUnit" :min="2" :max="16" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.radius')" name="radius">
                <UInputNumber v-model="state.radius" :min="0" :max="48" />
              </UFormField>
              <UFormField :label="t('website.theme.sizing.containerWidth')" name="containerWidth">
                <UInputNumber
                  v-model="state.containerWidth"
                  :min="640"
                  :max="1920"
                  :step="10"
                />
              </UFormField>
            </div>
          </UPageCard>

          <!-- Saved on its own: the client's CSS on top of the theme (decision 0018). -->
          <UPageCard :title="t('website.theme.css.title')" :description="t('website.theme.css.description')" variant="subtle">
            <UFormField :label="t('website.theme.css.label')" :error="cssError" :help="t('website.theme.css.help')">
              <UTextarea
                v-model="css"
                :rows="10"
                :disabled="readonly"
                spellcheck="false"
                class="w-full font-mono text-xs"
              />
            </UFormField>
            <div v-if="!readonly" class="flex justify-end">
              <UButton
                type="button"
                :label="t('website.theme.css.save')"
                :loading="savingCss"
                @click="saveCss"
              />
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
          <div v-else class="flex flex-1 justify-center overflow-auto bg-muted p-4">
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
    </template>
  </UDashboardPanel>
</template>
