<script setup lang="ts">
import type { IslandNode, StateDeclaration } from '@shadestack/tree'

/**
 * A client island's state (editor plan C4b): the values it keeps in the visitor's browser, each with a name, a type
 * (text, number, on/off, list, or search results that a search fills, C5c) and its first value. Its elements' actions change them; what it holds reads them
 * (`state.open`). Each change is the whole state, made when a field is left or a choice made (`change`).
 */
const props = defineProps<{ island: IslandNode, editable: boolean }>()
const emit = defineEmits<{ change: [state: Record<string, StateDeclaration> | undefined] }>()
const { t } = useI18n()

/** The types offered: the state's own, and search results (a list of `searchResult` items). */
type StateType = StateDeclaration['type'] | 'searchResults'
const typeItems = computed(() => (['boolean', 'text', 'number', 'list', 'searchResults'] as const).map(type => ({ label: t(`website.data.stateTypes.${type}`), value: type })))
const typeOf = (declared: StateDeclaration): StateType => (declared.type === 'list' && declared.items === 'searchResult' ? 'searchResults' : declared.type)
const entries = computed(() => Object.entries(props.island.state ?? {}) as [string, StateDeclaration][])

/** The first value a new state of `type` starts with. */
const startOf = (type: StateType): StateDeclaration['initial'] => ({ kind: 'literal', value: type === 'boolean' ? false : type === 'number' ? 0 : type === 'list' || type === 'searchResults' ? [] : '' })
/** The declaration of a new state of `type`. */
const declare = (type: StateType): StateDeclaration => (type === 'searchResults' ? { type: 'list', items: 'searchResult', initial: startOf(type) } : { type, initial: startOf(type) })
const firstOf = (declared: StateDeclaration): unknown => (declared.initial.kind === 'literal' ? declared.initial.value : null)

function withState(name: string, declared: StateDeclaration | undefined) {
  const next = { ...props.island.state }
  if (declared) next[name] = declared
  else delete next[name]
  emit('change', Object.keys(next).length ? next : undefined)
}

function setType(name: string, type: StateType) {
  withState(name, declare(type))
}

function setFirst(name: string, declared: StateDeclaration, typed: string | number | boolean) {
  const value = declared.type === 'number' ? Number(typed) : declared.type === 'boolean' ? !!typed : String(typed)
  if (value !== firstOf(declared)) withState(name, { ...declared, initial: { kind: 'literal', value } })
}

const newName = ref('')
const newType = ref<StateType>('boolean')
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const canAdd = computed(() => NAME.test(newName.value.trim()) && !Object.hasOwn(props.island.state ?? {}, newName.value.trim()))
function add() {
  if (!canAdd.value) return
  withState(newName.value.trim(), declare(newType.value))
  newName.value = ''
}
</script>

<template>
  <section class="flex flex-col gap-3" data-testid="website-island-state">
    <h3 class="text-sm font-medium">
      {{ t('website.data.state') }}
    </h3>
    <p class="text-xs text-muted">
      {{ t('website.data.stateHelp') }}
    </p>
    <div v-for="[name, declared] in entries" :key="name" class="flex flex-col gap-2 rounded-md p-2 ring ring-default" :data-testid="`website-state-${name}`">
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate text-sm">state.{{ name }}</code>
        <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.removeState', { name })" :disabled="!editable" @click="withState(name, undefined)" />
      </div>
      <USelect :model-value="typeOf(declared)" :items="typeItems" :disabled="!editable" :aria-label="t('website.data.stateType', { name })" size="sm" class="w-full" @update:model-value="(type: StateType) => setType(name, type)" />
      <USwitch v-if="declared.type === 'boolean'" :model-value="firstOf(declared) === true" :label="t('website.data.startsOn')" :disabled="!editable" @update:model-value="(on: boolean) => setFirst(name, declared, on)" />
      <UInput
        v-else-if="declared.type !== 'list'"
        :model-value="String(firstOf(declared) ?? '')"
        :type="declared.type === 'number' ? 'number' : 'text'"
        :aria-label="t('website.data.firstValue', { name })"
        :placeholder="t('website.data.firstValue', { name })"
        :disabled="!editable"
        size="sm"
        class="w-full"
        @change="(event: Event) => setFirst(name, declared, (event.target as HTMLInputElement).value)"
      />
      <p v-else class="text-xs text-muted">
        {{ t('website.data.listStartsEmpty') }}
      </p>
    </div>
    <div v-if="editable" class="flex items-end gap-2">
      <UFormField :label="t('website.data.newState')" class="min-w-0 flex-1">
        <UInput v-model="newName" class="w-full font-mono" placeholder="open" data-testid="website-state-new-name" @keydown.enter.prevent="add" />
      </UFormField>
      <USelect v-model="newType" :items="typeItems" :aria-label="t('website.data.newStateType')" class="w-28" />
      <UButton icon="i-lucide-plus" :label="t('website.data.addState')" :disabled="!canAdd" @click="add" />
    </div>
  </section>
</template>
