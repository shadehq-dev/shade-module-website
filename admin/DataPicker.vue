<script setup lang="ts">
import type { DataEntry } from './bindings'

/**
 * The data picker (editor plan C4): what the selected node may read, as a tree (the page's fields, the site, the item
 * of each loop it stands in), each name with its type and its value now. Picking one puts it into the formula bar.
 */
defineProps<{ entries: DataEntry[], editable: boolean }>()
const emit = defineEmits<{ pick: [path: string] }>()
const { t } = useI18n()

/** The entries in order, each with how deep it stands. */
const flatten = (entries: readonly DataEntry[], depth = 0): { entry: DataEntry, depth: number }[] =>
  entries.flatMap(entry => [{ entry, depth }, ...flatten(entry.children, depth + 1)])
</script>

<template>
  <section class="flex flex-col gap-1" :aria-label="t('website.data.picker')" data-testid="website-data-picker">
    <h3 class="text-xs font-medium tracking-wide text-muted uppercase">
      {{ t('website.data.picker') }}
    </h3>
    <ul class="flex flex-col text-sm">
      <li v-for="{ entry, depth } in flatten(entries)" :key="entry.path">
        <button
          type="button"
          class="flex w-full items-baseline gap-2 rounded-sm py-0.5 pe-1 text-start hover:bg-elevated focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
          :style="{ paddingInlineStart: `${0.25 + depth}rem` }"
          :disabled="!editable"
          @click="emit('pick', entry.path)"
        >
          <span class="font-mono" :class="depth ? '' : 'font-medium'">{{ entry.name }}</span>
          <span class="shrink-0 text-xs text-muted">{{ entry.type }}</span>
          <span v-if="entry.value !== undefined" class="ms-auto min-w-0 truncate text-xs text-toned">{{ entry.value }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>
