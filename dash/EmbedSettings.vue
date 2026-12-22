<script setup lang="ts">
import { MAX_EMBED, type EmbedNode, type NodePatch } from '@shadestack/tree'

/**
 * A raw HTML embed's settings (editor plan rule 1, C5b): the HTML, for what no element or component covers (a map, a
 * booking widget's snippet). Scripts, event handlers and script links are refused when saved, and the rest is cleaned
 * when the page is shown. Adding or changing one is a permission of its own (`website.embeds.manage`); anyone else sees
 * it and saves the page with it as it is.
 */
const props = defineProps<{ node: EmbedNode, editable: boolean, mayEmbed: boolean }>()
const emit = defineEmits<{ change: [patch: NodePatch] }>()
const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-embed-settings">
    <p class="text-xs text-muted">
      {{ t('website.embed.help') }}
    </p>
    <UAlert v-if="!mayEmbed" color="neutral" variant="subtle" icon="i-lucide-lock" :description="t('website.embed.locked')" />
    <UFormField :label="t('website.embed.html')" :help="t('website.embed.limit', { count: MAX_EMBED })">
      <UTextarea
        :model-value="props.node.html"
        :rows="10"
        :maxlength="MAX_EMBED"
        :disabled="!editable || !mayEmbed"
        autoresize
        class="w-full font-mono"
        data-testid="website-embed-html"
        @change="(event: Event) => emit('change', { html: (event.target as HTMLTextAreaElement).value } as NodePatch)"
      />
    </UFormField>
  </div>
</template>
