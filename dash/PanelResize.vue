<script setup lang="ts">
/**
 * The edge of a side panel that resizes it: dragged with a pointer, or focused and moved with the arrow keys (Home and
 * End for its narrowest and widest), a double-click giving back its usual width. `side` is where the panel is, so
 * dragging away from it makes it wider.
 */
const props = defineProps<{ width: number, min: number, max: number, fallback: number, side: 'start' | 'end', label: string }>()
const emit = defineEmits<{ resize: [width: number] }>()

const STEP = 16
let from: { x: number, width: number } | null = null
const direction = computed(() => (props.side === 'start' ? 1 : -1))

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  from = { x: event.clientX, width: props.width }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  event.preventDefault()
}
function onPointerMove(event: PointerEvent) {
  if (from) emit('resize', from.width + (event.clientX - from.x) * direction.value)
}
function onPointerUp() {
  from = null
}
function onKeydown(event: KeyboardEvent) {
  const next = {
    ArrowLeft: props.width - STEP * direction.value,
    ArrowRight: props.width + STEP * direction.value,
    Home: props.min,
    End: props.max
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  emit('resize', next)
}
</script>

<template>
  <div
    role="separator"
    aria-orientation="vertical"
    :aria-label="label"
    :aria-valuenow="width"
    :aria-valuemin="min"
    :aria-valuemax="max"
    tabindex="0"
    class="absolute inset-y-0 z-10 w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/40 focus-visible:bg-primary focus-visible:outline-none"
    :class="side === 'start' ? '-end-0.75' : '-start-0.75'"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeydown"
    @dblclick="emit('resize', fallback)"
  />
</template>
