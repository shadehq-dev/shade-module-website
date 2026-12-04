<script setup lang="ts">
import type { NodeTree } from '@shadestack/tree'
import type { AccessibilityCheck } from './editor/useSaving'
import type { SeoWarning } from '../shared/seo'

/**
 * Accessibility in the visual editor (editor plan C8, decision 0015): "Check the page" runs the check a publish runs
 * on the draft as it is now, saved or not, and lists its errors (which stop a publish) and warnings. One that is about
 * an element of the page selects it (`select`). A refused publish opens it with what the publish said (`refusal`)
 * and checks again; a publish with warnings, which never stop it (decision 0015), opens it with them (`published`). A
 * header's or footer's (`part`) is checked alone, around an empty page, in its own words. A page's check also lists
 * the search engine warnings on its saved fields (title, description, noindex, canonical), which never stop a publish.
 */
interface Props {
  pageId: string
  /** A header's or footer's draft, `pageId` its id: checked alone, as its publish checks it. */
  part?: boolean
  tree: NodeTree
  /** What a refused publish said, shown above the check's own list. */
  refusal: readonly string[]
  /** What the check found on what was just published, when it has warnings: listed until the next check. */
  published?: AccessibilityCheck | null
}
const props: Props = defineProps<Props>()
const emit = defineEmits<{ select: [nodeId: string] }>()
const { t } = useI18n()
/** A text of the panel, a header's or footer's own wording where it has one. */
const say = (key: string) => t(props.part && ['help', 'check', 'refused', 'timeout', 'cannotCheck'].includes(key) ? `website.a11y.part.${key}` : `website.a11y.${key}`)

const result = ref<AccessibilityCheck | null>(props.published ?? null)
watch(() => props.published, (found) => {
  if (found) result.value = found
})

/** The search engine warnings of a page's saved fields, read with each check; none for a header or footer. */
const seo = ref<SeoWarning[] | null>(null)

const { busy: checking, run: check } = useApiAction(async () => {
  const [found, lint] = await Promise.all([
    $fetch<AccessibilityCheck>(`/api/packages/website/${props.part ? 'parts' : 'pages'}/${props.pageId}/accessibility/check`, { method: 'POST', body: { tree: props.tree } }),
    props.part ? null : $fetch<{ warnings: SeoWarning[] }>(`/api/packages/website/pages/${props.pageId}/seo`)
  ])
  result.value = found
  seo.value = lint?.warnings ?? null
}, { failed: () => say('cannotCheck') })
/** A refusal's words in the admin's language, for the template (host names resolve in the script). */
const said = (message: string) => serverMessage(message)
defineExpose({ check })
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-draft-accessibility">
    <p class="text-xs text-muted">
      {{ say('help') }}
    </p>
    <UAlert v-if="refusal.length" color="error" variant="subtle" icon="i-lucide-circle-x" :title="say('refused')">
      <template #description>
        <ul class="list-disc ps-4">
          <li v-for="message in refusal" :key="message">
            {{ said(message) }}
          </li>
        </ul>
      </template>
    </UAlert>
    <UAlert v-if="published" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="t('website.a11y.published')" :description="t('website.a11y.publishedHelp')" data-testid="website-a11y-published" />
    <UButton :label="say('check')" icon="i-lucide-scan-eye" :loading="checking" class="self-start" data-testid="website-a11y-check" @click="check" />
    <template v-if="result">
      <p v-if="result.status === 'timeout' || result.status === 'failed'" class="text-sm text-error">
        {{ say(result.status) }}
      </p>
      <p v-else-if="!result.errors.length && !result.warnings.length" class="text-sm text-success">
        {{ t('website.a11y.none') }}
      </p>
      <template v-for="kind in (['errors', 'warnings'] as const)" :key="kind">
        <section v-if="result[kind].length" class="flex flex-col gap-1.5">
          <h3 class="text-sm font-medium">
            {{ t(`website.a11y.${kind}`, result[kind].length) }}
          </h3>
          <ul class="flex flex-col gap-1">
            <li v-for="(issue, index) in result[kind]" :key="`${kind}-${index}`">
              <component
                :is="issue.nodeId ? 'button' : 'div'"
                :type="issue.nodeId ? 'button' : undefined"
                class="flex w-full items-start gap-2 rounded-md px-2 py-1 text-start text-sm"
                :class="issue.nodeId ? 'hover:bg-elevated' : ''"
                :data-testid="`website-a11y-${kind}-${index}`"
                @click="issue.nodeId && emit('select', issue.nodeId)"
              >
                <UIcon :name="kind === 'errors' ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert'" class="mt-0.5 size-4 shrink-0" :class="kind === 'errors' ? 'text-error' : 'text-warning'" />
                <span>{{ issue.message }}</span>
              </component>
            </li>
          </ul>
        </section>
      </template>
    </template>
    <section v-if="seo" class="flex flex-col gap-1.5" data-testid="website-seo-lint">
      <h3 class="text-sm font-medium">
        {{ t('website.seo.title') }}
      </h3>
      <p v-if="!seo.length" class="text-sm text-success">
        {{ t('website.seo.none') }}
      </p>
      <p v-else class="text-xs text-muted">
        {{ t('website.seo.help') }}
      </p>
      <ul class="flex flex-col gap-1">
        <li v-for="warning in seo" :key="warning.rule" class="flex items-start gap-2 px-2 py-1 text-sm" :data-testid="`website-seo-${warning.rule}`">
          <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0 text-warning" />
          <span>{{ t(`website.seo.rules.${warning.rule}`, warning.params ?? {}) }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>
