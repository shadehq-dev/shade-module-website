<script setup lang="ts">
import { PARTS } from '../shared/collections'

/**
 * The site's headers and footers (Dimitri, 30 October 2026): trees built in the visual editor like a page. One header
 * and one footer are the defaults, shown on every page that picks no other; others are shown only on the pages that
 * pick them (a page's settings, under Layout), and a page may show none. What they show of the menu, the footer's
 * columns, the social links and the copyright stays content, on the Navigation and Footer screens. A site without any
 * starts from SHADE's own header and footer. One that pages pick is not removed: the message names them.
 */
const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('website.parts.title') })

interface Part { id: string, data: { title?: string, kind?: 'header' | 'footer', default?: boolean }, meta: { status: 'draft' | 'published', hasUnpublishedChanges: boolean } }

const mayCreate = computed(() => can(`collections.${PARTS}.create`))
const mayUpdate = computed(() => can(`collections.${PARTS}.update`))
const mayDelete = computed(() => can(`collections.${PARTS}.delete`))
const { data, error, refresh } = await useFetch<{ items: Part[] }>(`/api/collections/${PARTS}`, { query: { perPage: 100, sort: 'title' }, default: () => ({ items: [] }) })
const kinds = computed(() => (['header', 'footer'] as const).map(kind => ({ kind, items: data.value.items.filter(part => (part.data.kind ?? 'header') === kind) })))

// ─── starting ones ───────────────────────────────────────────────────────────────────────────────

const starting = ref(false)
/** Creates SHADE's own header and footer, published as the defaults, on a site that has none. */
async function start() {
  starting.value = true
  try {
    await $fetch('/api/plugins/website/parts/start', { method: 'POST' })
    toast.add({ title: t('website.parts.started'), color: 'success' })
    await refresh()
  } catch (caught) {
    toast.add({ title: t('website.parts.startFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    starting.value = false
  }
}

// ─── a new one ───────────────────────────────────────────────────────────────────────────────────

const createOpen = ref(false)
const title = ref('')
const kind = ref<'header' | 'footer'>('header')
const creating = ref(false)
const kindItems = computed(() => [{ label: t('website.parts.header'), value: 'header' }, { label: t('website.parts.footer'), value: 'footer' }])

function openNew(chosen: 'header' | 'footer') {
  title.value = ''
  kind.value = chosen
  createOpen.value = true
}

/** Makes it with one element to build in, and opens it in the visual editor. */
async function create() {
  if (!title.value.trim()) return
  creating.value = true
  try {
    const content = { version: 2, nodes: [{ id: `${kind.value}-root`, type: 'element', tag: kind.value, children: [] }] }
    const created = await $fetch<Part>(`/api/collections/${PARTS}`, { method: 'POST', body: { data: { title: title.value.trim(), kind: kind.value, default: false, content } } })
    createOpen.value = false
    await navigateTo(`/plugins/website/parts/${created.id}/edit`)
  } catch (caught) {
    toast.add({ title: t('website.parts.createFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    creating.value = false
  }
}

// ─── the default, removing ───────────────────────────────────────────────────────────────────────

const busy = ref<string | null>(null)

async function makeDefault(part: Part) {
  busy.value = part.id
  try {
    await $fetch(`/api/plugins/website/parts/${part.id}/default`, { method: 'POST' })
    toast.add({ title: t('website.parts.madeDefault', { part: part.data.title ?? '' }), color: 'success' })
    await refresh()
  } catch (caught) {
    toast.add({ title: t('website.parts.defaultFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function remove(part: Part) {
  if (!await confirm({ title: t('website.parts.remove.title', { part: part.data.title ?? '' }), description: t('website.parts.remove.description'), confirmLabel: t('website.parts.remove.confirm'), danger: true })) return
  busy.value = part.id
  try {
    await $fetch(`/api/collections/${PARTS}/${part.id}`, { method: 'DELETE' })
    toast.add({ title: t('website.parts.removed', { part: part.data.title ?? '' }), color: 'success' })
    await refresh()
  } catch (caught) {
    // Still picked by pages: the message names them.
    toast.add({ title: t('website.parts.removeFailed'), description: apiErrorMessage(caught), color: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="website-parts">
    <template #header>
      <UDashboardNavbar :title="t('website.parts.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p class="max-w-3xl text-sm text-muted">
        {{ t('website.parts.intro') }}
      </p>
      <UAlert v-if="error" color="error" variant="subtle" :description="apiErrorMessage(error)" />
      <UEmpty
        v-else-if="!data.items.length"
        icon="i-lucide-panel-top"
        :title="t('website.parts.empty')"
        :description="mayCreate ? t('website.parts.emptyHelp') : undefined"
        :actions="mayCreate ? [{ label: t('website.parts.start'), icon: 'i-lucide-sparkles', loading: starting, onClick: start }] : []"
        data-testid="website-parts-empty"
      />
      <section v-for="group in kinds" v-else :key="group.kind" class="flex flex-col gap-3" :data-testid="`website-parts-${group.kind}`">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-semibold">
            {{ group.kind === 'header' ? t('website.parts.headers') : t('website.parts.footers') }}
          </h2>
          <UButton
            v-if="mayCreate"
            icon="i-lucide-plus"
            size="sm"
            color="neutral"
            variant="outline"
            :label="group.kind === 'header' ? t('website.parts.newHeader') : t('website.parts.newFooter')"
            :data-testid="`website-parts-new-${group.kind}`"
            @click="openNew(group.kind)"
          />
        </div>
        <p v-if="!group.items.length" class="text-sm text-muted">
          {{ group.kind === 'header' ? t('website.parts.noHeader') : t('website.parts.noFooter') }}
        </p>
        <ul v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <li v-for="part in group.items" :key="part.id" class="flex flex-col gap-2 rounded-lg p-4 ring ring-default" :data-testid="`website-part-${part.id}`">
            <div class="flex items-start gap-2">
              <UIcon :name="group.kind === 'header' ? 'i-lucide-panel-top' : 'i-lucide-panel-bottom'" class="mt-0.5 size-5 shrink-0 text-muted" />
              <h3 class="min-w-0 flex-1 truncate font-medium">
                {{ part.data.title || t('website.editor.untitled') }}
              </h3>
            </div>
            <div class="flex flex-wrap gap-1">
              <UBadge v-if="part.data.default" :label="t('website.parts.default')" color="primary" variant="subtle" size="sm" icon="i-lucide-star" />
              <UBadge v-if="part.meta.status === 'draft'" :label="t('website.parts.notPublished')" color="warning" variant="subtle" size="sm" />
              <UBadge v-else-if="part.meta.hasUnpublishedChanges" :label="t('website.parts.changed')" color="neutral" variant="subtle" size="sm" />
            </div>
            <div class="mt-auto flex flex-wrap gap-2">
              <UButton :to="`/plugins/website/parts/${part.id}/edit`" :label="mayUpdate ? t('website.parts.edit') : t('website.parts.view')" icon="i-lucide-pencil-ruler" size="sm" color="neutral" variant="outline" />
              <UButton
                v-if="mayUpdate && !part.data.default"
                :label="t('website.parts.makeDefault')"
                icon="i-lucide-star"
                size="sm"
                color="neutral"
                variant="ghost"
                :loading="busy === part.id"
                @click="makeDefault(part)"
              />
              <UButton v-if="mayDelete && !part.data.default" :label="t('website.parts.remove.button')" icon="i-lucide-trash-2" size="sm" color="neutral" variant="ghost" @click="remove(part)" />
            </div>
          </li>
        </ul>
      </section>
    </template>
  </UDashboardPanel>

  <UModal v-model:open="createOpen" :title="kind === 'header' ? t('website.parts.newHeader') : t('website.parts.newFooter')" :description="t('website.parts.newHelp')">
    <template #body>
      <form class="flex flex-col gap-4" @submit.prevent="create">
        <UFormField :label="t('website.parts.name')" required>
          <UInput v-model="title" class="w-full" autofocus data-testid="website-part-title" />
        </UFormField>
        <UFormField :label="t('website.parts.kind')">
          <USelect v-model="kind" :items="kindItems" class="w-full" />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton :label="t('website.common.cancel')" color="neutral" variant="ghost" @click="createOpen = false" />
          <UButton type="submit" :label="t('website.parts.create')" :loading="creating" :disabled="!title.trim()" />
        </div>
      </form>
    </template>
  </UModal>
</template>
