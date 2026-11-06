/**
 * A side panel's width in the editor, in pixels: `fallback` until the editor changes it, kept between `min` and `max`,
 * and remembered in this browser under `shade-editor-panel-<key>` (a browser that keeps nothing starts at `fallback`).
 */
export function usePanelWidth(key: string, fallback: number, min: number, max: number) {
  const storageKey = `shade-editor-panel-${key}`
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)))
  const width = ref(fallback)
  onMounted(() => {
    try {
      const stored = Number(localStorage.getItem(storageKey))
      if (Number.isFinite(stored) && stored > 0) width.value = clamp(stored)
    } catch {
      // Storage refused (a private window): the panel keeps its usual width.
    }
  })
  watch(width, (value) => {
    try {
      localStorage.setItem(storageKey, String(value))
    } catch {
      // As above: not remembered, still resized.
    }
  })
  /** Sets the width, kept within its bounds. */
  const resize = (value: number) => {
    width.value = clamp(value)
  }
  return { width, min, max, fallback, resize }
}
