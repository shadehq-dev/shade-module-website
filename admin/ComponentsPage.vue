<script setup lang="ts">
// Its actions, for `useCan` (the ActionRegistry augmentation).
import '../shared/actions'
import { slugify } from '@shadestack/plugin-sdk/shared'
import { ComponentKey, type ComponentUse, type LibraryEntry } from '../shared/components'
import type { EditorData } from '../shared/data'
import type { StarterInfo } from '../shared/starters'

/**
 * The component library (editor plan C5): the site's own building blocks, made of elements like a page, with
 * properties (what each use fills in), slots (where a use puts its own content) and variants. Pages use them from the
 * visual editor's picker; a change shows on every page that uses one. Admins make, open and remove them (opening one
 * edits it in the visual editor); editors see the list. A component that pages still use is not removed: the screen
 * says where it is used. Below, the starter components (C5b): ready-made ones an admin adds to the library, each an
 * ordinary component once added; List and Cards ask which data they show.
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('website.components.title') })

const manage = computed(() => can('website.components.manage'))
const { data, error, refresh } = await useFetch<LibraryEntry[]>('/api/plugins/website/components', { default: () => [] })

// ─── a new component ────────────────────────────────────────────────────────────────────────────

const createOpen = ref(false)
const label = ref('')
const name = ref('')
const nameTouched = ref(false)
watch(label, (value) => {
  if (!nameTouched.value) name.value = slugify(value).slice(0, 54)
})
const nameProblem = computed(() => (name.value && !ComponentKey.safeParse(name.value).success ? t('website.components.nameRule') : null))
const creating = ref(false)

function openNew() {
  label.value = ''
  name.value = ''
  nameTouched.value = false
  createOpen.value = true
}

/** Makes it with one box to build in, and opens it in the visual editor. */
async function create() {
  if (!label.value.trim() || !ComponentKey.safeParse(name.value).success) return
  creating.value = true
  try {
    const tree = { version: 2, nodes: [{ id: 'root', type: 'element', tag: 'div', children: [] }] }
    await $fetch(`/api/plugins/website/components/${name.value}`, { method: 'POST', body: { label: label.value.trim(), tree } })
    createOpen.value = false
    await navigateTo(`/plugins/website/components/${name.value}/edit`)
  } catch (caught) {
    toast.add({ title: t('website.components.createFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    creating.value = false
  }
}

// ─── removing, or where it is used ───────────────────────────────────────────────────────────────

const uses = ref<{ component: LibraryEntry, list: ComponentUse[] } | null>(null)

async function remove(component: LibraryEntry) {
  const found = await $fetch<ComponentUse[]>(`/api/plugins/website/components/${component.name}/uses`).catch(() => null)
  if (found?.length) {
    uses.value = { component, list: found }
    return
  }
  if (!await confirm({ title: t('website.components.remove.title', { component: component.label }), description: t('website.components.remove.description'), confirmLabel: t('website.components.remove.confirm'), danger: true })) return
  try {
    await $fetch(`/api/plugins/website/components/${component.name}`, { method: 'DELETE' })
    uses.value = null
    toast.add({ title: t('website.components.removed', { component: component.label }), color: 'success' })
    await refresh()
  } catch (caught) {
    toast.add({ title: t('website.components.removeFailed'), description: apiErrorMessage(caught), color: 'error' })
  }
}

const countOf = (record: Record<string, unknown>) => Object.keys(record).length

// ─── starter components ──────────────────────────────────────────────────────────────────────────

const { data: starters, refresh: refreshStarters } = await useFetch<StarterInfo[]>('/api/plugins/website/components/starters', { query: { locale }, default: () => [] })
const labelOf = useLabel()
const adding = ref<string | null>(null)
const sourceFor = ref<StarterInfo | null>(null)
const source = ref<string | undefined>(undefined)
const sources = ref<{ label: string, value: string }[]>([])

/**
 * Adds a starter (List and Cards first ask for their data, C5c; a starter another plugin gives with a pick for its
 * item, SHADE decision 0053 point 4: the items it isn't added for yet), then opens it.
 */
async function addStarter(starter: StarterInfo, chosen?: string) {
  if ((starter.source || starter.pick) && !chosen) {
    if (starter.pick) {
      const items = await $fetch<{ id: string, title: string, added: boolean }[]>(`/api/plugins/website/components/starters/${starter.name}/pick`).catch(() => [])
      sources.value = items.filter(item => !item.added).map(item => ({ label: item.title, value: item.id }))
    } else {
      const found = await $fetch<EditorData>('/api/plugins/website/data').catch(() => null)
      sources.value = (found?.sources ?? []).map(item => ({ label: labelOf(item.label), value: item.name }))
    }
    source.value = sources.value[0]?.value
    sourceFor.value = starter
    return
  }
  adding.value = starter.name
  try {
    const added = await $fetch<LibraryEntry>(`/api/plugins/website/components/starters/${starter.name}`, { method: 'POST', body: { locale: locale.value, ...(chosen ? { [starter.pick ? 'item' : 'source']: chosen } : {}) } })
    sourceFor.value = null
    toast.add({ title: t('website.starters.added', { component: added.label }), color: 'success' })
    await Promise.all([refresh(), refreshStarters()])
  } catch (caught) {
    toast.add({ title: t('website.starters.addFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    adding.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="website-components">
    <template #header>
      <UDashboardNavbar :title="t('website.components.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton v-if="manage" icon="i-lucide-plus" :label="t('website.components.new')" data-testid="website-components-new" @click="openNew" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p class="max-w-3xl text-sm text-muted">
        {{ t('website.components.intro') }}
      </p>
      <UAlert v-if="error" color="error" variant="subtle" :description="apiErrorMessage(error)" />
      <UEmpty v-else-if="!data.length" icon="i-lucide-component" :title="t('website.components.empty')" :description="manage ? t('website.components.emptyHelp') : undefined" />
      <ul v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="component in data" :key="component.name" class="flex flex-col gap-2 rounded-lg p-4 ring ring-default" :data-testid="`website-component-${component.name}`">
          <div class="flex items-start gap-2">
            <UIcon name="i-lucide-component" class="mt-0.5 size-5 shrink-0 text-muted" />
            <div class="min-w-0 flex-1">
              <h2 class="truncate font-medium">
                {{ component.label }}
              </h2>
              <p class="truncate font-mono text-xs text-muted">
                {{ component.name }}
              </p>
            </div>
          </div>
          <p class="text-xs text-muted">
            {{ t('website.components.counts', { props: countOf(component.props), slots: countOf(component.slots), variants: countOf(component.variants) }) }}
          </p>
          <div class="mt-auto flex gap-2">
            <UButton
              :to="`/plugins/website/components/${component.name}/edit`"
              :label="manage ? t('website.components.edit') : t('website.components.view')"
              icon="i-lucide-pencil-ruler"
              size="sm"
              color="neutral"
              variant="outline"
            />
            <UButton v-if="manage" :label="t('website.components.remove.button')" icon="i-lucide-trash-2" size="sm" color="neutral" variant="ghost" @click="remove(component)" />
          </div>
        </li>
      </ul>

      <UAlert
        v-if="uses"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="t('website.components.stillUsed', { component: uses.component.label })"
        data-testid="website-component-uses"
        close
        @update:open="uses = null"
      >
        <template #description>
          <ul class="mt-1 list-disc ps-5">
            <li v-for="use in uses.list" :key="`${use.kind}-${use.id}`">
              <ULink v-if="use.kind === 'page'" :to="`/plugins/website/pages/${use.id}/edit`" class="underline">
                {{ t('website.components.usePage', { page: use.label || use.id }) }}
              </ULink>
              <ULink v-else-if="use.kind === 'part'" :to="`/plugins/website/parts/${use.id}/edit`" class="underline">
                {{ t('website.components.usePart', { part: use.label || use.id }) }}
              </ULink>
              <ULink v-else :to="`/plugins/website/components/${use.id}/edit`" class="underline">
                {{ t('website.components.useComponent', { component: use.label }) }}
              </ULink>
            </li>
          </ul>
        </template>
      </UAlert>

      <section class="mt-6 flex flex-col gap-3" data-testid="website-starters">
        <div>
          <h2 class="font-semibold">
            {{ t('website.starters.title') }}
          </h2>
          <p class="max-w-3xl text-sm text-muted">
            {{ manage ? t('website.starters.intro') : t('website.starters.introRead') }}
          </p>
        </div>
        <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <li v-for="starter in starters" :key="starter.name" class="flex flex-col gap-2 rounded-lg p-4 ring ring-default" :data-testid="`website-starter-${starter.name}`">
            <h3 class="font-medium">
              {{ starter.label }}
            </h3>
            <UBadge v-if="starter.plugin" :label="t('website.starters.fromPlugin', { plugin: starter.plugin })" color="neutral" variant="subtle" size="sm" class="self-start" />
            <p class="text-xs text-muted">
              {{ starter.description ?? t(`website.starters.help.${starter.name}`) }}
            </p>
            <div class="mt-auto flex items-center gap-2">
              <UBadge v-if="starter.added" :label="t('website.starters.inLibrary')" color="neutral" variant="subtle" icon="i-lucide-check" />
              <UButton
                v-else-if="manage"
                :label="t('website.starters.add')"
                icon="i-lucide-plus"
                size="sm"
                color="neutral"
                variant="outline"
                :loading="adding === starter.name"
                :aria-label="t('website.starters.addNamed', { component: starter.label })"
                @click="addStarter(starter)"
              />
            </div>
          </li>
        </ul>
      </section>
    </template>
  </UDashboardPanel>

  <UModal :open="!!sourceFor" :title="t('website.starters.sourceTitle', { component: sourceFor?.label ?? '' })" :description="sourceFor?.pick ? t('website.starters.pickHelp') : t('website.starters.sourceHelp')" @update:open="(open: boolean) => { if (!open) sourceFor = null }">
    <template #body>
      <form class="flex flex-col gap-4" @submit.prevent="sourceFor && source && addStarter(sourceFor, source)">
        <UAlert v-if="!sources.length" color="warning" variant="subtle" :description="sourceFor?.pick ? t('website.starters.noPicks') : t('website.starters.noSources')" />
        <UFormField v-else :label="sourceFor?.pick?.label ?? t('website.starters.source')">
          <USelect v-model="source" :items="sources" class="w-full" data-testid="website-starter-source" />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton :label="t('website.common.cancel')" color="neutral" variant="ghost" @click="sourceFor = null" />
          <UButton type="submit" :label="t('website.starters.add')" :loading="!!adding" :disabled="!source" />
        </div>
      </form>
    </template>
  </UModal>

  <UModal v-model:open="createOpen" :title="t('website.components.new')" :description="t('website.components.newHelp')">
    <template #body>
      <form class="flex flex-col gap-4" @submit.prevent="create">
        <UFormField :label="t('website.components.label')" required>
          <UInput v-model="label" class="w-full" autofocus data-testid="website-component-label" />
        </UFormField>
        <UFormField :label="t('website.components.name')" :help="t('website.components.nameHelp')" :error="nameProblem ?? undefined">
          <UInput v-model="name" class="w-full font-mono" data-testid="website-component-name" @input="nameTouched = true" />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton :label="t('website.common.cancel')" color="neutral" variant="ghost" @click="createOpen = false" />
          <UButton type="submit" :label="t('website.components.create')" :loading="creating" :disabled="!label.trim() || !!nameProblem || !name" />
        </div>
      </form>
    </template>
  </UModal>
</template>
