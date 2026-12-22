<script setup lang="ts">
import { LOCKABLE_FIELDS, type NodeLocks, type NodePatch, type TreeNode } from '@shadestack/tree'
import type { LibraryEntry } from '../shared/components'
import { attributesOf } from './editor'

/**
 * The selected node's locks (editor plan C6, decision website:0003), for designers: what builders and content editors can't
 * change on it. Keep in place (`structure`: it isn't moved or removed, and nothing is added to or taken from it), keep
 * its styles (`styles`: its classes, its own styles and its animations) and keep chosen settings (`properties`: all of
 * its attributes or properties, or single ones). The save checks them against the stored page, so a lock set here
 * holds once the page is saved.
 */
const props = defineProps<{ node: TreeNode, component?: LibraryEntry | undefined }>()
const emit = defineEmits<{ change: [patch: NodePatch] }>()
const { t, te } = useI18n()

const locks = computed<NodeLocks>(() => props.node.locks ?? {})
/** Whether anything is locked: the section then opens by itself. */
const anyLock = computed(() => locks.value.structure === true || locks.value.styles === true || !!locks.value.properties?.length)

/** The node's locks with `next` merged in; none left: no locks at all. */
function setLocks(next: Partial<NodeLocks>) {
  const merged: NodeLocks = { ...locks.value, ...next }
  const kept = Object.fromEntries(Object.entries(merged).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : value === true)))
  emit('change', { locks: Object.keys(kept).length ? kept : undefined } as NodePatch)
}

const fieldLabel = (field: string) => (te(`website.locks.fields.${field}`) ? t(`website.locks.fields.${field}`) : field)
const attributeLabel = (name: string) => (te(`website.editor.attributes.${name}`) ? t(`website.editor.attributes.${name}`) : name)

/** What may be locked: the node type's own fields, and an element's attributes and an instance's properties one by one. */
const items = computed(() => {
  const node: TreeNode = props.node
  const out: { label: string, value: string }[] = []
  for (const field of LOCKABLE_FIELDS[node.type]) {
    out.push({ label: fieldLabel(field), value: field })
    if (field === 'attributes' && node.type === 'element') {
      for (const [name] of attributesOf(node.tag)) out.push({ label: t('website.locks.attribute', { name: attributeLabel(name) }), value: `attributes.${name}` })
    }
    if (field === 'props' && node.type === 'component') {
      const properties = Object.entries(props.component?.props ?? {}) as [string, { label: string }][]
      for (const [name, property] of properties) out.push({ label: t('website.locks.property', { name: property.label }), value: `props.${name}` })
    }
  }
  return out
})
</script>

<template>
  <!-- Closed unless something is locked: most elements have no locks, and the switches take room. -->
  <details class="border-t border-default" :open="anyLock || undefined" data-testid="website-lock-settings">
    <summary class="cursor-pointer px-4 py-3 text-sm font-medium" :title="t('website.locks.help')">
      {{ t('website.locks.title') }}
    </summary>
    <div class="flex flex-col gap-3 px-4 pb-4">
    <p class="text-xs text-muted">
      {{ t('website.locks.help') }}
    </p>
    <USwitch
      :model-value="locks.structure === true"
      :label="t('website.locks.structure')"
      :description="t('website.locks.structureHelp')"
      data-testid="website-lock-structure"
      @update:model-value="(on: boolean) => setLocks({ structure: on })"
    />
    <USwitch
      v-if="node.type === 'element'"
      :model-value="locks.styles === true"
      :label="t('website.locks.styles')"
      :description="t('website.locks.stylesHelp')"
      @update:model-value="(on: boolean) => setLocks({ styles: on })"
    />
    <UFormField :label="t('website.locks.properties')">
      <USelectMenu
        :model-value="locks.properties ?? []"
        :items="items"
        value-key="value"
        multiple
        :placeholder="t('website.locks.nothingKept')"
        class="w-full"
        data-testid="website-lock-properties"
        @update:model-value="(fields: string[]) => setLocks({ properties: fields })"
      />
    </UFormField>
    </div>
  </details>
</template>
