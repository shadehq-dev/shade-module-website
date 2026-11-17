<script setup lang="ts">
import type { IslandNode, StateDeclaration } from '@shadestack/tree'
import type { EditorData } from '../shared/data'

/**
 * A client island's state (editor plan C4b): the values it keeps in the visitor's browser, each with a name, a type
 * (text, number, on/off, list, or search results that a search fills, C5c) and its first value. Its elements' actions change them; what it holds reads them
 * (`state.open`). Text, numbers and on/off may be kept in the browser, shared by every island of the site with a kept
 * value of that name (a cart's id); a route's answer keeps what a plugin's route answered, typed by what that route says
 * it answers (`routes`); an account keeps who is signed in, as the account action reads it. Each change is the whole
 * state, made when a field is left or a choice made (`change`).
 */
const props = defineProps<{ island: IslandNode, routes: EditorData['routes'], editable: boolean }>()
const emit = defineEmits<{ change: [state: Record<string, StateDeclaration> | undefined] }>()
const { t } = useI18n()

/** The types offered: the state's own, and search results (a list of `searchResult` items). */
type StateType = StateDeclaration['type'] | 'searchResults'
/** The routes whose answer a state may keep: those that say what they answer. */
type Route = EditorData['routes'][number]
const answering = computed<Route[]>(() => props.routes.filter((route: Route) => route.answer))
const routeKey = (route: { plugin: string, method: string, path?: string, route?: string }) => `${route.plugin} ${route.method} ${route.path ?? route.route}`
const routeItems = computed(() => answering.value.map((route: Route) => ({ label: `${route.plugin}: ${route.method} ${route.path}`, value: routeKey(route) })))
const typeItems = computed(() => (['boolean', 'text', 'number', 'list', 'searchResults', 'account', ...(entries.value.some(([, declared]) => declared.type === 'socket') ? ['socket'] as const : []), ...(answering.value.length ? ['answer'] as const : [])] as const).map(type => ({ label: t(`website.data.stateTypes.${type}`), value: type })))
const typeOf = (declared: StateDeclaration): StateType => (declared.type === 'list' && declared.items === 'searchResult' ? 'searchResults' : declared.type)
const entries = computed(() => Object.entries(props.island.state ?? {}) as [string, StateDeclaration][])

/** The first value a new state of `type` starts with. */
const startOf = (type: StateType): StateDeclaration['initial'] => ({ kind: 'literal', value: type === 'boolean' ? false : type === 'number' ? 0 : type === 'list' || type === 'searchResults' ? [] : type === 'answer' || type === 'account' || type === 'socket' ? null : '' })
/** The declaration of a new state of `type`: a route's answer keeps the first route that says what it answers. */
function declare(type: StateType): StateDeclaration {
  if (type === 'searchResults') return { type: 'list', items: 'searchResult', initial: startOf(type) }
  if (type === 'answer') {
    const route = answering.value[0]!
    return { type, route: { plugin: route.plugin, method: route.method, route: route.path }, initial: startOf(type) }
  }
  return { type, initial: startOf(type) }
}
const keepable = (declared: StateDeclaration) => declared.type === 'text' || declared.type === 'number' || declared.type === 'boolean'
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

function setRoute(name: string, declared: StateDeclaration, key: string) {
  const route = answering.value.find((candidate: Route) => routeKey(candidate) === key)
  if (route) withState(name, { ...declared, route: { plugin: route.plugin, method: route.method, route: route.path } })
}

function setKept(name: string, declared: StateDeclaration, kept: boolean) {
  const { kept: _kept, ...rest } = declared
  withState(name, kept ? { ...rest, kept: true } : rest)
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
    <!-- One compact row per value: its name, type, whether it is kept and remove; under it, how it starts. -->
    <ul v-if="entries.length" class="flex flex-col divide-y divide-default rounded-md ring ring-default">
      <li v-for="[name, declared] in entries" :key="name" class="flex flex-col gap-1.5 p-2" :data-testid="`website-state-${name}`">
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 truncate text-sm">state.{{ name }}</code>
          <USelect :model-value="typeOf(declared)" :items="typeItems" :disabled="!editable" :aria-label="t('website.data.stateType', { name })" size="xs" class="w-24" :ui="{ content: 'min-w-fit' }" @update:model-value="(type: StateType) => setType(name, type)" />
          <UTooltip v-if="keepable(declared)" :text="t('website.data.keptHelp')">
            <USwitch
              :model-value="declared.kept === true"
              :label="t('website.data.keptShort')"
              size="xs"
              :disabled="!editable"
              :data-testid="`website-state-kept-${name}`"
              @update:model-value="(kept: boolean) => setKept(name, declared, kept)"
            />
          </UTooltip>
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.removeState', { name })" :title="t('website.data.removeState', { name })" :disabled="!editable" @click="withState(name, undefined)" />
        </div>
        <template v-if="declared.type === 'answer'">
          <USelect
            :model-value="declared.route ? routeKey(declared.route) : undefined"
            :items="routeItems"
            :aria-label="t('website.data.answerOf')"
            :title="t('website.data.answerHelp')"
            :disabled="!editable"
            size="xs"
            class="w-full"
            @update:model-value="(key: string) => setRoute(name, declared, key)"
          />
        </template>
        <p v-else-if="declared.type === 'socket'" class="text-xs text-muted">
          {{ t('website.data.socketStateShort', { name }) }}
        </p>
        <p v-else-if="declared.type === 'account'" class="text-xs text-muted" :title="t('website.data.accountStateHelp')">
          {{ t('website.data.accountStateShort', { name }) }}
        </p>
        <USwitch v-else-if="declared.type === 'boolean'" :model-value="firstOf(declared) === true" :label="t('website.data.startsOn')" size="xs" :disabled="!editable" @update:model-value="(on: boolean) => setFirst(name, declared, on)" />
        <UInput
          v-else-if="declared.type !== 'list'"
          :model-value="String(firstOf(declared) ?? '')"
          :type="declared.type === 'number' ? 'number' : 'text'"
          :aria-label="t('website.data.firstValue', { name })"
          :placeholder="t('website.data.firstValue', { name })"
          :disabled="!editable"
          size="xs"
          class="w-full"
          @change="(event: Event) => setFirst(name, declared, (event.target as HTMLInputElement).value)"
        />
        <p v-else class="text-xs text-muted">
          {{ t('website.data.listStartsEmpty') }}
        </p>
      </li>
    </ul>
    <div v-if="editable" class="flex items-end gap-2">
      <UFormField :label="t('website.data.newState')" class="min-w-0 flex-1">
        <UInput v-model="newName" class="w-full font-mono" placeholder="open" data-testid="website-state-new-name" @keydown.enter.prevent="add" />
      </UFormField>
      <USelect v-model="newType" :items="typeItems" :aria-label="t('website.data.newStateType')" class="w-28" />
      <UButton icon="i-lucide-plus" :label="t('website.data.addState')" :disabled="!canAdd" @click="add" />
    </div>
  </section>
</template>
