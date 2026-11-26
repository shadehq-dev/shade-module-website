<script setup lang="ts">
import { isBinding, MEDIA_SCHEMES, type Expression, type ExpressionPlace, type ListName, type NodePatch, type NodeTree, type SourceLiteral, type TreeNode, type Value, type Binding } from '@shadestack/tree'
import type { AttributeSpec } from '@shadestack/tree/html'
import type { LibraryEntry } from '../shared/components'
import type { EditorData } from '../shared/data'
import { attributeType, checkerFor, clientIslandOf, dataTree, firstState, islandScope, scopeAt, scopeInside, type LiveValues } from './bindings'
import { attributesOf } from './editor'
import ActionsEditor from './ActionsEditor.vue'
import DataPicker from './DataPicker.vue'
import FormulaBar from './FormulaBar.vue'
import IslandState from './IslandState.vue'
import SourceSettings from './SourceSettings.vue'

/**
 * The Data tab (editor plan C4): what the selected node reads.
 * - A text shows fixed words or data (a formula: `post.title`, `formatDate(post.date)`);
 * - an element's attributes that may be bound (a link's address, an image, a title) are fixed or data;
 * - an If shows what it holds when its condition holds, and may show something otherwise;
 * - an Each repeats what it holds for each item of a data source, with the source's settings (sort, how many, a
 *   filter), the name its item is read by, what tells items apart, and what shows when there are none.
 * A component used here (C5) takes each property's value from data, as its type allows; in a component's own tree
 * formulas read its properties (`props.title`, `kind: component`).
 * An island (C4b) is a part shown per visitor (it may read the signed-in visitor) or a part that responds in the
 * browser (it keeps values, `IslandState`); an element inside one of those answers clicks, typing and the like with
 * actions (`ActionsEditor`).
 * Formulas are typed in the `fx` bar or picked from the data picker, which shows what may be read here with its value
 * now. Each change is one step of the editor's history (`change`); adding or dropping an Otherwise or a "none" list
 * is the editor's (`list`), as it adds or removes nodes. `focus` names an attribute to start at (the settings' bind
 * button).
 */
const props = defineProps<{
  node: TreeNode
  tree: NodeTree
  data: EditorData
  values: LiveValues
  locale: string
  defaultLocale: string
  editable: boolean
  focus?: string | null
  /** The collection the page is the item template of: then `entry` is each of its items (decision website:0001). */
  template?: string | null
  /** Whose tree it is: a page's, or a component's own (C5), whose formulas read `props`. */
  kind?: 'page' | 'component'
  /** The library's components by name, for a component used here. */
  components?: Record<string, LibraryEntry>
  /** The tree's animations an island's action may play (C7). */
  animations?: readonly { id: string, label: string }[]
}>()
const emit = defineEmits<{ change: [patch: NodePatch], list: [list: ListName, on: boolean] }>()
const { t, te } = useI18n()

const checker = computed(() => checkerFor(props.data))
const scope = computed(() => scopeAt(props.tree, props.node.id, props.kind, props.data.routes))
/** Inside an Each (its key, and what it reads in the picker) its item is in scope; inside an island, its visitor or state. */
const inner = computed(() => (props.node.type === 'each' ? scopeInside(props.node, scope.value) : props.node.type === 'island' ? islandScope(props.node, scope.value, props.data.routes) : scope.value))
/** The client island the node is (or stands in), whose first values the formulas show. */
const clientIsland = computed(() => (props.node.type === 'island' && props.node.render === 'client' ? props.node : clientIslandOf(props.tree, props.node.id)))
const values = computed<LiveValues>(() => ({ ...props.values, state: firstState(clientIsland.value) }))
const entries = computed(() => dataTree(inner.value, props.data, values.value))
/** What the picker lists: an action's names (with `event`) after an action's formula was used, else the node's. */
const pickerEntries = computed(() => (lastBar.value === 'actions' && actions.value ? actions.value.entries : entries.value))

const binding = (expression: Expression) => ({ kind: 'binding' as const, expression })
const boundExpression = (value: unknown): Expression | null =>
  value && typeof value === 'object' && isBinding(value as Value<unknown>) ? (value as Binding).expression : null

// ─── the formula bars, and the picker that fills the last one used ──────────────────────────────

type Bar = InstanceType<typeof FormulaBar>
const bars = new Map<string, Bar>()
const lastBar = ref<string | null>(null)
const remember = (key: string) => (bar: unknown) => {
  if (bar) bars.set(key, bar as Bar)
  else bars.delete(key)
}
const actions = useTemplateRef<InstanceType<typeof ActionsEditor>>('actions')
function pick(path: string) {
  if (lastBar.value === 'actions' && actions.value?.insert(path)) return
  const key = lastBar.value && bars.has(lastBar.value) ? lastBar.value : bars.keys().next().value
  if (key) void bars.get(key)?.insert(path)
}

/** Fields set to "data" here that have no formula yet. */
const choosingData = ref<Set<string>>(new Set())
watch(() => props.node.id, () => {
  choosingData.value = new Set(props.focus ? [props.focus] : [])
}, { immediate: true })
onMounted(async () => {
  if (!props.focus) return
  await nextTick()
  bars.get(props.focus)?.focus()
})

const modeItems = computed(() => [{ label: t('website.data.fixed'), value: 'fixed' }, { label: t('website.data.fromData'), value: 'data' }])

// ─── a text ──────────────────────────────────────────────────────────────────────────────────────

const textBound = computed(() => (props.node.type === 'text' ? boundExpression(props.node.value) : null))
const textMode = computed(() => (textBound.value || choosingData.value.has('value') ? 'data' : 'fixed'))

function setTextMode(mode: string) {
  if (mode === 'data') choosingData.value = new Set([...choosingData.value, 'value'])
  else if (textBound.value) emit('change', { value: { kind: 'literal', value: { [props.defaultLocale]: '' } } } as NodePatch)
  else choosingData.value = new Set([...choosingData.value].filter(key => key !== 'value'))
}

// ─── an element's attributes ─────────────────────────────────────────────────────────────────────

const attributeName = (name: string) => (te(`website.editor.attributes.${name}`) ? t(`website.editor.attributes.${name}`) : name)
const bindable = computed(() => (props.node.type === 'element' ? attributesOf(props.node.tag).filter(([, spec]) => attributeType(spec)) : []))
const attributeValue = (name: string) => (props.node.type === 'element' ? props.node.attributes?.[name] : undefined)
const attributeMode = (name: string) => (boundExpression(attributeValue(name)) || choosingData.value.has(name) ? 'data' : 'fixed')
const attributePlace = (spec: AttributeSpec): ExpressionPlace => ({ expected: attributeType(spec)!, scope: scope.value, ...(spec.kind === 'url' ? { schemes: spec.schemes } : spec.kind === 'media' ? { schemes: MEDIA_SCHEMES } : {}) })

function withAttribute(name: string, value: unknown): NodePatch {
  const current = { ...(props.node.type === 'element' ? props.node.attributes ?? {} : {}) }
  if (value === undefined) delete current[name]
  else current[name] = value as never
  return { attributes: current } as NodePatch
}

/** The attributes that come from data (or are being given a formula), each shown with its formula bar. */
const boundAttributes = computed(() => bindable.value.filter(([name]) => attributeMode(name) === 'data'))
/** The others, offered by **Add a value from data**. */
const attributeChoices = computed(() => [bindable.value.filter(([name]) => attributeMode(name) !== 'data').map(([name]) => ({ label: attributeName(name), onSelect: () => setAttributeMode(name, 'data') }))])

function setAttributeMode(name: string, mode: string) {
  if (mode === 'data') choosingData.value = new Set([...choosingData.value, name])
  else {
    choosingData.value = new Set([...choosingData.value].filter(key => key !== name))
    // Back to fixed: the attribute is left unset, to be filled in the settings.
    if (boundExpression(attributeValue(name))) emit('change', withAttribute(name, undefined))
  }
}

// ─── a component used here ───────────────────────────────────────────────────────────────────────

/** What a component property's binding must give, as the save checks it; null for one only set as it is. */
const PROPERTY_PLACES: Record<string, ExpressionPlace['expected'] | null> = { text: 'text', richtext: 'richtext', number: 'number', toggle: 'boolean', choice: 'text', link: 'link', image: 'image', source: null, class: null }
const instance = computed(() => (props.node.type === 'component' ? props.node : null))
const library = computed(() => (instance.value ? props.components?.[instance.value.component] : undefined))
type LibraryProperty = LibraryEntry['props'][string]
const bindableProps = computed(() => (Object.entries(library.value?.props ?? {}) as [string, LibraryProperty][]).filter(([, property]) => PROPERTY_PLACES[property.type]))
const propValue = (name: string) => instance.value?.props?.[name]
const propMode = (name: string) => (boundExpression(propValue(name)) || choosingData.value.has(name) ? 'data' : 'fixed')

function withProp(name: string, value: unknown): NodePatch {
  const current = { ...instance.value?.props }
  if (value === undefined) delete current[name]
  else current[name] = value as never
  return { props: current } as NodePatch
}

const boundProps = computed(() => bindableProps.value.filter(([name]) => propMode(name) === 'data'))
const propChoices = computed(() => [bindableProps.value.filter(([name]) => propMode(name) !== 'data').map(([name, property]) => ({ label: property.label, onSelect: () => setPropMode(name, 'data') }))])

function setPropMode(name: string, mode: string) {
  if (mode === 'data') choosingData.value = new Set([...choosingData.value, name])
  else {
    choosingData.value = new Set([...choosingData.value].filter(key => key !== name))
    // Back to fixed: the property is left to the component's default, to be filled in the settings.
    if (boundExpression(propValue(name))) emit('change', withProp(name, undefined))
  }
}

// ─── an If ───────────────────────────────────────────────────────────────────────────────────────

const condition = computed(() => (props.node.type === 'if' ? boundExpression(props.node.condition) : null))
const hasList = (list: ListName) => (props.node.type === 'if' ? list === 'else' && !!props.node.else?.length : props.node.type === 'each' ? list === 'empty' && !!props.node.empty?.length : false)

// ─── an Each ─────────────────────────────────────────────────────────────────────────────────────

const each = computed(() => (props.node.type === 'each' ? props.node : null))
const source = computed(() => (each.value?.source.kind === 'literal' ? each.value.source.value : null))
const setSource = (value: SourceLiteral) => emit('change', { source: { kind: 'literal', value } } as NodePatch)

const itemName = ref('')
watch(() => each.value?.item, (item) => {
  itemName.value = item ?? ''
}, { immediate: true })
function commitItemName() {
  const name = itemName.value.trim()
  if (name && name !== each.value?.item) emit('change', { item: name } as NodePatch)
  else itemName.value = each.value?.item ?? ''
}
</script>

<template>
  <div class="flex flex-col gap-5 p-4" data-testid="website-data-panel">
    <p v-if="template" class="rounded-md bg-elevated p-2 text-xs text-toned" data-testid="website-data-template">
      {{ t('website.data.templateNote', { collection: template }) }}
    </p>
    <!-- A text: fixed words, or data. -->
    <template v-if="node.type === 'text'">
      <UFormField :label="t('website.data.shows')">
        <URadioGroup :model-value="textMode" :items="modeItems" orientation="horizontal" :disabled="!editable" @update:model-value="(mode: string) => setTextMode(mode)" />
      </UFormField>
      <FormulaBar
        v-if="textMode === 'data'"
        :ref="remember('value')"
        :expression="textBound"
        :place="{ expected: 'content', scope }"
        :checker="checker"
        :entries="entries"
        :values="values"
        :locale="locale"
        :label="t('website.data.formula')"
        :editable="editable"
        @focusin="lastBar = 'value'"
        @commit="(expression: Expression) => emit('change', { value: binding(expression) } as NodePatch)"
      />
      <p v-else class="text-sm text-muted">
        {{ t('website.data.fixedHelp') }}
      </p>
    </template>

    <!-- An element: the attributes that may come from data. -->
    <template v-else-if="node.type === 'element'">
      <p v-if="!bindable.length" class="text-sm text-muted">
        {{ t('website.data.nothingToBind') }}
      </p>
      <p v-else-if="!boundAttributes.length" class="text-sm text-muted">
        {{ t('website.data.noneBound') }}
      </p>
      <!-- Only what comes from data, each with its formula; the rest is fixed, in the settings. -->
      <div v-for="[name, spec] in boundAttributes" :key="name" class="flex flex-col gap-1" :data-testid="`website-data-attribute-${name}`">
        <div class="flex items-center justify-between gap-2">
          <span class="text-sm font-medium">{{ attributeName(name) }}</span>
          <UButton v-if="editable" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.unbind', { name: attributeName(name) })" :title="t('website.data.unbind', { name: attributeName(name) })" @click="setAttributeMode(name, 'fixed')" />
        </div>
        <FormulaBar
          :ref="remember(name)"
          :expression="boundExpression(attributeValue(name))"
          :place="attributePlace(spec)"
          :checker="checker"
          :entries="entries"
          :values="values"
          :locale="locale"
          :label="t('website.data.formulaFor', { name: attributeName(name) })"
          :editable="editable"
          @focusin="lastBar = name"
          @commit="(expression: Expression) => emit('change', withAttribute(name, binding(expression)))"
        />
      </div>
      <UDropdownMenu v-if="editable && attributeChoices[0]!.length" :items="attributeChoices">
        <UButton icon="i-lucide-plus" :label="t('website.data.addBinding')" color="neutral" variant="outline" size="sm" class="self-start" data-testid="website-data-add" />
      </UDropdownMenu>
    </template>

    <!-- A component used here: its properties from data. -->
    <template v-else-if="instance">
      <p v-if="!bindableProps.length" class="text-sm text-muted">
        {{ t('website.data.nothingToBind') }}
      </p>
      <p v-else-if="!boundProps.length" class="text-sm text-muted">
        {{ t('website.data.noneBound') }}
      </p>
      <div v-for="[name, property] in boundProps" :key="name" class="flex flex-col gap-1" :data-testid="`website-data-prop-${name}`">
        <div class="flex items-center justify-between gap-2">
          <span class="text-sm font-medium">{{ property.label }}</span>
          <UButton v-if="editable" icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.unbind', { name: property.label })" :title="t('website.data.unbind', { name: property.label })" @click="setPropMode(name, 'fixed')" />
        </div>
        <FormulaBar
          :ref="remember(name)"
          :expression="boundExpression(propValue(name))"
          :place="{ expected: PROPERTY_PLACES[property.type]!, scope }"
          :checker="checker"
          :entries="entries"
          :values="values"
          :locale="locale"
          :label="t('website.data.formulaFor', { name: property.label })"
          :editable="editable"
          @focusin="lastBar = name"
          @commit="(expression: Expression) => emit('change', withProp(name, binding(expression)))"
        />
      </div>
      <UDropdownMenu v-if="editable && propChoices[0]!.length" :items="propChoices">
        <UButton icon="i-lucide-plus" :label="t('website.data.addBinding')" color="neutral" variant="outline" size="sm" class="self-start" data-testid="website-data-add" />
      </UDropdownMenu>
    </template>

    <!-- An island: per visitor, or responding in the browser with the values it keeps. -->
    <template v-else-if="node.type === 'island'">
      <p class="text-sm text-muted">
        {{ node.render === 'server' ? t('website.data.serverIslandHelp') : t('website.data.clientIslandHelp') }}
      </p>
      <IslandState v-if="node.render === 'client'" :island="node" :routes="data.routes" :editable="editable" @change="(state: unknown) => emit('change', { state } as NodePatch)" />
    </template>

    <!-- An If: its condition, and what shows otherwise. -->
    <template v-else-if="node.type === 'if'">
      <p class="text-sm text-muted">
        {{ t('website.data.ifHelp') }}
      </p>
      <FormulaBar
        :ref="remember('condition')"
        :expression="condition"
        :place="{ expected: 'boolean', scope }"
        :checker="checker"
        :entries="entries"
        :values="values"
        :locale="locale"
        :label="t('website.data.condition')"
        :editable="editable"
        @focusin="lastBar = 'condition'"
        @commit="(expression: Expression) => emit('change', { condition: binding(expression) } as NodePatch)"
      />
      <p v-if="!condition" class="text-xs text-muted">
        {{ t('website.data.alwaysShown') }}
      </p>
      <USwitch :model-value="hasList('else')" :label="t('website.data.otherwise')" :disabled="!editable" @update:model-value="(on: boolean) => emit('list', 'else', on)" />
    </template>

    <!-- An Each: its source and settings, its item's name, what tells items apart, and what shows when there are none. -->
    <template v-else-if="each">
      <p class="text-sm text-muted">
        {{ t('website.data.eachHelp') }}
      </p>
      <SourceSettings :value="source" :sources="data.sources" :editable="editable" @change="setSource" />
      <UFormField :label="t('website.data.itemName')" :help="t('website.data.itemNameHelp', { name: each.item })">
        <UInput v-model="itemName" :disabled="!editable" class="w-full font-mono" @change="commitItemName" />
      </UFormField>
      <FormulaBar
        :ref="remember('key')"
        :expression="each.key"
        :place="{ expected: 'key', scope: inner }"
        :checker="checker"
        :entries="entries"
        :values="values"
        :locale="locale"
        :label="t('website.data.key')"
        :editable="editable"
        @focusin="lastBar = 'key'"
        @commit="(expression: Expression) => emit('change', { key: expression } as NodePatch)"
      />
      <USwitch :model-value="hasList('empty')" :label="t('website.data.none')" :disabled="!editable" @update:model-value="(on: boolean) => emit('list', 'empty', on)" />
    </template>

    <ActionsEditor
      v-if="node.type === 'element' && clientIsland"
      ref="actions"
      :node="node"
      :island="clientIsland"
      :scope="scope"
      :data="data"
      :values="values"
      :locale="locale"
      :editable="editable"
      :animations="animations"
      @focusin="lastBar = 'actions'"
      @change="(patch: NodePatch) => emit('change', patch)"
    />

    <DataPicker v-if="(node.type !== 'element' && node.type !== 'component') || bindable.length || clientIsland || bindableProps.length" :entries="pickerEntries" :editable="editable" @pick="pick" />
  </div>
</template>
