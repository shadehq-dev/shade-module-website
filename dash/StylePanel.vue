<script setup lang="ts">
import { MEDIA_CONDITIONS, originsOf, PROPERTIES, propertySpec, PSEUDO_ELEMENTS, STATES, supportsKey, type Breakpoint, type ContainerQuery, type Contribution, type IslandCondition, type MediaCondition, type Origin, type PropertyGroup, type PseudoElement, type State, type StyleClass, type StyleSheet, type StyleSource, type StyleValue, type SupportsCondition } from '@shadestack/styles'
import StyleSides from './StyleSides.vue'
import StyleValueInput from './StyleValueInput.vue'
import { applies, describeValue, entriesOf, GROUPS, KEYWORD_ICONS, PRIMARY_KEYWORDS, propertiesIn, ruleFor, variableChoices, withClassName, withContainer, withDeclaration, withNewClass, type IslandChoice, type IslandStyleStates, type RuleContext, type StyleEntry } from './styles'

/**
 * The style panel (editor plan C3, decision 0015): how the selected element looks. It styles one source at a time:
 * the element's own (local) styles, the default, or one of its classes, which styles every element that has it. A
 * change goes to that source's rule for the screen previewed (`breakpoint`, the editor's width buttons), the state
 * and the pseudo-element picked here, or for the condition picked instead of the screen: a container query, a
 * visitor's setting (forced colours, reduced motion; `holding` tells the editor, whose canvas then shows those rules
 * as if it held), a feature test (a property and a value the browser takes) or, inside a client island, one of its
 * states of a fixed set being one of its options (`island`), whose numbers with a range a value may also follow. Each allowed property has its control; the dot beside
 * it says where its value comes from (`originsOf`, the same order the compiled CSS has): set here, from a wider screen
 * or the base, from without the state, from another class, from the element's own styles, or nothing (an inherited
 * property then comes from the parent). Classes are added (picked, or made by typing a new name), renamed and taken
 * off here. Every change is emitted whole: `styles` with the new sheet, `classes` with the element's new classes (and
 * the sheet, when a class was made), each one step of the editor's history; the editor checks it.
 */
const props = defineProps<{
  /** The selected element: its id and classes. */
  node: { id: string, classes?: readonly string[] | undefined }
  /** The page's id: its nodes' local styles are kept under it. */
  treeId: string
  sheet: StyleSheet
  /** The breakpoint whose rules the previewed screen edits (null: the base). */
  breakpoint: string | null
  editable: boolean
  /** What styles may read of the client island around the element (none outside one). */
  island?: IslandStyleStates | undefined
}>()
const emit = defineEmits<{
  styles: [sheet: StyleSheet]
  classes: [classes: string[], sheet?: StyleSheet]
  holding: [settings: MediaCondition[]]
}>()
const { t, te } = useI18n()

// ─── what is being styled ────────────────────────────────────────────────────────────────────────

const LOCAL = '__local'
/** The source being styled: the element's own styles, or one of its classes (by id). */
const styling = ref<string>(LOCAL)
const classes = computed(() => [...(props.node.classes ?? [])])
watch(classes, (now) => {
  if (styling.value !== LOCAL && !now.includes(styling.value)) styling.value = LOCAL
})
const classOf = (id: string) => props.sheet.classes.find((item: StyleClass) => item.id === id)
const className = (id: string) => classOf(id)?.name ?? id
const source = computed<StyleSource>(() => (styling.value === LOCAL ? { kind: 'local', treeId: props.treeId, nodeId: props.node.id } : { kind: 'class', id: styling.value }))

const state = ref<State | null>(null)
const pseudo = ref<PseudoElement | null>(null)
const NONE = '__none'
const SUPPORTS = '__supports'
/** The condition picked instead of the screen: none, a container query (`container:<id>`), a setting (`media:<setting>`) or a feature test. */
const condition = ref<string>(NONE)
const container = computed(() => (condition.value.startsWith('container:') ? condition.value.slice('container:'.length) : null))
const setting = computed(() => MEDIA_CONDITIONS.find(item => condition.value === `media:${item}`) ?? null)
/** The island's state picked (`island:<state>:<option>`), when it is still one of the island's. */
const islandState = computed<IslandCondition | null>(() => {
  if (!condition.value.startsWith('island:')) return null
  const [state, is] = condition.value.slice('island:'.length).split(':')
  return props.island?.choices.some((item: IslandChoice) => item.name === state && item.options.includes(is!)) ? { state: state!, is: is! } : null
})
const testProperty = ref<string | null>(null)
const testValue = ref<StyleValue | null>(null)
const testNot = ref(false)
watch(testProperty, () => { testValue.value = null })
/** The feature test picked, once it has a property and a value. */
const test = computed<SupportsCondition | null>(() => (condition.value === SUPPORTS && testProperty.value && testValue.value
  ? { property: testProperty.value, value: testValue.value, ...(testNot.value ? { not: true } : {}) }
  : null))
/** Whether a change has a rule to go to: a feature test needs its property and value first. */
const ready = computed(() => condition.value !== SUPPORTS || test.value !== null)
const canEdit = computed(() => props.editable && ready.value)
watch(setting, now => emit('holding', now ? [now] : []), { immediate: true })
onBeforeUnmount(() => emit('holding', []))
/** The states used most are buttons; the others (keyboard focus, checked, disabled) are in the menu beside them. */
const MAIN_STATES: readonly State[] = ['hover', 'focus', 'active']
const moreStates = computed(() => [STATES.filter(item => !MAIN_STATES.includes(item)).map(item => ({
  label: t(`website.styles.states.${item}`),
  icon: state.value === item ? 'i-lucide-check' : undefined,
  onSelect: () => { state.value = item }
}))])
const pseudoItems = computed(() => [{ label: t('website.styles.pseudo.none'), value: NONE }, ...PSEUDO_ELEMENTS.map(item => ({ label: t(`website.styles.pseudo.${item}`), value: item }))])
const containers = computed<ContainerQuery[]>(() => props.sheet.containers ?? [])
const conditionItems = computed(() => [
  { label: t('website.styles.condition.none'), value: NONE },
  ...containers.value.map((item: ContainerQuery) => ({ label: item.label ?? item.id, value: `container:${item.id}` })),
  ...MEDIA_CONDITIONS.map(item => ({ label: t(`website.styles.condition.${item}`), value: `media:${item}` })),
  { label: t('website.styles.condition.supports'), value: SUPPORTS },
  ...(props.island?.choices ?? []).flatMap((item: IslandChoice) => item.options.map(is => ({ label: t('website.styles.condition.island', { state: item.name, is }), value: `island:${item.name}:${is}` })))
])
watch(() => props.island, () => {
  if (condition.value.startsWith('island:') && !islandState.value) condition.value = NONE
})
watch(containers, (now) => {
  if (container.value && !now.some((item: ContainerQuery) => item.id === container.value)) condition.value = NONE
})

/** The rule a change goes to: the condition picked instead of the screen, when one is. */
const context = computed<RuleContext>(() => ({
  breakpoint: condition.value === NONE ? props.breakpoint : null,
  container: container.value,
  media: setting.value,
  supports: test.value,
  island: islandState.value,
  state: state.value,
  pseudo: pseudo.value
}))
const breakpointLabel = (id: string | null | undefined) => {
  if (!id) return t('website.styles.base')
  const point = props.sheet.breakpoints.find((item: Breakpoint) => item.id === id)
  return point ? `${point.label ?? point.id} · ${point.width}px` : id
}
/** The condition (or the screen) a contribution or the edited rule is for, in words. */
function conditionLabel(of: { container?: string | null | undefined, media?: MediaCondition | null | undefined, supports?: SupportsCondition | null | undefined, island?: IslandCondition | null | undefined, breakpoint?: string | null | undefined }): string {
  if (of.container) return conditionItems.value.find(item => item.value === `container:${of.container}`)?.label ?? of.container
  if (of.media) return t(`website.styles.condition.${of.media}`)
  if (of.supports) return `@supports ${supportsKey(props.sheet, of.supports)}`
  if (of.island) return t('website.styles.condition.island', { state: of.island.state, is: of.island.is })
  return breakpointLabel(of.breakpoint)
}
const where = computed(() => (condition.value === SUPPORTS && !test.value ? t('website.styles.condition.supports') : conditionLabel(context.value)))

// ─── where values come from ──────────────────────────────────────────────────────────────────────

const origins = computed(() => originsOf(props.sheet, { treeId: props.treeId, nodeId: props.node.id, classes: classes.value }, {
  source: source.value,
  breakpoint: context.value.breakpoint,
  container: container.value,
  setting: setting.value,
  test: test.value,
  island: islandState.value,
  state: state.value,
  pseudo: pseudo.value,
  containers: container.value ? [container.value] : []
}))
const rule = computed(() => ruleFor(props.sheet, source.value, context.value))
const here = (property: string): StyleValue | null => rule.value?.declarations[property] ?? null

/** Where a contribution is set, in words: its class or the element's own styles, its screen, its state. */
function whereSet(from: Contribution): string {
  const parts = [from.source.kind === 'class' ? t('website.styles.origin.theClass', { name: className(from.source.id) }) : t('website.styles.origin.ownStyles')]
  parts.push(conditionLabel(from))
  if (from.state) parts.push(t(`website.styles.states.${from.state}`))
  return parts.join(' · ')
}

/**
 * The origin's indicator: its colour, what it says in full, and (for its chip) the class or styles it comes from in
 * a word or two.
 */
function indicator(origin: Origin | undefined): { dot: string, color: 'info' | 'warning', text: string, short: string } | null {
  if (!origin) return null
  const value = origin.value ? describeValue(origin.value) : ''
  const from = origin.from ? whereSet(origin.from) : ''
  const short = origin.from?.source.kind === 'class' ? className(origin.from.source.id) : t('website.styles.origin.ownShort')
  switch (origin.kind) {
    case 'here':
      return { dot: 'bg-primary', color: 'info', text: '', short: '' }
    case 'breakpoint':
    case 'container':
    case 'condition':
    case 'state':
      return { dot: 'bg-info', color: 'info', text: t('website.styles.origin.inherited', { value, from }), short }
    case 'class':
    case 'local':
      return { dot: 'bg-warning', color: 'warning', text: t(origin.overridden ? 'website.styles.origin.overridden' : 'website.styles.origin.elsewhere', { value, from }), short }
    case 'none':
      return null
  }
}

// ─── changes ─────────────────────────────────────────────────────────────────────────────────────

function setValue(property: string, value: StyleValue | null) {
  setValues([property], value)
}
/** Sets (or clears) several properties at once, as one change: a set of sides while linked. */
function setValues(properties: readonly string[], value: StyleValue | null) {
  emit('styles', properties.reduce((sheet: StyleSheet, property) => withDeclaration(sheet, source.value, context.value, property, value), props.sheet))
}

/** Classes the element doesn't have yet, to add. */
const classItems = computed(() => props.sheet.classes.filter((item: StyleClass) => !classes.value.includes(item.id)).map((item: StyleClass) => ({ label: item.name, value: item.id })))
const adding = ref<{ label: string, value: string } | undefined>(undefined)
/** The class menu, closed once a class is added or made, so the panel has the focus again. */
const menuOpen = ref(false)

function addClass(id: string) {
  menuOpen.value = false
  emit('classes', [...classes.value, id])
  styling.value = id
}
function createClass(name: string) {
  menuOpen.value = false
  const made = withNewClass(props.sheet, name)
  emit('classes', [...classes.value, made.id], made.sheet)
  styling.value = made.id
}
function removeClass(id: string) {
  if (styling.value === id) styling.value = LOCAL
  emit('classes', classes.value.filter(item => item !== id))
}
watch(adding, (picked) => {
  if (!picked) return
  addClass(picked.value)
  adding.value = undefined
})

const nameTyped = ref('')
watch(styling, (id) => {
  nameTyped.value = id === LOCAL ? '' : className(id)
}, { immediate: true })
function rename() {
  if (styling.value === LOCAL || nameTyped.value.trim() === className(styling.value)) return
  emit('styles', withClassName(props.sheet, styling.value, nameTyped.value))
}
const containerTypeItems = computed(() => [{ label: t('website.styles.containerType.none'), value: NONE }, { label: t('website.styles.containerType.inline-size'), value: 'inline-size' }, { label: t('website.styles.containerType.size'), value: 'size' }])

// ─── the properties ──────────────────────────────────────────────────────────────────────────────

const search = ref('')
const label = (property: string) => (te(`website.styles.properties.${property}`) ? t(`website.styles.properties.${property}`) : property)
/** The properties a feature test may name: every allowed one but those that take text. */
const testItems = computed(() => Object.entries(PROPERTIES).filter(([, spec]) => !spec.string).map(([name]) => ({ label: label(name), value: name })).sort((a, b) => a.label.localeCompare(b.label)))
const variables = computed(() => variableChoices(props.sheet))
/** `content` only on ::before and ::after, where CSS writes it. */
const shown = (property: string) => property !== 'content' || pseudo.value === 'before' || pseudo.value === 'after'
/** What applies to the element here, from wherever it is set: what decides which properties do anything. */
const applied = (property: string): StyleValue | null => origins.value.get(property)?.value ?? null
/** Only the properties with a value (set here or applying from elsewhere). */
const onlySet = ref(false)
/**
 * The properties listed: those that do anything on this element (`applies`), and always those with a value; a search
 * finds any by name, applying or not, so nothing is out of reach.
 */
const groups = computed(() => {
  const query = search.value.trim().toLowerCase()
  const listed = (property: string) => {
    if (!shown(property)) return false
    if (onlySet.value && !applied(property)) return false
    if (query) return property.includes(query) || label(property).toLowerCase().includes(query)
    return !!applied(property) || applies(property, applied)
  }
  return GROUPS.map(group => ({ group, entries: entriesOf(propertiesIn(group).filter(listed)) })).filter(item => item.entries.length)
})
const propertiesOf = (entries: readonly StyleEntry[]) => entries.flatMap(entry => (entry.kind === 'sides' ? entry.properties : [entry.property]))
const sideSetLabel = (id: string) => t(`website.styles.sideSets.${id}`)
const setCount = (properties: readonly string[]) => properties.filter(property => here(property) !== null).length
/** Open sections: those the reader opened, and while searching, every one. */
const opened = ref<Set<PropertyGroup>>(new Set(['layout', 'spacing', 'typography']))
const isOpen = (group: PropertyGroup) => !!search.value.trim() || opened.value.has(group)
function toggle(group: PropertyGroup, open: boolean) {
  const next = new Set(opened.value)
  if (open) next.add(group)
  else next.delete(group)
  opened.value = next
}
</script>

<template>
  <div class="flex flex-col" data-testid="website-style-panel">
    <section class="flex flex-col gap-2 border-b border-default p-4">
      <h3 class="text-xs font-medium text-muted">
        {{ t('website.styles.styling') }}
      </h3>
      <div class="flex flex-wrap gap-1" role="group" :aria-label="t('website.styles.styling')">
        <UButton
          :label="t('website.styles.ownStyles')"
          size="xs"
          :color="styling === LOCAL ? 'primary' : 'neutral'"
          :variant="styling === LOCAL ? 'solid' : 'outline'"
          :aria-pressed="styling === LOCAL"
          data-testid="website-style-own"
          @click="styling = LOCAL"
        />
        <UFieldGroup v-for="id in classes" :key="id" size="xs">
          <UButton
            :label="className(id)"
            :color="styling === id ? 'primary' : 'neutral'"
            :variant="styling === id ? 'solid' : 'outline'"
            :aria-pressed="styling === id"
            :data-testid="`website-style-class-${id}`"
            @click="styling = id"
          />
          <UButton
            v-if="editable"
            icon="i-lucide-x"
            :color="styling === id ? 'primary' : 'neutral'"
            :variant="styling === id ? 'solid' : 'outline'"
            :aria-label="t('website.styles.removeClass', { name: className(id) })"
            :title="t('website.styles.removeClass', { name: className(id) })"
            @click="removeClass(id)"
          />
        </UFieldGroup>
      </div>
      <USelectMenu
        v-if="editable"
        v-model="adding"
        v-model:open="menuOpen"
        :items="classItems"
        create-item
        size="sm"
        icon="i-lucide-plus"
        :placeholder="t('website.styles.addClass')"
        :search-input="{ placeholder: t('website.styles.classSearch') }"
        :aria-label="t('website.styles.addClass')"
        data-testid="website-style-add-class"
        @create="createClass"
      />
      <p class="text-xs text-muted">
        {{ styling === LOCAL ? t('website.styles.ownHint') : t('website.styles.classHint') }}
      </p>
      <ULink to="/modules/website/styles" class="text-xs text-primary underline" data-testid="website-style-site-styles">
        {{ t('website.styles.siteStyles') }}
      </ULink>
      <template v-if="styling !== LOCAL">
        <UFormField :label="t('website.styles.className')" size="xs">
          <UInput v-model="nameTyped" size="sm" class="w-full" :disabled="!editable" @change="rename" @keydown.enter="rename" />
        </UFormField>
        <UFormField :label="t('website.styles.containerType.label')" :hint="t('website.styles.containerType.hint')" size="xs">
          <USelect
            :model-value="classOf(styling)?.container ?? NONE"
            :items="containerTypeItems"
            size="sm"
            class="w-full"
            :disabled="!editable"
            @update:model-value="(picked: string) => emit('styles', withContainer(sheet, styling, picked === NONE ? null : picked as 'inline-size' | 'size'))"
          />
        </UFormField>
      </template>
    </section>

    <section class="flex flex-col gap-2 border-b border-default p-4">
      <!-- What a change goes to, in one line; tinted when it is a screen, container or state of its own. -->
      <UTooltip :text="t('website.styles.where', { where })">
        <p
          class="rounded-md px-2 py-1 text-xs"
          :class="breakpoint || condition !== NONE || state ? 'bg-info/10 text-highlighted ring ring-info/40' : 'text-muted'"
          data-testid="website-style-where"
        >
          {{ t('website.styles.editing', { source: styling === LOCAL ? t('website.styles.ownStyles') : className(styling), where, state: t(`website.styles.states.${state ?? 'none'}`) }) }}
        </p>
      </UTooltip>
      <!-- One under the other: a part's name ("The element itself", "Before its content (::before)") needs the width. -->
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-1">
          <div class="grid flex-1 grid-cols-4 rounded-md ring ring-default" role="group" :aria-label="t('website.styles.state')">
            <UButton
              v-for="item in [null, ...MAIN_STATES]"
              :key="item ?? NONE"
              :label="t(`website.styles.statesShort.${item ?? 'none'}`)"
              :title="t(`website.styles.states.${item ?? 'none'}`)"
              :aria-pressed="state === item"
              :color="state === item ? 'primary' : 'neutral'"
              :variant="state === item ? 'solid' : 'ghost'"
              size="xs"
              class="min-w-0 justify-center rounded-none px-1 first:rounded-s-md last:rounded-e-md"
              :ui="{ label: 'truncate' }"
              @click="state = item"
            />
          </div>
          <UDropdownMenu :items="moreStates" :content="{ align: 'end' }">
            <UButton
              icon="i-lucide-ellipsis-vertical"
              :color="state && !MAIN_STATES.includes(state) ? 'primary' : 'neutral'"
              :variant="state && !MAIN_STATES.includes(state) ? 'solid' : 'ghost'"
              size="xs"
              :aria-label="t('website.styles.moreStates')"
              :title="t('website.styles.moreStates')"
              data-testid="website-style-state"
            />
          </UDropdownMenu>
        </div>
        <USelect
          :model-value="pseudo ?? NONE"
          :items="pseudoItems"
          size="sm"
          :aria-label="t('website.styles.part')"
          @update:model-value="(picked: string) => pseudo = picked === NONE ? null : picked as PseudoElement"
        />
      </div>
      <USelect v-model="condition" :items="conditionItems" size="sm" :aria-label="t('website.styles.condition.label')" data-testid="website-style-condition" />
      <p v-if="setting" class="text-xs text-muted" data-testid="website-style-condition-hint">
        {{ t(`website.styles.condition.${setting}Hint`) }}
      </p>
      <p v-if="islandState" class="text-xs text-muted" data-testid="website-style-condition-hint">
        {{ t('website.styles.condition.islandHint', { state: islandState.state, is: islandState.is }) }}
      </p>
      <div v-if="condition === SUPPORTS" class="flex flex-col gap-2 rounded-md p-2 ring ring-default" data-testid="website-style-test">
        <UFormField :label="t('website.styles.condition.property')" size="xs">
          <USelectMenu
            :model-value="testProperty ?? undefined"
            :items="testItems"
            value-key="value"
            size="sm"
            class="w-full"
            :search-input="{ placeholder: t('website.styles.search') }"
            @update:model-value="(picked: string) => testProperty = picked"
          />
        </UFormField>
        <StyleValueInput
          v-if="testProperty && propertySpec(testProperty)"
          v-model="testValue"
          :spec="propertySpec(testProperty)!"
          :variables="[]"
          :label="t('website.styles.condition.value')"
        />
        <UCheckbox v-model="testNot" size="xs" :label="t('website.styles.condition.not')" />
        <p v-if="!test" class="text-xs text-muted">{{ t('website.styles.condition.testHint') }}</p>
      </div>
      <UInput v-model="search" icon="i-lucide-search" size="sm" :placeholder="t('website.styles.search')" :aria-label="t('website.styles.search')" />
      <USwitch v-model="onlySet" size="xs" :label="t('website.styles.onlySet')" data-testid="website-style-only-set" />
    </section>

    <details
      v-for="item in groups"
      :key="item.group"
      :open="isOpen(item.group)"
      class="border-b border-default"
      @toggle="(event: Event) => toggle(item.group, (event.target as HTMLDetailsElement).open)"
    >
      <summary class="flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm font-medium">
        {{ t(`website.styles.groups.${item.group}`) }}
        <UBadge v-if="setCount(propertiesOf(item.entries))" :label="String(setCount(propertiesOf(item.entries)))" size="sm" variant="subtle" />
      </summary>
      <div v-if="isOpen(item.group)" class="flex flex-col gap-3 px-4 pb-4">
        <template v-for="entry in item.entries" :key="entry.kind === 'sides' ? entry.set.id : entry.property">
          <StyleSides
            v-if="entry.kind === 'sides'"
            :set="entry.set"
            :properties="entry.properties"
            :label="sideSetLabel(entry.set.id)"
            :here="here"
            :shown="applied"
            :variables="variables"
            :editable="canEdit"
            @set="setValues"
          />
          <div v-else class="flex flex-col gap-1" :data-testid="`website-style-${entry.property}`">
            <div class="flex items-center justify-between gap-2">
              <span class="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                <span class="size-2 shrink-0 rounded-full" :class="indicator(origins.get(entry.property))?.dot ?? 'bg-transparent ring ring-default'" aria-hidden="true" />
                <span class="truncate">{{ label(entry.property) }}</span>
              </span>
              <span class="flex min-w-0 items-center gap-1">
                <!-- Where the value comes from, in a word (the class); the tooltip and screen readers get the whole sentence. -->
                <UTooltip v-if="indicator(origins.get(entry.property))?.text" :text="indicator(origins.get(entry.property))!.text">
                  <UBadge
                    :color="indicator(origins.get(entry.property))!.color"
                    variant="subtle"
                    size="sm"
                    class="max-w-32 min-w-0"
                    :data-testid="`website-style-origin-${entry.property}`"
                  >
                    <span class="truncate" aria-hidden="true">{{ indicator(origins.get(entry.property))!.short }}</span>
                    <span class="sr-only">{{ indicator(origins.get(entry.property))!.text }}</span>
                  </UBadge>
                </UTooltip>
                <UButton
                  v-if="canEdit && here(entry.property)"
                  icon="i-lucide-eraser"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :aria-label="t('website.styles.clear', { property: label(entry.property) })"
                  :title="t('website.styles.clear', { property: label(entry.property) })"
                  @click="setValue(entry.property, null)"
                />
              </span>
            </div>
            <StyleValueInput
              :model-value="here(entry.property)"
              :shown="origins.get(entry.property)?.value ?? null"
              :icons="KEYWORD_ICONS[entry.property]"
              :primary="PRIMARY_KEYWORDS[entry.property]"
              :spec="propertySpec(entry.property)!"
              :variables="variables"
              :label="label(entry.property)"
              :numbers="island?.numbers"
              :disabled="!canEdit"
              @update:model-value="(value: StyleValue) => setValue(entry.property, value)"
            />
          </div>
        </template>
      </div>
    </details>
  </div>
</template>
