<script setup lang="ts">
import { isBinding, type Binding, type Expression, type NodePatch, type TreeNode, type Value } from '@shadestack/tree'
import type { AttributeSpec } from '@shadestack/tree/html'
import { attributeType, formulaOf } from './bindings'
import { attributesOf, flagOf, settingSection, tagChoices } from './editor'
import { mediaFileField } from './media-files'
import SegmentedButtons from './SegmentedButtons.vue'
import { attributeItems, fromSelect, toSelect } from './select-none'

/**
 * The selected node's settings (editor plan C3): an element's tag (among its family: a heading's levels), its
 * attributes as its tag allows them (a link's page or address, an image's file and description, a video's file from
 * the media library or an address; `parentTag` says whether a `source` is a video's or an audio's) and a text's words, in the
 * language being edited (`locale`). A change is made when a field is left or a choice is made, as one step of the
 * editor's history (`change` with the node's new fields); the page's rules check it there. What comes from data
 * (editor plan C4) shows its formula here and is changed in the Data tab (`bind`, with the attribute's name, or
 * `value` for a text); an attribute that may come from data has a button that goes there. A field the editor's role
 * may not change, or a lock keeps (`locked`, by the field's name: `tag`, `attributes.href`, `value`; C6), is read-only.
 */
const props = defineProps<{ node: TreeNode, locale: string, editable: boolean, locked?: (field: string) => boolean, parentTag?: string }>()
const emit = defineEmits<{ change: [patch: NodePatch], bind: [name: string] }>()
const { t, te } = useI18n()

type Literal = { kind: 'literal', value: unknown }
const literalOf = (value: unknown): unknown => ((value as Literal | undefined)?.kind === 'literal' ? (value as Literal).value : undefined)
/** The formula of a value that comes from data, or null for a fixed one. */
const formulaFor = (value: unknown): string | null => (value && typeof value === 'object' && isBinding(value as Value<unknown>) ? formulaOf((value as Binding).expression) : null)

/** Whether `field` can't be changed here: nothing can, or the role or a lock keeps it. */
const off = (field: string) => !props.editable || !!props.locked?.(field)

const element = computed(() => (props.node.type === 'element' ? props.node : null))
const attributes = computed(() => (element.value ? attributesOf(element.value.tag) : []))
/**
 * The attributes in their sections (`settingSection`): the main list, then Accessibility and Advanced, each closed
 * unless one of its attributes is set; a section with nothing for this tag is left out.
 */
const sections = computed(() => (['main', 'accessibility', 'advanced'] as const)
  .map(key => ({ key, attributes: attributes.value.filter(([name]) => settingSection(name) === key) }))
  .filter(section => section.attributes.length))
const anySet = (list: readonly [string, AttributeSpec][]) => list.some(([name]) => element.value?.attributes?.[name] !== undefined)
/** An attribute's choices: none, then its values, each by its name in the editor when it has one (`_blank`: New tab). */
const choiceItems = (name: string, spec: AttributeSpec) => attributeItems(spec, t('website.editor.settings.none'))
  .map(item => (te(`website.editor.values.${name}.${item.value}`) ? { ...item, label: t(`website.editor.values.${name}.${item.value}`) } : item))
/** A choice of at most this many (with None) is buttons side by side; more stay a menu. */
const BUTTONS_MAX = 5
const tagItems = computed(() => (element.value ? tagChoices(element.value.tag).map(tag => ({ label: `<${tag}>`, value: tag })) : []))
/** An attribute's name in the editor: the tag's own (`video_src`) when it has one, else the attribute's. */
const label = (name: string) => {
  const own = `website.editor.attributes.${element.value?.tag ?? ''}_${name}`
  if (te(own)) return t(own)
  return te(`website.editor.attributes.${name}`) ? t(`website.editor.attributes.${name}`) : name
}

/** What each field shows, as typed: read again from the node whenever it, or the language, changes. */
const values = ref<Record<string, string>>({})
watch(() => [props.node, props.locale] as const, () => {
  const next: Record<string, string> = {}
  if (props.node.type === 'text') next.value = String((literalOf(props.node.value) as Record<string, string> | undefined)?.[props.locale] ?? '')
  for (const [name, spec] of attributes.value) {
    const value = literalOf(element.value?.attributes?.[name])
    next[name] = spec.kind === 'text' ? String((value as Record<string, string> | undefined)?.[props.locale] ?? '') : typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }
  values.value = next
}, { immediate: true })

/** The element's attributes with `name` set to `value` (a literal), or without it for `undefined`. */
function withAttribute(name: string, value: unknown): NodePatch {
  const current = { ...(element.value?.attributes ?? {}) }
  if (value === undefined) delete current[name]
  else current[name] = { kind: 'literal', value } as never
  return { attributes: current } as NodePatch
}

/** A text attribute in the language being edited; the other languages keep theirs. Empty in all of them: gone. */
function translated(name: string, typed: string): unknown {
  const current = { ...((literalOf(element.value?.attributes?.[name]) ?? {}) as Record<string, string>) }
  if (typed) current[props.locale] = typed
  else delete current[props.locale]
  return Object.keys(current).length ? current : undefined
}

function commitAttribute(name: string, spec: AttributeSpec) {
  const typed = values.value[name]?.trim() ?? ''
  const value = spec.kind === 'text' ? translated(name, typed) : spec.kind === 'number' ? (typed === '' ? undefined : Number(typed)) : typed || undefined
  if (JSON.stringify(value) !== JSON.stringify(literalOf(element.value?.attributes?.[name]))) emit('change', withAttribute(name, value))
}

function commitText() {
  if (props.node.type !== 'text') return
  const current = { ...((literalOf(props.node.value) ?? {}) as Record<string, string>) }
  const typed = values.value.value ?? ''
  if (current[props.locale] === typed) return
  current[props.locale] = typed
  emit('change', { value: { kind: 'literal', value: current } } as NodePatch)
}

const imageOf = (name: string) => {
  const value = literalOf(element.value?.attributes?.[name])
  return value && typeof value === 'object' && 'mediaId' in value ? value as { mediaId: string } : null
}
const imageField = (name: string) => ({ kind: 'image' as const, name, label: label(name) })
const fileField = (name: string, spec: AttributeSpec & { kind: 'media' }) => mediaFileField(name, label(name), spec, props.parentTag)

/**
 * A link's `href` as the link picker shows it: a page (by id, its address in each language the renderer's) or an
 * address, opening in a new tab when the element's `target` is `_blank`.
 */
type Link = { kind: 'entry', collection: string, id: string, anchor?: string, newTab: boolean } | { kind: 'url', url: string, newTab: boolean }
const linkOf = (name: string): Link | null => {
  const value = literalOf(element.value?.attributes?.[name])
  const newTab = literalOf(element.value?.attributes?.target) === '_blank'
  if (typeof value === 'string') return { kind: 'url', url: value, newTab }
  if (!value || typeof value !== 'object' || (value as { kind?: unknown }).kind !== 'entry') return null
  const { collection, id, anchor } = value as { collection: string, id: string, anchor?: string }
  return { kind: 'entry', collection, id, ...(anchor ? { anchor } : {}), newTab }
}
const linkField = (name: string) => ({ kind: 'link' as const, name, label: label(name) })
/** The element with `name` set to what the picker chose, and `target` following its new tab (none: both gone). */
function withLink(name: string, link: Link | null): NodePatch {
  const current = { ...(element.value?.attributes ?? {}) }
  if (!link) delete current[name]
  else current[name] = { kind: 'literal', value: link.kind === 'url' ? link.url : { kind: 'entry', collection: link.collection, id: link.id, ...(link.anchor ? { anchor: link.anchor } : {}) } } as never
  if (link?.newTab) current.target = { kind: 'literal', value: '_blank' } as never
  else if (literalOf(current.target) === '_blank') delete current.target
  return { attributes: current } as NodePatch
}
/** An attribute with listed values: none, then each of them. */
</script>

<template>
  <div class="flex flex-col gap-4 p-4" data-testid="website-element-settings">
    <template v-if="element">
      <UFormField v-if="tagItems.length > 1" :label="t('website.editor.settings.tag')">
        <USelect
          :model-value="element.tag"
          :items="tagItems"
          :disabled="off('tag')"
          class="w-full"
          @update:model-value="(tag: string) => tag !== element!.tag && emit('change', { tag } as NodePatch)"
        />
      </UFormField>
      <!-- The main settings, then Accessibility and Advanced, closed unless one of theirs is set. -->
      <component
        :is="section.key === 'main' ? 'div' : 'details'"
        v-for="section in sections"
        :key="section.key"
        :open="section.key !== 'main' && anySet(section.attributes) ? true : undefined"
        :class="section.key === 'main' ? 'contents' : 'rounded-md border border-default'"
        :data-testid="`website-settings-${section.key}`"
      >
        <summary v-if="section.key !== 'main'" class="cursor-pointer px-3 py-2 text-sm font-medium">
          {{ t(`website.editor.settings.${section.key}`) }}
        </summary>
        <div :class="section.key === 'main' ? 'contents' : 'flex flex-col gap-4 px-3 pb-3'">
          <template v-for="[name, spec] in section.attributes" :key="name">
            <UFormField v-if="formulaFor(element.attributes?.[name])" :label="label(name)">
              <div class="flex items-center gap-2">
                <code class="min-w-0 flex-1 truncate rounded-sm bg-elevated px-2 py-1 text-xs">= {{ formulaFor(element.attributes?.[name]) }}</code>
                <UButton :label="t('website.data.change')" icon="i-lucide-variable" color="neutral" variant="outline" size="xs" @click="emit('bind', name)" />
              </div>
            </UFormField>
            <UFormField v-else-if="spec.kind === 'image' && !off(`attributes.${name}`)" :label="label(name)">
              <FieldImage
                :model-value="imageOf(name)"
                :field="imageField(name)"
                @update:model-value="(image: { mediaId: string } | null | undefined) => emit('change', withAttribute(name, image ?? undefined))"
              />
            </UFormField>
            <UFormField v-else-if="spec.kind === 'media' && !off(`attributes.${name}`)" :label="label(name)">
              <!-- From data: the button beside the field's name, here and below, instead of one beside each field. -->
              <template v-if="attributeType(spec)" #hint>
                <UButton icon="i-lucide-variable" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.bind', { name: label(name) })" :title="t('website.data.bind', { name: label(name) })" :data-testid="`website-bind-${name}`" @click="emit('bind', name)" />
              </template>
              <div class="flex flex-col gap-2" :data-testid="`website-media-${name}`">
                <FieldFile
                  :model-value="imageOf(name)"
                  :field="fileField(name, spec)"
                  @update:model-value="(file: { mediaId: string } | null | undefined) => emit('change', withAttribute(name, file ?? undefined))"
                />
                <!-- Or an address: another host's video (over https), or a file on the site. -->
                <UInput
                  v-if="!imageOf(name)"
                  v-model="values[name]"
                  type="url"
                  :placeholder="t('website.editor.settings.orAddress')"
                  :aria-label="t('website.editor.settings.address', { name: label(name) })"
                  class="w-full"
                  @change="commitAttribute(name, spec)"
                />
              </div>
            </UFormField>
            <!-- An attribute that is on or off (aria-hidden): a switch, with what it asks of the page below it. -->
            <UFormField
              v-else-if="flagOf(spec) !== null"
              :label="label(name)"
              :help="te(`website.editor.help.${name}`) ? t(`website.editor.help.${name}`) : undefined"
              :data-testid="`website-setting-${name}`"
            >
              <USwitch
                :model-value="literalOf(element.attributes?.[name]) === flagOf(spec)"
                :disabled="off(`attributes.${name}`)"
                @update:model-value="(on: boolean) => emit('change', withAttribute(name, on ? flagOf(spec)! : undefined))"
              />
            </UFormField>
            <UFormField v-else-if="spec.kind === 'boolean'" :label="label(name)">
              <USwitch
                :model-value="literalOf(element.attributes?.[name]) === true"
                :disabled="off(`attributes.${name}`)"
                @update:model-value="(on: boolean) => emit('change', withAttribute(name, on || undefined))"
              />
            </UFormField>
            <UFormField v-else-if="spec.kind === 'url' && spec.entries && !off(`attributes.${name}`)" :label="label(name)">
              <template v-if="attributeType(spec)" #hint>
                <UButton icon="i-lucide-variable" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.bind', { name: label(name) })" :title="t('website.data.bind', { name: label(name) })" :data-testid="`website-bind-${name}`" @click="emit('bind', name)" />
              </template>
              <div :data-testid="`website-link-${name}`">
                <FieldLink
                  :model-value="linkOf(name)"
                  :field="linkField(name)"
                  @update:model-value="(link: Link | null | undefined) => emit('change', withLink(name, link ?? null))"
                />
              </div>
            </UFormField>
            <UFormField v-else-if="spec.kind === 'enum'" :label="label(name)">
              <template v-if="editable && attributeType(spec)" #hint>
                <UButton icon="i-lucide-variable" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.bind', { name: label(name) })" :title="t('website.data.bind', { name: label(name) })" :data-testid="`website-bind-${name}`" @click="emit('bind', name)" />
              </template>
              <SegmentedButtons
                v-if="choiceItems(name, spec).length <= BUTTONS_MAX"
                :model-value="toSelect(String(literalOf(element.attributes?.[name]) ?? ''))"
                :items="choiceItems(name, spec)"
                :label="label(name)"
                :disabled="off(`attributes.${name}`)"
                @update:model-value="(value: string) => emit('change', withAttribute(name, fromSelect(value) || undefined))"
              />
              <USelect
                v-else
                :model-value="toSelect(String(literalOf(element.attributes?.[name]) ?? ''))"
                :items="choiceItems(name, spec)"
                :disabled="off(`attributes.${name}`)"
                class="w-full"
                @update:model-value="(value: string) => emit('change', withAttribute(name, fromSelect(value) || undefined))"
              />
            </UFormField>
            <UFormField v-else :label="label(name)">
              <template #hint>
                <span class="flex items-center gap-1">
                  <UBadge v-if="spec.kind === 'text'" :label="locale" color="neutral" variant="subtle" size="sm" icon="i-lucide-languages" :title="t('website.editor.settings.translated')" />
                  <UButton v-if="editable && attributeType(spec)" icon="i-lucide-variable" color="neutral" variant="ghost" size="xs" :aria-label="t('website.data.bind', { name: label(name) })" :title="t('website.data.bind', { name: label(name) })" :data-testid="`website-bind-${name}`" @click="emit('bind', name)" />
                </span>
              </template>
              <UInput
                v-model="values[name]"
                :type="spec.kind === 'number' ? 'number' : 'text'"
                :disabled="off(`attributes.${name}`)"
                class="w-full"
                @change="commitAttribute(name, spec)"
              />
            </UFormField>
          </template>
        </div>
      </component>
    </template>
    <UFormField v-else-if="node.type === 'text' && formulaFor(node.value)" :label="t('website.editor.settings.text')">
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate rounded-sm bg-elevated px-2 py-1 text-xs">= {{ formulaFor(node.value) }}</code>
        <UButton :label="t('website.data.change')" icon="i-lucide-variable" color="neutral" variant="outline" size="xs" @click="emit('bind', 'value')" />
      </div>
    </UFormField>
    <UFormField v-else-if="node.type === 'text'" :label="t('website.editor.settings.text')" :hint="locale">
      <UTextarea
        v-model="values.value"
        :rows="4"
        autoresize
        :disabled="off('value')"
        class="w-full"
        @change="commitText"
      />
    </UFormField>
  </div>
</template>
