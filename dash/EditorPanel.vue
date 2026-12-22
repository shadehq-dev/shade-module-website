<script setup lang="ts">
/**
 * Beside a page's form: open the page in the website editor's canvas (editor plan C1, decision website:0002), where the page
 * shows as the site renders it, at each breakpoint and in each colour mode.
 */
// What an entry panel gets (the SDK's ModulePanelProps), spelled out: the SFC compiler reads props from this file.
const props = defineProps<{ collection: string, entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object } }>()
const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-2 text-sm" data-testid="website-editor-panel">
    <p class="text-muted">
      {{ t('website.panels.editorHelp') }}
    </p>
    <UButton
      icon="i-lucide-panels-top-left"
      :label="t('website.panels.openEditor')"
      :to="`/modules/website/pages/${props.entry.id}/edit`"
      class="self-start"
    />
  </div>
</template>
