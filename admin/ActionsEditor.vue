<script setup lang="ts">
import { ACCOUNT_FIELDS, ACCOUNT_STEPS, EVENT_KEYS, EVENT_TAGS, LINK_SCHEMES, isBinding, stateType, type AccountStep, type Action, type ElementNode, type EventHandler, type EventKey, type EventName, type Expression, type IslandNode, type NodePatch, type Scope } from '@shadestack/tree'
import type { EditorData } from '../shared/data'
import { actionScope, checkerFor, dataTree, formsOf, statesOf, type LiveValues } from './bindings'
import FormulaBar from './FormulaBar.vue'
import { fromSelect, toSelect, withNone } from './select-none'

/**
 * What an element inside a client island does (editor plan C4b, decision 0014): for each event its tag answers (a
 * button's click, a field's input, a form's submit, the island starting), the actions it runs, in order:
 * set or switch one of the island's values, go to an address, submit one of the island's forms, send a form to a
 * published form of the form builder or search the site (C5c), call a plugin's route, or use the visitor's account
 * (a step of SHADE's own account routes, layout plan step 2). Formulas here also read the element (`event.value`, `event.checked`). Each change is the element's whole
 * list of events (`change`); the save checks them again. The data picker puts a name into the formula used last here
 * (`insert`).
 */
const props = defineProps<{
  node: ElementNode
  island: IslandNode
  scope: Scope
  data: EditorData
  values: LiveValues
  locale: string
  editable: boolean
  /** The tree's animations an action plays (`action` interactions, editor plan C7), by id, with their names. */
  animations?: readonly { id: string, label: string }[]
}>()
const emit = defineEmits<{ change: [patch: NodePatch] }>()
const { t } = useI18n()

const checker = computed(() => checkerFor(props.data))
const scope = computed(() => actionScope(props.scope))
const entries = computed(() => dataTree(scope.value, props.data, props.values))
const states = computed(() => statesOf(props.island, props.data.routes))
const forms = computed(() => formsOf(props.island))

/** The events this element's tag answers, then the island starting (any element may run actions then). */
const events = computed<EventName[]>(() => [
  ...(Object.entries(EVENT_TAGS) as [Exclude<EventName, 'load'>, readonly string[]][]).filter(([, tags]) => tags.includes(props.node.tag)).map(([name]) => name),
  'load'
])
const handlerOf = (on: EventName) => props.node.events?.find((handler: EventHandler) => handler.on === on)

/** The element's events with `on`'s actions replaced (an event without actions is dropped). */
function setActions(on: EventName, actions: Action[], key?: EventKey) {
  const others = (props.node.events ?? []).filter((handler: EventHandler) => handler.on !== on)
  const own = handlerOf(on)
  const next = actions.length ? [...others, { on, ...((key ?? own?.key) ? { key: key ?? own!.key } : {}), actions }] : others
  emit('change', { events: next.length ? next : undefined } as NodePatch)
}
const actionsOf = (on: EventName): Action[] => handlerOf(on)?.actions ?? []
function replaceAction(on: EventName, index: number, action: Action) {
  setActions(on, actionsOf(on).with(index, action))
}
function removeAction(on: EventName, index: number) {
  setActions(on, actionsOf(on).toSpliced(index, 1))
}
function moveAction(on: EventName, index: number, by: -1 | 1) {
  const actions = [...actionsOf(on)]
  const [moved] = actions.splice(index, 1)
  actions.splice(index + by, 0, moved!)
  setActions(on, actions)
}

// ─── new actions ────────────────────────────────────────────────────────────────────────────────

type Kind = 'toggleState' | 'setState' | 'navigate' | 'submitForm' | 'sendForm' | 'searchSite' | 'callRoute' | 'playInteraction' | 'copyText' | 'account'
type Route = EditorData['routes'][number]
const routeKey = (route: Route) => `${route.plugin} ${route.method} ${route.path}`
const textStates = computed(() => states.value.filter(state => state.type === 'text'))
/** The states that keep a route's answer: a call to that route may fill them. */
const answerStates = (action: Extract<Action, { action: 'callRoute' }>) => states.value.filter(state => state.type === 'answer' && state.route?.plugin === action.plugin && state.route.method === action.method && state.route.route === action.route)
const resultStates = computed(() => states.value.filter(state => state.type === 'list' && state.items === 'searchResult'))
/** The states that keep who is signed in: the account action fills one. */
const accountStates = computed(() => states.value.filter(state => state.type === 'account'))
/**
 * The kinds that can be made here: switching needs an on/off value, setting any value, submitting a form of the
 * island, sending to a published form a text value for its outcome, searching a list of search results, a route,
 * playing one of the tree's animations that an action plays (C7), copying a text (always: what it copies is a formula).
 */
const kindItems = computed(() => ([
  ...(states.value.some(state => state.type === 'boolean') ? ['toggleState' as const] : []),
  ...(states.value.some(state => state.type !== 'answer' && state.type !== 'account' && state.type !== 'socket') ? ['setState' as const] : []),
  'navigate',
  ...(forms.value.length ? ['submitForm' as const] : []),
  ...(props.data.forms.length && textStates.value.length ? ['sendForm' as const] : []),
  ...(resultStates.value.length ? ['searchSite' as const] : []),
  ...(props.data.routes.length ? ['callRoute' as const] : []),
  ...(props.animations?.length ? ['playInteraction' as const] : []),
  'copyText',
  ...(textStates.value.length ? ['account' as const] : [])
] satisfies Kind[]).map(kind => ({ label: t(`website.data.actions.${kind}`), value: kind })))
const path = (root: string, ...keys: string[]) => ({ type: 'path', root, keys }) as Expression

function startOf(kind: Kind): Action {
  switch (kind) {
    case 'toggleState': return { action: 'toggleState', state: states.value.find(state => state.type === 'boolean')!.name }
    case 'setState': {
      const state = states.value.find(declared => declared.type !== 'answer' && declared.type !== 'account' && declared.type !== 'socket')!
      return { action: 'setState', state: state.name, value: path('state', state.name) }
    }
    case 'navigate': return { action: 'navigate', to: { kind: 'literal', value: '/' } }
    case 'submitForm': return { action: 'submitForm', form: forms.value[0]! }
    case 'sendForm': return { action: 'sendForm', to: props.data.forms[0]!.id, status: textStates.value[0]!.name }
    case 'searchSite': {
      const query = textStates.value[0]
      return { action: 'searchSite', query: query ? path('state', query.name) : { type: 'literal', value: '' } as Expression, results: resultStates.value[0]!.name }
    }
    case 'callRoute': {
      const route = props.data.routes[0]!
      return { action: 'callRoute', plugin: route.plugin, method: route.method, route: route.path }
    }
    case 'playInteraction': return { action: 'playInteraction', interaction: props.animations![0]!.id }
    case 'copyText': {
      const text = textStates.value[0]
      return { action: 'copyText', text: text ? path('state', text.name) : { type: 'literal', value: '' } as Expression }
    }
    case 'account': {
      const user = accountStates.value[0]
      return { action: 'account', step: 'session', status: textStates.value[0]!.name, ...(user ? { user: user.name } : {}) }
    }
  }
}
const animationItems = computed(() => props.animations?.map((animation: { id: string, label: string }) => ({ label: animation.label, value: animation.id })) ?? [])
function addAction(on: EventName, kind: Kind) {
  setActions(on, [...actionsOf(on), startOf(kind)])
}

// ─── the fields of each kind ────────────────────────────────────────────────────────────────────

const stateItems = (onlyOnOff: boolean) => states.value.filter(state => state.type !== 'answer' && state.type !== 'account' && state.type !== 'socket' && (!onlyOnOff || state.type === 'boolean')).map(state => ({ label: `state.${state.name}`, value: state.name }))
const placeOfState = (name: string) => {
  const state = states.value.find(declared => declared.name === name)
  // As the tree's check: a route's answer and who is signed in are data (setState changes neither).
  const expected = state?.type === 'answer' || state?.type === 'account' || state?.type === 'socket' ? 'data' : state?.type ?? 'text'
  return { expected, scope: scope.value, ...(state ? { type: stateType(state) } : {}) } as const
}
const formItems = computed(() => props.data.forms.map((form: { id: string, title: string }) => ({ label: form.title || form.id, value: form.id })))
const namesOf = (list: readonly { name: string }[]) => list.map(state => ({ label: `state.${state.name}`, value: state.name }))
const routeItems = computed(() => props.data.routes.map((route: Route) => ({ label: `${route.plugin}: ${route.method} ${route.path}`, value: routeKey(route) })))
function setRoute(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, key: string) {
  const route = props.data.routes.find((candidate: Route) => routeKey(candidate) === key)
  if (!route) return
  // Its answer state keeps another route's answer: it is left out with the route.
  const { result: _result, ...rest } = action
  replaceAction(on, index, { ...rest, plugin: route.plugin, method: route.method, route: route.path })
}
/** A route call's field sent in its body or its address (`part`), set or (without a value) left out. */
function setField(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, part: 'body' | 'query', name: string, value: Expression | undefined) {
  const fields = { ...action[part] }
  if (value) fields[name] = value
  else delete fields[name]
  const rest = { ...action }
  delete rest[part]
  replaceAction(on, index, Object.keys(fields).length ? { ...rest, [part]: fields } : rest)
}
/** Whether a route call sends a form: none (`''`), the one its element is on or in (`here`), or one by its id. */
const sendsOf = (action: Extract<Action, { action: 'callRoute' }>) => (action.form === true ? 'here' : action.form ?? '')
const sendsItems = computed(() => withNone(t('website.data.sendsNoForm'), [
  { label: t('website.data.sendsThisForm'), value: 'here' },
  ...forms.value.map((form: string) => ({ label: t('website.data.sendsFormNamed', { form }), value: form }))
]))
function setSends(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, sends: string) {
  const { form: _form, ...rest } = action
  replaceAction(on, index, sends ? { ...rest, form: sends === 'here' ? true : sends } : rest)
}

// ─── the account action ──────────────────────────────────────────────────────────────────────────

const stepItems = computed(() => ACCOUNT_STEPS.map(step => ({ label: t(`website.data.accountSteps.${step}`), value: step })))
/** A step that sends no form drops the form it named. */
function setStep(on: EventName, index: number, action: Extract<Action, { action: 'account' }>, step: AccountStep) {
  const { form: _form, ...rest } = action
  replaceAction(on, index, ACCOUNT_FIELDS[step] && action.form !== undefined ? { ...rest, step, form: action.form } : { ...rest, step })
}
/** The form a step sends: the one its element is on or in (`''`), or one of the island's by its id. */
const accountFormItems = computed(() => withNone(t('website.data.sendsThisForm'), forms.value.map((form: string) => ({ label: t('website.data.sendsFormNamed', { form }), value: form }))))
function setAccountPart(on: EventName, index: number, action: Extract<Action, { action: 'account' }>, part: 'user' | 'form', value: string) {
  const rest = { ...action }
  delete rest[part]
  replaceAction(on, index, value ? { ...rest, [part]: value } : rest)
}

/** A route call's answer state or status state (`part`), set or (empty) left out. */
function setKept(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, part: 'result' | 'status', name: string) {
  const rest = { ...action }
  delete rest[part]
  replaceAction(on, index, name ? { ...rest, [part]: name } : rest)
}
/** Whether a call that changes something sends an idempotency key, so trying again never does it twice. */
function setOnce(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, once: boolean) {
  const { idempotent: _idempotent, ...rest } = action
  replaceAction(on, index, once ? { ...rest, idempotent: true } : rest)
}
/** Whether a GET call asks again every few seconds while a condition holds (`null` stops it), and how often. */
function setRepeat(on: EventName, index: number, action: Extract<Action, { action: 'callRoute' }>, repeat: { every: number, while: Expression, realtime?: true } | null) {
  const { repeat: _repeat, ...rest } = action
  replaceAction(on, index, repeat ? { ...rest, repeat } : rest)
}
const newField = ref<Record<string, string>>({})

// ─── the formula bars, for the data picker ──────────────────────────────────────────────────────

type Bar = InstanceType<typeof FormulaBar>
const bars = new Map<string, Bar>()
const lastBar = ref<string | null>(null)
const remember = (key: string) => (bar: unknown) => {
  if (bar) bars.set(key, bar as Bar)
  else bars.delete(key)
}
/** Puts `path` into the formula used last here; false when none was. */
function insert(path: string): boolean {
  const bar = lastBar.value ? bars.get(lastBar.value) : undefined
  if (!bar) return false
  void bar.insert(path)
  return true
}
defineExpose({ insert, entries })
const keyItems = computed(() => withNone(t('website.data.anyKey'), EVENT_KEYS.map(key => ({ label: key === ' ' ? t('website.data.space') : key, value: key }))))
const navigateMode = (action: Extract<Action, { action: 'navigate' }>) => (isBinding(action.to) ? 'data' : 'fixed')
const modeItems = computed(() => [{ label: t('website.data.fixed'), value: 'fixed' }, { label: t('website.data.fromData'), value: 'data' }])
</script>

<template>
  <section class="flex flex-col gap-4" data-testid="website-actions">
    <h3 class="text-sm font-medium">
      {{ t('website.data.actionsTitle') }}
    </h3>
    <div v-for="on in events" :key="on" class="flex flex-col gap-2" :data-testid="`website-event-${on}`">
      <div class="flex items-center gap-2">
        <h4 class="flex-1 text-xs font-medium tracking-wide text-muted uppercase">
          {{ t(`website.data.events.${on}`) }}
        </h4>
        <USelect
          v-if="on === 'keydown' && actionsOf(on).length"
          :model-value="toSelect(handlerOf(on)?.key)"
          :items="keyItems"
          :aria-label="t('website.data.whichKey')"
          :disabled="!editable"
          size="xs"
          class="w-28"
          @update:model-value="(key: string) => setActions(on, actionsOf(on), (fromSelect(key) || undefined) as EventKey | undefined)"
        />
      </div>
      <div v-for="(action, index) in actionsOf(on)" :key="index" class="flex flex-col gap-2 rounded-md p-2 ring ring-default" :data-testid="`website-action-${on}-${index}`">
        <div class="flex items-center gap-1">
          <span class="flex-1 text-sm font-medium">{{ t(`website.data.actions.${action.action}`) }}</span>
          <UButton icon="i-lucide-arrow-up" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.moveUp')" :title="t('website.data.moveUp')" :disabled="!editable || Number(index) === 0" @click="moveAction(on, Number(index), -1)" />
          <UButton icon="i-lucide-arrow-down" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.moveDown')" :title="t('website.data.moveDown')" :disabled="!editable || Number(index) === actionsOf(on).length - 1" @click="moveAction(on, Number(index), 1)" />
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.removeAction')" :title="t('website.data.removeAction')" :disabled="!editable" @click="removeAction(on, Number(index))" />
        </div>

        <template v-if="action.action === 'toggleState' || action.action === 'setState'">
          <USelect
            :model-value="action.state"
            :items="stateItems(action.action === 'toggleState')"
            :aria-label="t('website.data.whichState')"
            :disabled="!editable"
            size="sm"
            class="w-full"
            @update:model-value="(state: string) => replaceAction(on, Number(index), action.action === 'setState' ? { ...action, state, value: path('state', state) } : { ...action, state })"
          />
          <FormulaBar
            v-if="action.action === 'setState'"
            :ref="remember(`${on}-${index}`)"
            :expression="action.value"
            @focusin="lastBar = `${on}-${index}`"
            :place="placeOfState(action.state)"
            :checker="checker"
            :entries="entries"
            :values="values"
            :locale="locale"
            :label="t('website.data.newValue')"
            :editable="editable"
            @commit="(value: Expression) => replaceAction(on, Number(index), { ...action, value })"
          />
        </template>

        <template v-else-if="action.action === 'navigate'">
          <URadioGroup
            :model-value="navigateMode(action)"
            :items="modeItems"
            orientation="horizontal"
            :disabled="!editable"
            @update:model-value="(mode: string) => replaceAction(on, Number(index), { ...action, to: mode === 'data' ? { kind: 'binding', expression: { type: 'literal', value: '/' } as Expression } : { kind: 'literal', value: '/' } })"
          />
          <UInput
            v-if="action.to.kind === 'literal'"
            :model-value="action.to.value"
            :aria-label="t('website.data.address')"
            :disabled="!editable"
            size="sm"
            class="w-full"
            @change="(event: Event) => replaceAction(on, Number(index), { ...action, to: { kind: 'literal', value: (event.target as HTMLInputElement).value.trim() } })"
          />
          <FormulaBar
            v-else
            :ref="remember(`${on}-${index}`)"
            :expression="action.to.expression"
            @focusin="lastBar = `${on}-${index}`"
            :place="{ expected: 'url', scope, required: true, schemes: LINK_SCHEMES }"
            :checker="checker"
            :entries="entries"
            :values="values"
            :locale="locale"
            :label="t('website.data.address')"
            :editable="editable"
            @commit="(expression: Expression) => replaceAction(on, Number(index), { ...action, to: { kind: 'binding', expression } })"
          />
        </template>

        <USelect
          v-else-if="action.action === 'submitForm'"
          :model-value="action.form"
          :items="forms.map((form: string) => ({ label: `#${form}`, value: form }))"
          :aria-label="t('website.data.whichForm')"
          :disabled="!editable"
          size="sm"
          class="w-full"
          @update:model-value="(form: string) => replaceAction(on, Number(index), { ...action, form })"
        />

        <template v-else-if="action.action === 'sendForm'">
          <p class="text-xs text-muted">
            {{ t('website.data.sendFormHelp') }}
          </p>
          <USelect
            :model-value="action.to"
            :items="formItems"
            :aria-label="t('website.data.whichPublishedForm')"
            :disabled="!editable"
            size="sm"
            class="w-full"
            @update:model-value="(to: string) => replaceAction(on, Number(index), { ...action, to })"
          />
          <UFormField :label="t('website.data.formStatus')" :help="t('website.data.formStatusHelp')">
            <USelect
              :model-value="action.status"
              :items="namesOf(textStates)"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(status: string) => replaceAction(on, Number(index), { ...action, status })"
            />
          </UFormField>
        </template>

        <p v-else-if="action.action === 'listenSocket'" class="text-xs text-muted">
          {{ t('website.data.socketListens', { path: action.path, plugin: action.plugin, state: action.socket, count: action.then?.length ?? 0 }) }}
          {{ t('website.data.socketCodeOnly') }}
        </p>
        <p v-else-if="action.action === 'sendSocket'" class="text-xs text-muted">
          {{ t('website.data.socketSends', { type: action.type, state: action.socket }) }}
          {{ t('website.data.socketCodeOnly') }}
        </p>
        <template v-else-if="action.action === 'account'">
          <p class="text-xs text-muted">
            {{ t('website.data.accountHelp') }}
          </p>
          <USelect
            :model-value="action.step"
            :items="stepItems"
            :aria-label="t('website.data.accountStep')"
            :disabled="!editable"
            size="sm"
            class="w-full"
            @update:model-value="(step: AccountStep) => setStep(on, Number(index), action, step)"
          />
          <p v-if="ACCOUNT_FIELDS[action.step]" class="text-xs text-muted">
            {{ t('website.data.accountFields', { fields: ACCOUNT_FIELDS[action.step]!.join(', ') }) }}
          </p>
          <UFormField v-if="ACCOUNT_FIELDS[action.step] && forms.length" :label="t('website.data.accountForm')">
            <USelect
              :model-value="toSelect(action.form)"
              :items="accountFormItems"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(form: string) => setAccountPart(on, Number(index), action, 'form', fromSelect(form))"
            />
          </UFormField>
          <UFormField :label="t('website.data.accountStatus')" :help="t('website.data.accountStatusHelp')">
            <USelect
              :model-value="action.status"
              :items="namesOf(textStates)"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(status: string) => replaceAction(on, Number(index), { ...action, status })"
            />
          </UFormField>
          <UFormField :label="t('website.data.accountUser')" :help="t('website.data.accountUserHelp')">
            <USelect
              :model-value="toSelect(action.user)"
              :items="withNone(t('website.data.accountNoUser'), namesOf(accountStates))"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(user: string) => setAccountPart(on, Number(index), action, 'user', fromSelect(user))"
            />
          </UFormField>
        </template>

        <USelect
          v-else-if="action.action === 'playInteraction'"
          :model-value="action.interaction"
          :items="animationItems"
          :aria-label="t('website.data.whichAnimation')"
          :disabled="!editable"
          size="sm"
          class="w-full"
          @update:model-value="(interaction: string) => replaceAction(on, Number(index), { ...action, interaction })"
        />

        <template v-else-if="action.action === 'copyText'">
          <FormulaBar
            :ref="remember(`${on}-${index}`)"
            :expression="action.text"
            @focusin="lastBar = `${on}-${index}`"
            :place="{ expected: 'text', scope }"
            :checker="checker"
            :entries="entries"
            :values="values"
            :locale="locale"
            :label="t('website.data.copyWhat')"
            :editable="editable"
            @commit="(text: Expression) => replaceAction(on, Number(index), { ...action, text })"
          />
          <UFormField :label="t('website.data.copyStatus')" :help="t('website.data.copyStatusHelp')">
            <USelect
              :model-value="toSelect(action.status)"
              :items="withNone(t('website.data.copyNoStatus'), namesOf(textStates))"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(status: string) => replaceAction(on, Number(index), { action: 'copyText', text: action.text, ...(fromSelect(status) ? { status: fromSelect(status) } : {}) })"
            />
          </UFormField>
        </template>

        <template v-else-if="action.action === 'searchSite'">
          <FormulaBar
            :ref="remember(`${on}-${index}`)"
            :expression="action.query"
            @focusin="lastBar = `${on}-${index}`"
            :place="{ expected: 'text', scope }"
            :checker="checker"
            :entries="entries"
            :values="values"
            :locale="locale"
            :label="t('website.data.searchFor')"
            :editable="editable"
            @commit="(query: Expression) => replaceAction(on, Number(index), { ...action, query })"
          />
          <UFormField :label="t('website.data.searchResults')" :help="t('website.data.searchResultsHelp')">
            <USelect
              :model-value="action.results"
              :items="namesOf(resultStates)"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(results: string) => replaceAction(on, Number(index), { ...action, results })"
            />
          </UFormField>
        </template>

        <template v-else-if="action.action === 'callRoute'">
          <USelect
            :model-value="routeItems.find((item: { value: string }) => item.value.startsWith(`${action.plugin} ${action.method} `))?.value"
            :items="routeItems"
            :aria-label="t('website.data.whichRoute')"
            :disabled="!editable"
            size="sm"
            class="w-full"
            @update:model-value="(key: string) => setRoute(on, Number(index), action, key)"
          />
          <UFormField :label="t('website.data.routePath')" :help="t('website.data.routePathHelp')">
            <UInput
              :model-value="action.route"
              :disabled="!editable"
              size="sm"
              class="w-full font-mono"
              @change="(event: Event) => replaceAction(on, Number(index), { ...action, route: (event.target as HTMLInputElement).value.trim() })"
            />
          </UFormField>
          <template v-for="part in (['query', 'body'] as const)" :key="part">
            <FormulaBar
              v-for="(value, name) in action[part] ?? {}"
              :key="`${part}-${name}`"
              :ref="remember(`${on}-${index}-${part}-${name}`)"
              @focusin="lastBar = `${on}-${index}-${part}-${name}`"
              :expression="value"
              :place="{ expected: 'data', scope }"
              :checker="checker"
              :entries="entries"
              :values="values"
              :locale="locale"
              :label="t(part === 'query' ? 'website.data.sendsInAddress' : 'website.data.sends', { name })"
              :editable="editable"
              @commit="(expression: Expression) => setField(on, Number(index), action, part, String(name), expression)"
            />
            <div v-if="editable" class="flex items-center gap-2">
              <UInput v-model="newField[`${on}-${index}-${part}`]" :aria-label="t(`website.data.fieldName.${part}`)" :placeholder="t(`website.data.fieldName.${part}`)" size="sm" class="min-w-0 flex-1 font-mono" />
              <UButton
                :label="t(`website.data.addField.${part}`)"
                size="sm"
                color="neutral"
                variant="outline"
                :disabled="!/^[A-Za-z_]\w{0,63}$/.test(newField[`${on}-${index}-${part}`] ?? '')"
                @click="setField(on, Number(index), action, part, newField[`${on}-${index}-${part}`]!, { type: 'literal', value: '' } as Expression); newField[`${on}-${index}-${part}`] = ''"
              />
            </div>
          </template>
          <UFormField v-if="action.method !== 'GET' && action.method !== 'DELETE'" :label="t('website.data.sendsForm')" :help="t('website.data.sendsFormHelp')">
            <USelect
              :model-value="toSelect(sendsOf(action))"
              :items="sendsItems"
              :disabled="!editable"
              size="sm"
              class="w-full"
              @update:model-value="(sends: string) => setSends(on, Number(index), action, fromSelect(sends))"
            />
          </UFormField>
          <UFormField :label="t('website.data.keepsAnswer')" :help="answerStates(action).length ? t('website.data.keepsAnswerHelp') : t('website.data.noAnswerState')">
            <USelect
              :model-value="toSelect(action.result)"
              :items="withNone(t('website.data.nowhere'), namesOf(answerStates(action)))"
              :disabled="!editable || !answerStates(action).length"
              size="sm"
              class="w-full"
              :data-testid="`website-route-result-${on}-${index}`"
              @update:model-value="(name: string) => setKept(on, Number(index), action, 'result', fromSelect(name))"
            />
          </UFormField>
          <UFormField :label="t('website.data.callStatus')" :help="t('website.data.callStatusHelp')">
            <USelect
              :model-value="toSelect(action.status)"
              :items="withNone(t('website.data.nowhere'), namesOf(textStates))"
              :disabled="!editable || !textStates.length"
              size="sm"
              class="w-full"
              @update:model-value="(name: string) => setKept(on, Number(index), action, 'status', fromSelect(name))"
            />
          </UFormField>
          <USwitch
            v-if="action.method !== 'GET'"
            :model-value="action.idempotent === true"
            :label="t('website.data.once')"
            :description="t('website.data.onceHelp')"
            :disabled="!editable"
            @update:model-value="(once: boolean) => setOnce(on, Number(index), action, once)"
          />
          <template v-else>
            <USwitch
              :model-value="!!action.repeat"
              :label="t('website.data.repeat')"
              :description="t('website.data.repeatHelp')"
              :disabled="!editable"
              @update:model-value="(repeat: boolean) => setRepeat(on, Number(index), action, repeat ? { every: 3, while: { type: 'literal', value: false } as Expression } : null)"
            />
            <template v-if="action.repeat">
              <UFormField :label="t('website.data.repeatEvery')">
                <UInput
                  :model-value="String(action.repeat.every)"
                  type="number"
                  min="2"
                  max="60"
                  :disabled="!editable"
                  size="sm"
                  class="w-24"
                  @change="(event: Event) => setRepeat(on, Number(index), action, { ...action.repeat!, every: Math.min(60, Math.max(2, Math.round(Number((event.target as HTMLInputElement).value) || 3))) })"
                />
              </UFormField>
              <FormulaBar
                :ref="remember(`${on}-${index}-repeat`)"
                @focusin="lastBar = `${on}-${index}-repeat`"
                :expression="action.repeat.while"
                :place="{ expected: 'boolean', scope }"
                :checker="checker"
                :entries="entries"
                :values="values"
                :locale="locale"
                :label="t('website.data.repeatWhile')"
                :editable="editable"
                @commit="(expression: Expression) => setRepeat(on, Number(index), action, { ...action.repeat!, while: expression })"
              />
              <USwitch
                :model-value="action.repeat.realtime === true"
                :label="t('website.data.repeatRealtime')"
                :description="t('website.data.repeatRealtimeHelp')"
                :disabled="!editable"
                @update:model-value="(realtime: boolean) => { const { realtime: _realtime, ...rest } = action.repeat!; setRepeat(on, Number(index), action, realtime ? { ...rest, realtime: true } : rest) }"
              />
            </template>
          </template>
        </template>
      </div>
      <USelect
        v-if="editable"
        :model-value="undefined"
        :items="kindItems"
        :placeholder="t('website.data.addAction')"
        :aria-label="t('website.data.addActionTo', { event: t(`website.data.events.${on}`) })"
        size="sm"
        class="w-full"
        :data-testid="`website-add-action-${on}`"
        @update:model-value="(kind: Kind) => addAction(on, kind)"
      />
    </div>
  </section>
</template>
