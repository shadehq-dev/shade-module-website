<script setup lang="ts">
import type { NodeTree } from '@shadestack/tree'

/**
 * Accessibility in the visual editor (editor plan C8, decision 0016): "Check the page" runs the check a publish runs
 * on the draft as it is now, saved or not, and lists its errors (which stop a publish) and warnings. One that is about
 * an element of the page selects it (`select`). A refused publish opens it with what the publish said (`refusal`)
 * and checks again.
 */
interface Props {
  pageId: string
  tree: NodeTree
  /** What a refused publish said, shown above the check's own list. */
  refusal: readonly string[]
}
const props: Props = defineProps<Props>()
const emit = defineEmits<{ select: [nodeId: string] }>()
const { t } = useI18n()
const toast = useToast()

interface Issue { rule: string, message: string, nodeId?: string }
interface Check { status: 'done' | 'invalid' | 'timeout' | 'failed', errors: Issue[], warnings: Issue[] }

const checking = ref(false)
const result = ref<Check | null>(null)

async function check() {
  checking.value = true
  try {
    result.value = await $fetch<Check>(`/api/plugins/website/pages/${props.pageId}/accessibility/check`, { method: 'POST', body: { tree: props.tree } })
  } catch (error) {
    toast.add({ title: t('website.a11y.cannotCheck'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}
/** A refusal's words in the admin's language, for the template (host names resolve in the script). */
const said = (message: string) => serverMessage(message)
defineExpose({ check })
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-draft-accessibility">
    <p class="text-xs text-muted">
      {{ t('website.a11y.help') }}
    </p>
    <UAlert v-if="refusal.length" color="error" variant="subtle" icon="i-lucide-circle-x" :title="t('website.a11y.refused')">
      <template #description>
        <ul class="list-disc ps-4">
          <li v-for="message in refusal" :key="message">
            {{ said(message) }}
          </li>
        </ul>
      </template>
    </UAlert>
    <UButton :label="t('website.a11y.check')" icon="i-lucide-scan-eye" :loading="checking" class="self-start" data-testid="website-a11y-check" @click="check" />
    <template v-if="result">
      <p v-if="result.status === 'timeout' || result.status === 'failed'" class="text-sm text-error">
        {{ t(`website.a11y.${result.status}`) }}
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
  </div>
</template>
