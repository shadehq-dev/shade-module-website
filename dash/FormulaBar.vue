<script setup lang="ts">
import type { Expression, ExpressionChecker, ExpressionPlace } from '@shadestack/tree'
import { checkFormula, completions, formulaOf, liveValue, replaceWord, type DataEntry, type LiveValues } from './bindings'

/**
 * The `fx` formula bar (editor plan C4): a formula typed as text (`upper(post.title)`, `entry.title ?? site.name`),
 * checked as it is typed, where it stands (`place`), as the save checks it, with what is wrong underlined and said, and
 * what it shows now with the live values. Names in scope and functions are suggested for the word being typed (arrow
 * keys and Enter, or a click); the data picker puts a name in at the cursor (`insert`). Enter or leaving the bar
 * keeps a formula that checks (`commit`); one that doesn't is never kept.
 */
const props = defineProps<{
  expression: Expression | null
  place: ExpressionPlace
  checker: ExpressionChecker
  entries: DataEntry[]
  values: LiveValues
  locale: string
  label: string
  editable: boolean
}>()
const emit = defineEmits<{ commit: [expression: Expression] }>()
const { t } = useI18n()
const uid = useId()

const text = ref('')
watch(() => props.expression, (expression) => {
  text.value = expression ? formulaOf(expression) : ''
}, { immediate: true })

const input = useTemplateRef<{ inputRef?: HTMLInputElement } | null>('input')
const element = () => input.value?.inputRef ?? null
const cursor = ref(0)
const open = ref(false)
const active = ref(0)

const checked = computed(() => (text.value.trim() ? checkFormula(text.value, props.place, props.checker) : null))
const problem = computed(() => (checked.value && !checked.value.ok ? checked.value.problems[0]! : null))
const live = computed(() => (checked.value?.ok ? liveValue(checked.value.expression, props.place.scope, props.values, props.locale) : null))
const suggestions = computed(() => (open.value ? completions(text.value, cursor.value, props.entries) : []))
watch(suggestions, () => {
  active.value = 0
})

function onInput() {
  cursor.value = element()?.selectionStart ?? text.value.length
  open.value = true
}

function commit() {
  open.value = false
  const result = checked.value
  if (!result?.ok) return
  if (props.expression && formulaOf(result.expression) === formulaOf(props.expression)) return
  emit('commit', result.expression)
  // A formula the editor refused (its role, a lock) is not shown as kept: the bar goes back to the stored one.
  void nextTick(() => {
    const stored = props.expression ? formulaOf(props.expression) : ''
    if (stored !== formulaOf(result.expression)) text.value = stored
  })
}

async function choose(index: number) {
  const suggestion = suggestions.value[index]
  if (!suggestion) return
  const next = replaceWord(text.value, cursor.value, suggestion.insert)
  text.value = next.text
  open.value = false
  await nextTick()
  element()?.setSelectionRange(next.cursor, next.cursor)
  element()?.focus()
  cursor.value = next.cursor
}

function onKeydown(event: KeyboardEvent) {
  const count = suggestions.value.length
  if (event.key === 'ArrowDown' && count) {
    event.preventDefault()
    active.value = (active.value + 1) % count
  } else if (event.key === 'ArrowUp' && count) {
    event.preventDefault()
    active.value = (active.value - 1 + count) % count
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (count) void choose(active.value)
    else commit()
  } else if (event.key === 'Escape' && count) {
    event.preventDefault()
    open.value = false
  }
}

/** Puts `path` in at the cursor (the data picker), replacing a word being typed there. */
async function insert(path: string) {
  const at = element()?.selectionStart ?? text.value.length
  const before = text.value.slice(0, at)
  const next = /[A-Za-z_$][\w$.]*$/.test(before) ? replaceWord(text.value, at, path) : { text: before + path + text.value.slice(at), cursor: at + path.length }
  text.value = next.text
  await nextTick()
  element()?.focus()
  element()?.setSelectionRange(next.cursor, next.cursor)
}
defineExpose({ insert, focus: () => element()?.focus() })
</script>

<template>
  <div class="flex flex-col gap-1" data-testid="website-formula">
    <label :for="`${uid}-input`" class="text-sm font-medium">{{ label }}</label>
    <div class="relative">
      <UInput
        :id="`${uid}-input`"
        ref="input"
        v-model="text"
        :disabled="!editable"
        icon="i-lucide-variable"
        :placeholder="t('website.data.formulaPlaceholder')"
        autocomplete="off"
        spellcheck="false"
        role="combobox"
        :aria-expanded="suggestions.length > 0"
        :aria-controls="`${uid}-suggestions`"
        :aria-activedescendant="suggestions.length ? `${uid}-suggestion-${active}` : undefined"
        :aria-invalid="!!problem"
        :aria-describedby="`${uid}-result`"
        class="w-full font-mono"
        @input="onInput"
        @click="cursor = element()?.selectionStart ?? 0"
        @keydown="onKeydown"
        @blur="commit"
      />
      <ul
        v-show="suggestions.length"
        :id="`${uid}-suggestions`"
        role="listbox"
        :aria-label="t('website.data.suggestions')"
        class="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md bg-default py-1 text-sm shadow-lg ring ring-default"
      >
        <li
          v-for="(suggestion, index) in suggestions"
          :id="`${uid}-suggestion-${index}`"
          :key="suggestion.insert"
          role="option"
          :aria-selected="index === active"
          class="flex cursor-pointer flex-col px-3 py-1"
          :class="index === active ? 'bg-elevated' : ''"
          @mousedown.prevent="choose(index)"
        >
          <span class="font-mono">{{ suggestion.label }}</span>
          <span class="truncate text-xs text-muted">{{ suggestion.detail }}</span>
        </li>
      </ul>
    </div>
    <div :id="`${uid}-result`" class="text-xs" aria-live="polite">
      <template v-if="problem">
        <!-- The formula with the wrong part marked. -->
        <p class="font-mono break-all text-muted">
          {{ text.slice(0, problem.start) }}<mark class="rounded-sm bg-error/15 text-error underline decoration-wavy">{{ text.slice(problem.start, Math.max(problem.end, problem.start + 1)) || ' ' }}</mark>{{ text.slice(Math.max(problem.end, problem.start + 1)) }}
        </p>
        <p class="text-error" data-testid="website-formula-problem">
          {{ problem.message }}
        </p>
      </template>
      <p v-else-if="live && 'value' in live" class="text-muted" data-testid="website-formula-value">
        {{ t('website.data.showsNow') }} <span class="text-default">{{ live.value || t('website.data.nothing') }}</span>
      </p>
      <p v-else-if="live" class="text-muted">
        {{ t('website.data.noValueYet') }}
      </p>
    </div>
  </div>
</template>
