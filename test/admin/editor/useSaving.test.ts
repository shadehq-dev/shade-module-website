import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import type { PageEntry, SavingOptions } from '../../../admin/editor/useSaving.ts'

/*
 * Saving in the website editor (SHADE state machines audit, S1): what is typed while a save is on its way stays, a
 * save in conflict sends nothing, and reading the page again starts the undo history over. Nuxt's auto-imports (`ref`,
 * `watch`, `useTemplateRef`) are plain stand-ins here (the plugin has no Vue of its own); `$fetch` answers what each test says.
 */

const ref = <T>(value: T) => ({ value })
const watch = () => {}
const computed = <T>(get: () => T) => ({ get value() { return get() } })

let useSaving: typeof import('../../../admin/editor/useSaving.ts').useSaving
beforeAll(async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useTemplateRef', () => ref(null))
  useSaving = (await import('../../../admin/editor/useSaving.ts')).useSaving
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useTemplateRef', () => ref(null))
})

const treeOf = (text: string): NodeTree => ({ version: SCHEMA_VERSION, nodes: [{ id: 'p', type: 'element', tag: 'p', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: text } } }] }] } as NodeTree)
const page = (tree: NodeTree): PageEntry => ({ id: 'home', data: { title: 'Home', content: tree }, meta: { latestVersionId: 'v1' } })

function editor(start: NodeTree) {
  const saved = ref(start)
  const draft = ref(start)
  const entry = ref<PageEntry | null | undefined>(page(start))
  const treeDirty = computed(() => draft.value !== saved.value)
  const resetHistory = vi.fn()
  const options = {
    id: ref('home'), componentName: ref(null), isComponent: ref(false), isPart: ref(false), collection: ref('website-pages'), editable: ref(true),
    entry, component: ref(null), refreshEntry: async () => {}, refreshLibrary: async () => {}, treeId: ref('page:home'),
    saved, draft, savedSheet: ref({}), sheet: ref({}), savedInteractions: ref([]), interactions: ref([]), savedMeta: ref(null), meta: ref(null), metaOf: () => null,
    treeDirty, stylesDirty: ref(false), interactionsDirty: ref(false), metaDirty: ref(false), dirty: treeDirty, placedSlots: ref([]), mayPublish: ref(true),
    showing: ref(null), selected: ref(new Set<string>()), sendChange: vi.fn(), resetHistory,
    t: (key: string) => key, toast: { add: vi.fn() }, confirm: async () => true, apiErrorOf: (error: unknown) => error as { code?: string }, errorMessage: () => ''
  } as unknown as SavingOptions
  return { saving: useSaving(options), saved, draft, entry, resetHistory }
}

describe('saving in the website editor', () => {
  it('keeps what was typed while the save was on its way', async () => {
    const first = treeOf('Hello')
    const { saving, saved, draft } = editor(treeOf('Hi'))
    draft.value = first
    let answer!: (entry: PageEntry) => void
    vi.stubGlobal('$fetch', () => new Promise<PageEntry>((resolve) => {
      answer = resolve
    }))
    const done = saving.save()
    // Typed after Save, before the answer.
    const typed = treeOf('Hello there')
    draft.value = typed
    const stored = treeOf('Hello')
    answer(page(stored))
    await done
    expect(saved.value).toBe(stored)
    expect(draft.value).toBe(typed)
  })

  it('sends nothing while in conflict: Reload first', async () => {
    const { saving, draft } = editor(treeOf('Hi'))
    draft.value = treeOf('Mine')
    vi.stubGlobal('$fetch', () => Promise.reject(Object.assign(new Error('changed'), { code: 'CONFLICT' })))
    await saving.save()
    expect(saving.conflict.value).toBe(true)
    const fetch = vi.fn()
    vi.stubGlobal('$fetch', fetch)
    await saving.save()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('starts the undo history over when the page is read again or a version restored', async () => {
    const { saving, resetHistory } = editor(treeOf('Hi'))
    await saving.reload()
    await saving.restored()
    expect(resetHistory).toHaveBeenCalledTimes(2)
  })
})
