<script setup lang="ts">
import { emptyStyleSheet, validateStyles, VARIABLE_SPECS, VARIABLE_TYPES, type Mode, type StyleSheet, type StyleValue, type Variable, type VariableCollection, type VariableType } from '@shadestack/styles'
import { splitRevision, type SavedStyleSheet } from '../shared/styles'
import SegmentedButtons from './SegmentedButtons.vue'
import StyleNumber from './StyleNumber.vue'
import StyleValueInput from './StyleValueInput.vue'
import { describeValue, variableChoices, type VariableChoice } from './styles'
import {
  breakpointUses,
  canSwitchBase,
  containerUses,
  THEME_COLLECTION,
  variableUses,
  withBase,
  withBreakpoint,
  withCollectionLabel,
  withContainerQuery,
  withDarkMode,
  withNewBreakpoint,
  withNewCollection,
  withNewContainer,
  withNewVariable,
  withoutBreakpoint,
  withoutCollection,
  withoutContainer,
  withoutVariable,
  withVariableLabel,
  withVariableName,
  withVariableValue,
  type StyleUse
} from './site-styles'

/**
 * The Site styles screen (editor plan C3, decision 0015): what the style panel's values build on. The site's starting
 * point (desktop-first or mobile-first, switched only while no style is set at a breakpoint), its breakpoints, its
 * container queries, and its variables in collections, each with a light and, when the collection has one, a dark
 * value. The theme's collection is shown as it is, changed on the Theme screen. A variable is renamed with every
 * reference to it. What is still used is not removed: the screen says where it is used instead (Dimitri, 28 October
 * 2026). Changes are kept until Save, which stores the whole sheet (`PUT /styles`); nothing goes live until a page is
 * published. For those who may change styles; others see them.
 */
const { t } = useI18n()
const toast = useToast()
const can = useCan()
const editable = computed(() => can('website.styles.update'))

useSeoMeta({ title: () => t('website.siteStyles.title') })

const { data, error } = await useFetch<SavedStyleSheet>('/api/packages/website/styles', { default: () => ({ ...emptyStyleSheet(), revision: null }) })
const first = splitRevision(data.value)
/** The styles as last saved (or read), and the screen's changes to them. */
const saved = shallowRef<StyleSheet>(first.sheet)
/** The revision they were read at: saving is based on it, and refused when someone saved since. */
const revision = shallowRef<string | null>(first.revision)
/** Someone else saved the styles meanwhile: nothing more is sent until they are read again. */
const conflict = ref(false)
const sheet = shallowRef<StyleSheet>(saved.value)
const dirty = computed(() => sheet.value !== saved.value)
useUnsavedGuard(dirty)
/** Only styles that were read may be changed: saving an empty stand-in would replace the site's. */
const changeable = computed(() => editable.value && !error.value)

/** Makes a change; what the styles' checks or the screen's rules refuse is said, and changes nothing. */
function change(run: (current: StyleSheet) => StyleSheet): boolean {
  try {
    const next = run(sheet.value)
    if (next === sheet.value) return false
    const checked = validateStyles(next)
    if (!checked.ok) throw new Error(checked.issues[0]!.message)
    sheet.value = checked.styles
    blocked.value = null
    return true
  } catch (caught) {
    toast.add({ title: t('website.siteStyles.cannot'), description: caught instanceof Error ? caught.message : String(caught), color: 'warning' })
    return false
  }
}

// ─── what is still used ─────────────────────────────────────────────────────────────────────────

/** What could not be removed, and where it is used. */
const blocked = ref<{ what: string, uses: StyleUse[] } | null>(null)
/** Page titles by id, for the uses in a page's own styles. */
const pageTitles = ref<Record<string, string>>({})

/** Removes something when nothing uses it; otherwise says where it is used. */
async function removeOrShow(what: string, uses: StyleUse[], remove: (current: StyleSheet) => StyleSheet) {
  if (!uses.length) {
    change(remove)
    return
  }
  blocked.value = { what, uses }
  const pages = [...new Set(uses.flatMap(use => (use.kind === 'local' && !pageTitles.value[use.treeId] ? [use.treeId] : [])))]
  const titles = await Promise.all(pages.map(pageId => $fetch<{ data: { title?: string } }>(`/api/collections/website-pages/${pageId}`).then(page => [pageId, page.data.title ?? pageId] as const).catch(() => [pageId, pageId] as const)))
  pageTitles.value = { ...pageTitles.value, ...Object.fromEntries(titles) }
}

function useText(use: StyleUse): string {
  if (use.kind === 'class') return t('website.siteStyles.uses.class', { name: use.name })
  if (use.kind === 'variable') return t('website.siteStyles.uses.variable', { name: `--${use.name}` })
  return t('website.siteStyles.uses.local', { page: pageTitles.value[use.treeId] ?? '…' })
}

// ─── the starting point ─────────────────────────────────────────────────────────────────────────

const baseItems = computed(() => (['desktop-first', 'mobile-first'] as const).map(base => ({ label: t(`website.siteStyles.base.${base}`), value: base })))
const baseLocked = computed(() => !canSwitchBase(sheet.value))

// ─── breakpoints and container queries ──────────────────────────────────────────────────────────

const newBreakpoint = reactive({ label: '', width: null as number | null })
function addBreakpoint() {
  if (!newBreakpoint.label.trim() || !newBreakpoint.width) return
  if (change((current: StyleSheet) => withNewBreakpoint(current, newBreakpoint.label, newBreakpoint.width!))) Object.assign(newBreakpoint, { label: '', width: null })
}

/** The classes that are containers: what a container query may be on. */
const containerClasses = computed(() => sheet.value.classes.filter(item => item.container).map(item => ({ label: item.name, value: item.id })))
const newContainer = reactive({ label: '', container: '', minWidth: null as number | null, maxWidth: null as number | null })
function addContainer() {
  if (!newContainer.label.trim() || !newContainer.container) return
  if (change((current: StyleSheet) => withNewContainer(current, newContainer.label, newContainer.container, newContainer.minWidth ?? undefined, newContainer.maxWidth ?? undefined))) {
    Object.assign(newContainer, { label: '', container: '', minWidth: null, maxWidth: null })
  }
}

// ─── variables ──────────────────────────────────────────────────────────────────────────────────

const collections = computed<VariableCollection[]>(() => sheet.value.variables)
const choices = computed<VariableChoice[]>(() => variableChoices(sheet.value))
/** The variables another one may refer to: never itself. */
const choicesFor = (name: string) => choices.value.filter((variable: VariableChoice) => variable.name !== name)
const typeItems = computed(() => VARIABLE_TYPES.map(type => ({ label: t(`website.siteStyles.types.${type}`), value: type })))
const modeLabel = (mode: Mode) => t(`website.siteStyles.modes.${mode}`)
/** Each kind of variable's icon, before its name. */
const TYPE_ICONS: Record<VariableType, string> = { color: 'i-lucide-palette', size: 'i-lucide-ruler', font: 'i-lucide-type', radius: 'i-lucide-square-round-corner', shadow: 'i-lucide-layers', number: 'i-lucide-hash' }
/** Where a collection's variables are used outside it: its own variables using each other don't keep it. */
function collectionUses(collection: VariableCollection): StyleUse[] {
  const own = new Set(collection.variables.map(variable => variable.name))
  return collection.variables.flatMap(variable => variableUses(sheet.value, variable.name)).filter(use => !(use.kind === 'variable' && own.has(use.name)))
}

const newCollection = reactive({ label: '', dark: false })
function addCollection() {
  if (!newCollection.label.trim()) return
  if (change((current: StyleSheet) => withNewCollection(current, newCollection.label, newCollection.dark).sheet)) Object.assign(newCollection, { label: '', dark: false })
}

/** The variable to add, per collection. */
const newVariables = ref<Record<string, { label: string, type: VariableType }>>({})
const newVariable = (id: string) => (newVariables.value[id] ??= { label: '', type: 'color' })
function addVariable(id: string) {
  const draft = newVariable(id)
  if (!draft.label.trim()) return
  if (change((current: StyleSheet) => withNewVariable(current, id, draft.label, draft.type).sheet)) newVariables.value[id] = { label: '', type: draft.type }
}

/** The names as typed, committed (with every reference renamed) when the field is left. */
const namesTyped = ref<Record<string, string>>({})
watch(sheet, (current) => {
  namesTyped.value = Object.fromEntries(current.variables.flatMap(collection => collection.variables.map(variable => [variable.name, variable.name])))
}, { immediate: true })
function rename(from: string) {
  const to = (namesTyped.value[from] ?? from).trim().replace(/^--/, '')
  if (to === from || !change((current: StyleSheet) => withVariableName(current, from, to))) namesTyped.value = { ...namesTyped.value, [from]: from }
}

// ─── saving ─────────────────────────────────────────────────────────────────────────────────────

const saving = ref(false)
async function save() {
  if (!dirty.value || saving.value || !changeable.value || conflict.value) return
  saving.value = true
  try {
    const sent = sheet.value
    const stored = splitRevision(await $fetch<SavedStyleSheet>('/api/packages/website/styles', { method: 'PUT', body: { ...sent, revision: revision.value } }))
    saved.value = stored.sheet
    revision.value = stored.revision
    if (sheet.value === sent) sheet.value = stored.sheet
    toast.add({ title: t('website.siteStyles.saved'), color: 'success' })
  } catch (caught) {
    if (apiErrorOf(caught)?.code === 'CONFLICT') conflict.value = true
    else toast.add({ title: t('website.siteStyles.saveFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    saving.value = false
  }
}

/** Reads the styles again after someone else saved them: the changes made here go. */
async function reload() {
  try {
    const read = splitRevision(await $fetch<SavedStyleSheet>('/api/packages/website/styles'))
    saved.value = sheet.value = read.sheet
    revision.value = read.revision
    conflict.value = false
  } catch (caught) {
    toast.add({ title: t('website.siteStyles.unavailable'), description: apiErrorMessage(caught), color: 'error' })
  }
}

const valueOf = (variable: Variable, mode: Mode): StyleValue => variable.values[mode] ?? variable.values.light!
</script>

<template>
  <UDashboardPanel id="website-styles" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <AdminTopBar :title="t('website.siteStyles.title')">
        <template #right>
          <UButton
            v-if="changeable"
            :label="t('website.common.save')"
            :disabled="!dirty"
            :loading="saving"
            data-testid="website-styles-save"
            @click="save"
          />
        </template>
      </AdminTopBar>
    </template>

    <template #body>
      <div class="flex w-full flex-col gap-6 p-4 sm:p-6" data-testid="website-site-styles">
        <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" :title="t('website.siteStyles.unavailable')" :description="apiErrorMessage(error)" />
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('website.siteStyles.conflict.title')"
          :description="t('website.siteStyles.conflict.description')"
          :actions="[{ label: t('website.siteStyles.conflict.reload'), color: 'warning', variant: 'solid', onClick: reload }]"
          data-testid="website-styles-conflict"
        />
        <PageHeader :lead="t('website.siteStyles.intro')" />
        <UAlert
          v-if="blocked"
          color="warning"
          variant="subtle"
          icon="i-lucide-link"
          :title="t('website.siteStyles.stillUsed', { what: blocked.what })"
          close
          data-testid="website-styles-uses"
          @update:open="(open: boolean) => { if (!open) blocked = null }"
        >
          <template #description>
            <ul class="mt-1 list-disc ps-5">
              <li v-for="(use, index) in blocked.uses" :key="index">
                {{ useText(use) }}
              </li>
            </ul>
          </template>
        </UAlert>

        <AdminFormGrid>
          <UPageCard :title="t('website.siteStyles.base.title')" :description="t('website.siteStyles.base.description')" variant="subtle">
            <div class="flex max-w-sm items-center gap-2">
              <SegmentedButtons
                :model-value="sheet.base"
                :items="baseItems"
                :label="t('website.siteStyles.base.title')"
                :disabled="!changeable || baseLocked"
                @update:model-value="(base: string) => change((current: StyleSheet) => withBase(current, base as StyleSheet['base']))"
              />
              <UIcon v-if="baseLocked" name="i-lucide-lock" class="size-4 shrink-0 text-muted" :aria-label="t('website.siteStyles.base.lockedShort')" />
            </div>
            <p v-if="baseLocked" class="text-sm text-muted" data-testid="website-styles-base-locked">
              {{ t('website.siteStyles.base.locked') }}
            </p>
          </UPageCard>

          <UPageCard :title="t('website.siteStyles.breakpoints.title')" :description="t(`website.siteStyles.breakpoints.description.${sheet.base}`)" variant="subtle">
            <ul class="flex flex-col gap-2" data-testid="website-styles-breakpoints">
              <li v-for="point in sheet.breakpoints" :key="point.id" class="flex flex-wrap items-center gap-2" :data-testid="`website-breakpoint-${point.id}`">
                <UInput
                  :model-value="point.label ?? point.id"
                  size="sm"
                  class="max-w-64 min-w-40 flex-1"
                  :aria-label="t('website.siteStyles.breakpoints.name')"
                  :disabled="!changeable"
                  @change="(event: Event) => change((current: StyleSheet) => withBreakpoint(current, point.id, { label: (event.target as HTMLInputElement).value.trim() || point.id }))"
                />
                <div class="w-32">
                  <StyleNumber
                    :model-value="point.width"
                    integer
                    :min="1"
                    :max="10000"
                    suffix="px"
                    :label="t('website.siteStyles.breakpoints.width')"
                    :disabled="!changeable"
                    @update:model-value="(width: number | null) => width !== null && change((current: StyleSheet) => withBreakpoint(current, point.id, { width }))"
                  />
                </div>
                <UButton
                  v-if="changeable"
                  icon="i-lucide-trash-2"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  :aria-label="t('website.siteStyles.remove', { name: point.label ?? point.id })"
                  :title="t('website.siteStyles.remove', { name: point.label ?? point.id })"
                  @click="removeOrShow(point.label ?? point.id, breakpointUses(sheet, point.id), (current: StyleSheet) => withoutBreakpoint(current, point.id))"
                />
              </li>
            </ul>
            <form v-if="changeable" class="flex flex-wrap items-end gap-2" @submit.prevent="addBreakpoint">
              <UFormField :label="t('website.siteStyles.breakpoints.name')" class="max-w-64 min-w-40 flex-1">
                <UInput v-model="newBreakpoint.label" size="sm" class="w-full" data-testid="website-breakpoint-new-name" />
              </UFormField>
              <UFormField :label="t('website.siteStyles.breakpoints.width')" class="w-32">
                <StyleNumber
                  :model-value="newBreakpoint.width"
                  optional
                  integer
                  :min="1"
                  :max="10000"
                  suffix="px"
                  :label="t('website.siteStyles.breakpoints.width')"
                  data-testid="website-breakpoint-new-width"
                  @update:model-value="(width: number | null) => newBreakpoint.width = width"
                />
              </UFormField>
              <UButton type="submit" icon="i-lucide-plus" :label="t('website.siteStyles.breakpoints.add')" size="sm" :disabled="!newBreakpoint.label.trim()" />
            </form>
          </UPageCard>

          <UPageCard :title="t('website.siteStyles.containers.title')" :description="t('website.siteStyles.containers.description')" variant="subtle">
            <ul v-if="sheet.containers?.length" class="flex flex-col gap-2">
              <li v-for="query in sheet.containers" :key="query.id" class="flex flex-wrap items-center gap-2">
                <UInput
                  :model-value="query.label ?? query.id"
                  size="sm"
                  class="min-w-40 flex-1"
                  :aria-label="t('website.siteStyles.containers.name')"
                  :disabled="!changeable"
                  @change="(event: Event) => change((current: StyleSheet) => withContainerQuery(current, query.id, { label: (event.target as HTMLInputElement).value.trim() || query.id }))"
                />
                <USelect
                  :model-value="query.container"
                  :items="containerClasses"
                  size="sm"
                  class="w-40"
                  :aria-label="t('website.siteStyles.containers.class')"
                  :disabled="!changeable"
                  @update:model-value="(container: string) => change((current: StyleSheet) => withContainerQuery(current, query.id, { container }))"
                />
                <div v-for="end in (['minWidth', 'maxWidth'] as const)" :key="end" class="w-28">
                  <StyleNumber
                    :model-value="query[end]"
                    optional
                    integer
                    :min="0"
                    :max="10000"
                    suffix="px"
                    :label="t(`website.siteStyles.containers.${end}`)"
                    :disabled="!changeable"
                    @update:model-value="(width: number | null) => change((current: StyleSheet) => withContainerQuery(current, query.id, { [end]: width }))"
                  />
                </div>
                <UButton
                  v-if="changeable"
                  icon="i-lucide-trash-2"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  :aria-label="t('website.siteStyles.remove', { name: query.label ?? query.id })"
                  :title="t('website.siteStyles.remove', { name: query.label ?? query.id })"
                  @click="removeOrShow(query.label ?? query.id, containerUses(sheet, query.id), (current: StyleSheet) => withoutContainer(current, query.id))"
                />
              </li>
            </ul>
            <div v-if="!containerClasses.length" class="flex flex-col items-start gap-2">
              <p class="text-sm text-muted">
                {{ t('website.siteStyles.containers.none') }}
              </p>
              <UButton to="/collections/website-pages" icon="i-lucide-pen-tool" :label="t('website.siteStyles.containers.openEditor')" color="neutral" variant="outline" size="sm" />
            </div>
            <form v-else-if="changeable" class="flex flex-wrap items-end gap-2" @submit.prevent="addContainer">
              <UFormField :label="t('website.siteStyles.containers.name')" class="min-w-40 flex-1">
                <UInput v-model="newContainer.label" size="sm" class="w-full" />
              </UFormField>
              <UFormField :label="t('website.siteStyles.containers.class')" class="w-40">
                <USelect v-model="newContainer.container" :items="containerClasses" size="sm" class="w-full" />
              </UFormField>
              <UFormField v-for="end in (['minWidth', 'maxWidth'] as const)" :key="end" :label="t(`website.siteStyles.containers.${end}`)" class="w-28">
                <StyleNumber
                  :model-value="newContainer[end]"
                  optional
                  integer
                  :min="0"
                  :max="10000"
                  suffix="px"
                  :label="t(`website.siteStyles.containers.${end}`)"
                  @update:model-value="(width: number | null) => newContainer[end] = width"
                />
              </UFormField>
              <UButton type="submit" icon="i-lucide-plus" :label="t('website.siteStyles.containers.add')" size="sm" :disabled="!newContainer.label.trim() || !newContainer.container" />
            </form>
          </UPageCard>

          <UPageCard
            v-for="collection in collections"
            :key="collection.id"
            class="form-grid-wide"
            :title="collection.id === THEME_COLLECTION ? t('website.siteStyles.theme.title') : (collection.label ?? collection.id)"
            :description="collection.id === THEME_COLLECTION ? t('website.siteStyles.theme.description') : t('website.siteStyles.variables.description')"
            variant="subtle"
            :data-testid="`website-collection-${collection.id}`"
          >
            <template v-if="collection.id === THEME_COLLECTION">
              <UButton to="/modules/website/theme" icon="i-lucide-palette" :label="t('website.siteStyles.theme.open')" color="neutral" variant="outline" size="sm" class="self-start" />
              <dl class="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div v-for="variable in collection.variables" :key="variable.name" class="flex min-w-0 justify-between gap-2">
                  <dt class="truncate font-mono text-xs">
                    --{{ variable.name }}
                  </dt>
                  <dd class="truncate text-muted">
                    {{ describeValue(variable.values.light!) }}
                  </dd>
                </div>
              </dl>
            </template>
            <template v-else>
              <div class="flex flex-wrap items-center gap-3">
                <UInput
                  :model-value="collection.label ?? collection.id"
                  size="sm"
                  class="min-w-40 flex-1"
                  :aria-label="t('website.siteStyles.variables.collectionName')"
                  :disabled="!changeable"
                  @change="(event: Event) => change((current: StyleSheet) => withCollectionLabel(current, collection.id, (event.target as HTMLInputElement).value))"
                />
                <USwitch
                  :model-value="collection.modes.includes('dark')"
                  :label="t('website.siteStyles.variables.dark')"
                  :disabled="!changeable"
                  @update:model-value="(dark: boolean) => change((current: StyleSheet) => withDarkMode(current, collection.id, dark))"
                />
                <UButton
                  v-if="changeable"
                  icon="i-lucide-trash-2"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  :aria-label="t('website.siteStyles.remove', { name: collection.label ?? collection.id })"
                  :title="t('website.siteStyles.remove', { name: collection.label ?? collection.id })"
                  @click="removeOrShow(collection.label ?? collection.id, collectionUses(collection), (current: StyleSheet) => withoutCollection(current, collection.id))"
                />
              </div>
              <!-- One row per variable: its kind, its name and its name in CSS, then its value in each mode side by side. -->
              <div v-if="collection.variables.length" class="overflow-x-auto">
                <div
                  class="grid min-w-160 items-center gap-x-2 gap-y-1"
                  :style="{ gridTemplateColumns: `1.25rem minmax(8rem, 1fr) 11rem repeat(${collection.modes.length}, minmax(10rem, 1.2fr)) 2rem` }"
                  role="table"
                  :aria-label="collection.label ?? collection.id"
                >
                  <div class="contents text-xs font-medium text-muted" role="row">
                    <span role="columnheader" />
                    <span role="columnheader">{{ t('website.siteStyles.variables.label') }}</span>
                    <span role="columnheader">{{ t('website.siteStyles.variables.name') }}</span>
                    <span v-for="mode in collection.modes" :key="mode" role="columnheader">{{ modeLabel(mode) }}</span>
                    <span role="columnheader" />
                  </div>
                  <div v-for="variable in collection.variables" :key="variable.name" class="contents" role="row" :data-testid="`website-variable-${variable.name}`">
                    <UIcon :name="TYPE_ICONS[variable.type]" class="size-4 text-muted" role="cell" :aria-label="t(`website.siteStyles.types.${variable.type}`)" :title="t(`website.siteStyles.types.${variable.type}`)" />
                    <div role="cell">
                      <UInput
                        :model-value="variable.label ?? variable.name"
                        size="sm"
                        class="w-full"
                        :aria-label="t('website.siteStyles.variables.label')"
                        :disabled="!changeable"
                        @change="(event: Event) => change((current: StyleSheet) => withVariableLabel(current, variable.name, (event.target as HTMLInputElement).value))"
                      />
                    </div>
                    <div role="cell">
                      <UInput
                        v-model="namesTyped[variable.name]"
                        size="sm"
                        variant="ghost"
                        class="w-full font-mono text-xs"
                        :aria-label="t('website.siteStyles.variables.name')"
                        :disabled="!changeable"
                        @change="rename(variable.name)"
                        @keydown.enter="rename(variable.name)"
                      >
                        <template #leading>
                          <span class="font-mono text-xs text-muted">--</span>
                        </template>
                      </UInput>
                    </div>
                    <div v-for="mode in collection.modes" :key="mode" role="cell">
                      <StyleValueInput
                        :model-value="valueOf(variable, mode)"
                        :spec="VARIABLE_SPECS[variable.type]"
                        :variables="choicesFor(variable.name)"
                        :label="`--${variable.name}: ${modeLabel(mode)}`"
                        :disabled="!changeable"
                        @update:model-value="(value: StyleValue) => change((current: StyleSheet) => withVariableValue(current, variable.name, mode, value))"
                      />
                    </div>
                    <div role="cell">
                      <UButton
                        v-if="changeable"
                        icon="i-lucide-trash-2"
                        color="neutral"
                        variant="ghost"
                        size="sm"
                        :aria-label="t('website.siteStyles.remove', { name: `--${variable.name}` })"
                        :title="t('website.siteStyles.remove', { name: `--${variable.name}` })"
                        @click="removeOrShow(`--${variable.name}`, variableUses(sheet, variable.name), (current: StyleSheet) => withoutVariable(current, variable.name))"
                      />
                    </div>
                  </div>
                </div>
              </div>
              <form v-if="changeable" class="flex flex-wrap items-end gap-2" @submit.prevent="addVariable(collection.id)">
                <UFormField :label="t('website.siteStyles.variables.label')" class="min-w-40 flex-1">
                  <UInput v-model="newVariable(collection.id).label" size="sm" class="w-full" :data-testid="`website-variable-new-${collection.id}`" />
                </UFormField>
                <UFormField :label="t('website.siteStyles.variables.type')" class="w-40">
                  <USelect v-model="newVariable(collection.id).type" :items="typeItems" size="sm" class="w-full" />
                </UFormField>
                <UButton type="submit" icon="i-lucide-plus" :label="t('website.siteStyles.variables.add')" size="sm" :disabled="!newVariable(collection.id).label.trim()" />
              </form>
            </template>
          </UPageCard>

          <UPageCard v-if="changeable" :title="t('website.siteStyles.collections.title')" :description="t('website.siteStyles.collections.description')" variant="subtle">
            <form class="flex flex-wrap items-end gap-3" @submit.prevent="addCollection">
              <UFormField :label="t('website.siteStyles.variables.collectionName')" class="min-w-40 flex-1">
                <UInput v-model="newCollection.label" size="sm" class="w-full" data-testid="website-collection-new-name" />
              </UFormField>
              <USwitch v-model="newCollection.dark" :label="t('website.siteStyles.variables.dark')" class="pb-1.5" />
              <UButton type="submit" icon="i-lucide-plus" :label="t('website.siteStyles.collections.add')" size="sm" :disabled="!newCollection.label.trim()" />
            </form>
          </UPageCard>
        </AdminFormGrid>
      </div>
    </template>
  </UDashboardPanel>
</template>
