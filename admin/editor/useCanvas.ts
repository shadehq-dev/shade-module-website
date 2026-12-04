import type { PreviewLink } from '@shadestack/module-sdk/shared'
import { CANVAS_PROTOCOL_VERSION, CanvasToEditorMessage, type BridgePayload, type CanvasOperation, type EditorToCanvasMessage } from '@shadestack/tree/canvas'
import { navigationFoldCss } from '@shadestack/render/navigation-fold'
import { compileStyles, fontFacesCss, type MediaCondition, type StyleSheet } from '@shadestack/styles'
import type { NodeTree } from '@shadestack/tree'
import { THEME } from '../../shared/collections.ts'
import type { ThemeTokens } from '../../shared/theme.ts'
import type { Readable, ShownVersion, Translate, Writable } from './context.ts'

export type ColourMode = 'visitor' | 'light' | 'dark'

export interface CanvasOptions {
  id: Readable<string>
  componentName: Readable<string | null>
  isComponent: Readable<boolean>
  isPart: Readable<boolean>
  draft: Writable<NodeTree>
  sheet: Writable<StyleSheet>
  showing: Writable<ShownVersion | null>
  mode: Writable<ColourMode>
  /** The visitor's settings the style panel edits rules for: the canvas shows those rules as if the setting held. */
  holding: Readable<readonly MediaCondition[]>
  /** The media library's cache and loader (`useMedia`), for the images the styles use. */
  media: { cache: Writable<Record<string, { url: string } | undefined>>, load: (id: string) => Promise<unknown> }
  errorMessage: (error: unknown) => string
}

/**
 * The canvas: the site's own edit route in an iframe. Its link (a signed token, renewed before it ends), and what is
 * posted to it (the tree whole or as a patch, the styles as the CSS they compile to, the colour mode, the selection).
 * What it posts back is `canvasListener`'s.
 */
export function useCanvas(options: CanvasOptions) {
  const { id, componentName, isComponent, isPart, draft, sheet, showing, mode, holding, media, errorMessage } = options
  const frame = useTemplateRef<HTMLIFrameElement>('frame')
  const link = ref<PreviewLink | null>(null)
  const linkError = ref<string | null>(null)
  const renderError = ref<string | null>(null)
  const siteOrigin = computed(() => (link.value ? new URL(link.value.url).origin : ''))
  /** The draft's revision: each change makes a new one, and the canvas says which one it shows. */
  const revision = ref(0)

  async function fetchLink(): Promise<PreviewLink | null> {
    try {
      linkError.value = null
      const path = isComponent.value ? `/api/packages/website/components/${componentName.value}/canvas` : isPart.value ? `/api/packages/website/parts/${id.value}/canvas` : `/api/packages/website/pages/${id.value}/canvas`
      return await $fetch<PreviewLink>(path, { method: 'POST' })
    } catch (error) {
      linkError.value = errorMessage(error)
      return null
    }
  }

  /** Posts to the canvas with its own origin as the target (never '*'), as plain data. */
  function send(message: BridgePayload<EditorToCanvasMessage>) {
    if (!siteOrigin.value) return
    frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({ ...message, source: 'shade', v: CANVAS_PROTOCOL_VERSION })), siteOrigin.value)
  }

  /** Tells the canvas about a change: its operations as a patch, or (`null`: an undo, a redo, a save) the whole tree. */
  function sendChange(operations: CanvasOperation[] | null) {
    const base = revision.value
    revision.value++
    if (operations?.length) send({ type: 'patch', base, revision: revision.value, operations })
    else send({ type: 'tree', tree: showing.value?.tree ?? draft.value, revision: revision.value })
  }

  /** The media library images the styles use (background images), by id. */
  function imagesIn(styles: StyleSheet): string[] {
    const ids = new Set<string>()
    JSON.stringify(styles, (key, value: unknown) => {
      if (key === 'mediaId' && typeof value === 'string') ids.add(value)
      return value
    })
    return [...ids]
  }

  /*
   * The theme draft's web fonts. The styles' variables already hold the draft theme, but its @font-face rules are the
   * theme's own (the site writes the published theme's), so the canvas gets the draft's with the styles.
   */
  const webFonts = ref<ThemeTokens['webFonts']>([])
  const toast = useToast()
  async function loadWebFonts() {
    try {
      const entry = await $fetch<{ data: { tokens: ThemeTokens | null } }>(`/api/collections/${THEME}/singleton`)
      webFonts.value = entry.data.tokens?.webFonts ?? []
    } catch (error) {
      toast.add({ title: errorMessage(error), color: 'warning' })
    }
  }
  /** The web fonts' faces, from their files in the media library; one that is gone from it is left out. */
  function fontFaces(fonts: ThemeTokens['webFonts']) {
    return fonts.flatMap((font) => {
      const url = media.cache.value[font.mediaId]?.url
      return url ? [{ family: font.family, url, weight: font.weight, style: font.style }] : []
    })
  }

  /**
   * Sends the canvas the styles as they compile now (unsaved changes too), in place of the CSS the last publish
   * compiled, with the theme draft's web fonts. Background images and font files are looked up in the media library
   * first; one that is gone is left out. The rules for a setting the style panel edits are written as if it held, so
   * the change shows.
   */
  async function sendStyles() {
    const styles = sheet.value
    const fonts = webFonts.value
    await Promise.all([...imagesIn(styles), ...fonts.map(font => font.mediaId)].filter(mediaId => !media.cache.value[mediaId]).map(media.load))
    if (styles !== sheet.value || fonts !== webFonts.value) return
    const result = compileStyles(styles, { resolveMedia: mediaId => media.cache.value[mediaId]?.url ?? null, holding: holding.value })
    if (result.ok) send({ type: 'styles', css: fontFacesCss(fontFaces(fonts)) + result.css + navigationFoldCss(styles.breakpoints, styles.base) })
  }
  watch([() => sheet.value, () => holding.value, () => webFonts.value], () => void sendStyles())

  // The token lasts 10 minutes: a new one before it ends, sent to the canvas for its next renders.
  let renew: ReturnType<typeof setInterval> | undefined
  onMounted(async () => {
    void loadWebFonts()
    link.value = await fetchLink()
    renew = setInterval(async () => {
      const next = await fetchLink()
      if (next) send({ type: 'token', token: next.token })
    }, 8 * 60_000)
  })
  onBeforeUnmount(() => clearInterval(renew))

  function sendMode() {
    send({ type: 'mode', mode: mode.value === 'visitor' ? null : mode.value })
  }
  watch(() => mode.value, sendMode)

  return { frame, link, linkError, renderError, siteOrigin, revision, send, sendChange, sendStyles, sendMode }
}

export type Canvas = ReturnType<typeof useCanvas>

/** What the canvas's messages read and do in the editor: the draft, the selection, the rows' labels, selecting. */
export interface CanvasListenerOptions {
  draft: Writable<NodeTree>
  showing: Writable<ShownVersion | null>
  selected: Writable<Set<string>>
  labels: Readable<Record<string, { label: string }>>
  select: (ids: string[]) => void
  /** A right-click on node `id` at `x`, `y` in the canvas's viewport: the element menu there. */
  openMenu: (id: string, x: number, y: number) => void
  t: Translate
}

/** The handler of the canvas's `message` events: only its own origin and window, only messages that parse. */
export function canvasListener(canvas: Canvas, options: CanvasListenerOptions): (event: MessageEvent) => void {
  const { draft, showing, selected, labels, select, openMenu, t } = options
  const { frame, siteOrigin, renderError, revision, send, sendMode, sendStyles } = canvas
  return (event) => {
    if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== frame.value?.contentWindow) return
    const parsed = CanvasToEditorMessage.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    switch (message.type) {
      case 'ready':
      case 'resync':
        renderError.value = null
        send({ type: 'tree', tree: showing.value?.tree ?? draft.value, revision: revision.value })
        if (message.type === 'ready') {
          sendMode()
          void sendStyles()
          const last = [...selected.value].at(-1)
          if (last) send({ type: 'select', id: last, label: labels.value[last]?.label })
        }
        break
      case 'select':
        select([message.id])
        break
      case 'contextmenu':
        openMenu(message.id, message.x, message.y)
        break
      case 'rendered':
        renderError.value = null
        break
      case 'error':
        renderError.value = message.reason === 'expired' ? t('website.editor.expired') : t('website.editor.failed')
        break
      case 'hover':
        break
    }
  }
}
