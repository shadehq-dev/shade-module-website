import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import type { Interaction } from '@shadestack/interactions'
import { emptyStyleSheet, type StyleSheet } from '@shadestack/styles'
import type { PageEntry, SavingOptions } from '../../../admin/editor/useSaving.ts'

/*
 * Saving in the website editor (SHADE state machines audit, S1): what is typed while a save is on its way stays, a
 * save in conflict sends nothing, and reading the page again starts the undo history over. Nuxt's auto-imports (`ref`,
 * `watch`, `useTemplateRef`) are plain stand-ins here (the module has no Vue of its own); `$fetch` answers what each test says.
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
  // The styles and the interactions, as the editor holds them: dirty when the draft is not the saved object.
  const savedSheet = ref<StyleSheet>(emptyStyleSheet())
  const sheet = ref<StyleSheet>(savedSheet.value)
  const styleRevision = ref<string | null>('r1')
  const savedInteractions = ref<readonly Interaction[]>([])
  const interactions = ref<readonly Interaction[]>(savedInteractions.value)
  const stylesDirty = computed(() => sheet.value !== savedSheet.value)
  const interactionsDirty = computed(() => interactions.value !== savedInteractions.value)
  const dirty = computed(() => treeDirty.value || stylesDirty.value || interactionsDirty.value)
  const toast = { add: vi.fn() }
  const resetHistory = vi.fn()
  const options = {
    id: ref('home'), componentName: ref(null), isComponent: ref(false), isPart: ref(false), collection: ref('website-pages'), editable: ref(true),
    entry, component: ref(null), refreshEntry: async () => {}, refreshLibrary: async () => {}, treeId: ref('page:home'),
    saved, draft, savedSheet, sheet, styleRevision, savedInteractions, interactions, savedMeta: ref(null), meta: ref(null), metaOf: () => null,
    treeDirty, stylesDirty, interactionsDirty, metaDirty: ref(false), dirty, placedSlots: ref([]), mayPublish: ref(true),
    showing: ref(null), selected: ref(new Set<string>()), sendChange: vi.fn(), resetHistory,
    t: (key: string) => key, toast, confirm: async () => true, apiErrorOf: (error: unknown) => error as { code?: string }, errorMessage: () => ''
  } as unknown as SavingOptions
  return { saving: useSaving(options), saved, draft, entry, resetHistory, savedSheet, sheet, styleRevision, savedInteractions, interactions, toast }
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

  const conflictError = () => Object.assign(new Error('changed'), { code: 'CONFLICT' })
  /** Answers each address as the test says; a request nobody answers fails. */
  const answers = (by: Record<string, unknown>) => vi.fn((url: string) => (url in by ? Promise.resolve(by[url]) : Promise.reject(new Error(`no answer for ${url}`))))
  const STYLES = '/api/packages/website/styles'
  const INTERACTIONS = '/api/packages/website/interactions/page:home'

  it('reads the styles and the interactions again on reload and restore, saved and draft alike, and leaves conflict', async () => {
    const { saving, sheet, savedSheet, interactions, savedInteractions, styleRevision } = editor(treeOf('Hi'))
    sheet.value = { ...emptyStyleSheet(), base: 'mobile-first' }
    interactions.value = [{ id: 'mine' } as Interaction]
    const theirs = { ...emptyStyleSheet(), classes: [{ id: 'note', name: 'Note', rules: [] }] }
    const theirInteractions = [{ id: 'theirs' } as Interaction]
    vi.stubGlobal('$fetch', answers({ [STYLES]: { ...theirs, revision: 'r2' }, [INTERACTIONS]: theirInteractions }))
    saving.conflict.value = true
    await saving.reload()
    expect(sheet.value).toEqual(theirs)
    expect(savedSheet.value).toBe(sheet.value)
    expect(styleRevision.value).toBe('r2')
    expect(interactions.value).toBe(theirInteractions)
    expect(savedInteractions.value).toBe(theirInteractions)
    expect(saving.conflict.value).toBe(false)

    // After a restore the same, and a conflict is over.
    saving.conflict.value = true
    vi.stubGlobal('$fetch', answers({ [STYLES]: { ...emptyStyleSheet(), revision: 'r3' }, [INTERACTIONS]: [] }))
    await saving.restored()
    expect(styleRevision.value).toBe('r3')
    expect(savedSheet.value).toBe(sheet.value)
    expect(saving.conflict.value).toBe(false)
  })

  it('saves the styles against the revision they were read at, and keeps the revision it gets back', async () => {
    const { saving, sheet, savedSheet, styleRevision } = editor(treeOf('Hi'))
    sheet.value = { ...emptyStyleSheet(), base: 'mobile-first' }
    const fetch = answers({ [STYLES]: { ...emptyStyleSheet(), base: 'mobile-first', revision: 'r2' } })
    vi.stubGlobal('$fetch', fetch)
    await saving.save()
    expect(fetch).toHaveBeenCalledWith(STYLES, { method: 'PUT', body: { ...emptyStyleSheet(), base: 'mobile-first', revision: 'r1' } })
    expect(styleRevision.value).toBe('r2')
    expect(savedSheet.value).toBe(sheet.value)
  })

  it('puts the editor in conflict when the styles were saved by someone else, and sends nothing more', async () => {
    const { saving, sheet, savedSheet } = editor(treeOf('Hi'))
    sheet.value = { ...emptyStyleSheet(), base: 'mobile-first' }
    const fetch = vi.fn(() => Promise.reject(conflictError()))
    vi.stubGlobal('$fetch', fetch)
    await saving.save()
    expect(saving.conflict.value).toBe(true)
    expect(savedSheet.value).not.toBe(sheet.value)
    await saving.save()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stores no interactions when the page was saved by someone else: they name the version read, and the page save never follows', async () => {
    const { saving, draft, interactions } = editor(treeOf('Hi'))
    draft.value = treeOf('Mine')
    interactions.value = [{ id: 'mine' } as Interaction]
    const fetch = vi.fn((_url: string, _options?: unknown) => Promise.reject(conflictError()))
    vi.stubGlobal('$fetch', fetch)
    await saving.save()
    expect(saving.conflict.value).toBe(true)
    // One request, the interactions', based on the version the page was read at; the page's own save was never sent.
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(INTERACTIONS, expect.objectContaining({ method: 'PUT', body: expect.objectContaining({ baseVersionId: 'v1' }) }))
  })

  it('has Publish wait for the save that is running', async () => {
    const { saving, draft, toast } = editor(treeOf('Hi'))
    draft.value = treeOf('Mine')
    const requests: string[] = []
    let answer!: (entry: PageEntry) => void
    vi.stubGlobal('$fetch', (url: string) => {
      requests.push(url)
      if (url.includes('accessibility')) return Promise.resolve({ status: 'done', errors: [], warnings: [] })
      return url.endsWith('/publish') ? Promise.resolve({}) : new Promise<PageEntry>((resolve) => {
        answer = resolve
      })
    })
    const save = saving.save()
    const publish = saving.publish()
    answer(page(draft.value))
    await Promise.all([save, publish])
    // One save, then the publish; no "save first" message.
    expect(requests.slice(0, 2)).toEqual(['/api/collections/website-pages/home', '/api/collections/website-pages/home/publish'])
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'website.publish.saveFirst' }))
  })

  it('says why Publish did nothing: edits made during the save, or a conflict', async () => {
    const { saving, draft, toast } = editor(treeOf('Hi'))
    draft.value = treeOf('Mine')
    let answer!: (entry: PageEntry) => void
    const fetch = vi.fn(() => new Promise<PageEntry>((resolve) => {
      answer = resolve
    }))
    vi.stubGlobal('$fetch', fetch)
    const publish = saving.publish()
    // Typed after Save, before the answer.
    draft.value = treeOf('Mine, and more')
    answer(page(treeOf('Mine')))
    await publish
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({ title: 'website.publish.saveFirst', color: 'warning' }))

    saving.conflict.value = true
    await saving.publish()
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({ title: 'website.publish.inConflict' }))
  })

  it('starts the undo history over when the page is read again or a version restored', async () => {
    const { saving, resetHistory } = editor(treeOf('Hi'))
    vi.stubGlobal('$fetch', answers({ [STYLES]: { ...emptyStyleSheet(), revision: null }, [INTERACTIONS]: [] }))
    await saving.reload()
    await saving.restored()
    expect(resetHistory).toHaveBeenCalledTimes(2)
  })
})
