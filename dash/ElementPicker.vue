<script setup lang="ts">
import { ELEMENT_GROUPS, ELEMENT_KINDS, type ElementKind } from './editor'

/**
 * The elements a page is built from (editor plan C3), grouped and searchable: only those the nesting rules allow where
 * the new element goes (`allowed`). The library's components come after them (`extra`, C5), by their own names.
 * Picking one emits its kind.
 */
const props = defineProps<{ allowed: (kind: ElementKind) => boolean, extra?: readonly ElementKind[] }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ pick: [kind: ElementKind] }>()
const { t } = useI18n()

const search = ref('')
watch(open, (value) => {
  if (value) search.value = ''
})

/** What the picker calls a kind: its own name (a component's), else the element's. */
const labelOf = (kind: ElementKind) => kind.label ?? t(`website.editor.elements.${kind.kind}`)

const groups = computed(() => {
  const words = search.value.trim().toLowerCase()
  return ELEMENT_GROUPS.map(group => ({
    group,
    kinds: [...ELEMENT_KINDS, ...props.extra ?? []].filter(kind => kind.group === group && props.allowed(kind) && (!words || labelOf(kind).toLowerCase().includes(words)))
  })).filter(entry => entry.kinds.length)
})

function pick(kind: ElementKind) {
  open.value = false
  emit('pick', kind)
}

/** Enter in the search takes the first match. */
function pickFirst() {
  const first = groups.value[0]?.kinds[0]
  if (first) pick(first)
}
</script>

<template>
  <UModal v-model:open="open" :title="t('website.editor.add')" :description="t('website.editor.picker.description')">
    <template #body>
      <div class="flex flex-col gap-4" data-testid="website-element-picker">
        <UInput
          v-model="search"
          :placeholder="t('website.editor.picker.search')"
          icon="i-lucide-search"
          autofocus
          class="w-full"
          @keydown.enter.prevent="pickFirst"
        />
        <p v-if="!groups.length" class="text-sm text-muted">
          {{ t('website.editor.picker.none') }}
        </p>
        <section v-for="entry in groups" :key="entry.group" :aria-labelledby="`website-picker-${entry.group}`" class="flex flex-col gap-2">
          <h3 :id="`website-picker-${entry.group}`" class="text-xs font-medium tracking-wide text-muted uppercase">
            {{ t(`website.editor.picker.groups.${entry.group}`) }}
          </h3>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <UButton
              v-for="kind in entry.kinds"
              :key="kind.kind"
              :label="labelOf(kind)"
              color="neutral"
              variant="outline"
              class="justify-start"
              @click="pick(kind)"
            />
          </div>
        </section>
      </div>
    </template>
  </UModal>
</template>
