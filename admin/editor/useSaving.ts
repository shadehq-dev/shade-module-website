import type { Interaction } from '@shadestack/interactions'
import type { CanvasOperation } from '@shadestack/tree/canvas'
import type { StyleSheet } from '@shadestack/styles'
import type { NodeTree } from '@shadestack/tree'
import type { LibraryEntry } from '../../shared/components.ts'
import { splitRevision, type SavedStyleSheet } from '../../shared/styles.ts'
import type { ComponentMeta } from '../ComponentPanel.vue'
import type DraftAccessibility from '../DraftAccessibility.vue'
import type { Readable, ShownVersion, Toaster, Translate, Writable } from './context.ts'

export interface PageEntry {
  id: string
  data: Record<string, unknown> & { title?: string, content?: NodeTree }
  /** As SHADE's collections API gives it: the latest version, and whether the page is live with newer changes. */
  meta: { latestVersionId: string | null, status?: 'draft' | 'published', hasUnpublishedChanges?: boolean }
}

/** One problem the accessibility check found: its element (on the page) when it has one. */
export interface AccessibilityIssue { rule: string, message: string, nodeId?: string }
/** What the accessibility check on a draft found (decision 0016), or why it couldn't check. */
export interface AccessibilityCheck { status: 'done' | 'invalid' | 'timeout' | 'failed', errors: AccessibilityIssue[], warnings: AccessibilityIssue[] }

/** The tree of a page that has none yet. */
export const EMPTY: NodeTree = { version: 2, nodes: [] }

export interface SavingOptions {
  id: Readable<string>
  componentName: Readable<string | null>
  isComponent: Readable<boolean>
  isPart: Readable<boolean>
  /** The collection of the entry being edited: pages, or headers and footers. */
  collection: Readable<string>
  editable: Readable<boolean>
  entry: Writable<PageEntry | null | undefined>
  component: Writable<LibraryEntry | null | undefined>
  refreshEntry: () => Promise<unknown>
  refreshLibrary: () => Promise<unknown>
  treeId: Readable<string>
  /** The tree, the styles, the interactions and a component's settings: as last saved, and as edited. */
  saved: Writable<NodeTree>
  draft: Writable<NodeTree>
  savedSheet: Writable<StyleSheet>
  sheet: Writable<StyleSheet>
  /** The revision of the styles as last read or saved: what the next save of them is based on. */
  styleRevision: Writable<string | null>
  savedInteractions: Writable<readonly Interaction[]>
  interactions: Writable<readonly Interaction[]>
  savedMeta: Writable<ComponentMeta | null>
  meta: Writable<ComponentMeta | null>
  metaOf: (from: LibraryEntry | null | undefined) => ComponentMeta | null
  treeDirty: Readable<boolean>
  stylesDirty: Readable<boolean>
  interactionsDirty: Readable<boolean>
  metaDirty: Readable<boolean>
  dirty: Readable<boolean>
  /** The slots a component's tree places, in order. */
  placedSlots: Readable<string[]>
  mayPublish: Readable<boolean>
  showing: Writable<ShownVersion | null>
  selected: Writable<Set<string>>
  sendChange: (operations: CanvasOperation[] | null) => void
  /** Forgets the undo history: after the page is read again or a version restored, older states are no longer this page's. */
  resetHistory: () => void
  t: Translate
  toast: Toaster
  confirm: (props: { title: string, description?: string, confirmLabel?: string, danger?: boolean }) => Promise<boolean>
  apiErrorOf: (error: unknown) => { code?: string, key?: string, issues?: { message: string }[] } | undefined
  errorMessage: (error: unknown) => string
}

/**
 * Saving, publishing and History (C8). Save keeps the interactions, the page or component and the styles, in that order
 * (the interactions first, as the page's check wants the interactions its islands play stored; they carry the version
 * the page was read at, so a page saved by someone else meanwhile stores nothing);
 * Publish saves first and publishes the draft, or sends it for review; History shows a version on the canvas and
 * restores one.
 */
export function useSaving(options: SavingOptions) {
  const {
    id, componentName, isComponent, isPart, collection, editable, entry, component, refreshEntry, refreshLibrary, treeId,
    saved, draft, savedSheet, sheet, styleRevision, savedInteractions, interactions, savedMeta, meta, metaOf,
    treeDirty, stylesDirty, interactionsDirty, metaDirty, dirty, placedSlots, mayPublish, showing, selected, sendChange, resetHistory,
    t, toast, confirm, apiErrorOf, errorMessage
  } = options
  const saving = ref(false)
  const conflict = ref(false)

  /**
   * Saves the page, then the styles: in that order, since the styles keep local styles only of nodes a saved version of
   * the page has. When someone saved the page meanwhile, neither is saved.
   */
  /**
   * What the server stored is the saved tree. The draft becomes it only when nothing was typed while the save was on its
   * way (then the canvas shows it); what was typed meanwhile stays, unsaved, as the styles and interactions do.
   */
  function storedTree(sent: NodeTree, stored: NodeTree) {
    saved.value = stored
    if (draft.value !== sent) return
    draft.value = stored
    sendChange(null)
  }

  /** The save running, so Publish can wait for it; and whether the last one failed (its toast said why). */
  let running: Promise<void> | null = null
  let failed = false

  function save(): Promise<void> {
    if (saving.value && running) return running
    running = send()
    return running
  }

  async function send() {
    // In conflict nothing is sent: Reload first (someone else saved the page or the styles).
    if (!editable.value || !dirty.value || saving.value || conflict.value || (!entry.value && !isComponent.value)) return
    saving.value = true
    failed = false
    let step: 'interactions' | 'tree' | 'styles' = 'interactions'
    try {
      // The interactions first, against the draft tree: the page's islands may play one this save adds (C7). They name the
      // version the page was read at, so a page someone else saved meanwhile is refused here and nothing is stored.
      if (interactionsDirty.value) {
        const sent = interactions.value
        // A component's name the revision it was read at (W2): someone else's change of it since is a CONFLICT.
        const base = !isComponent.value && entry.value ? { baseVersionId: entry.value.meta.latestVersionId } : isComponent.value && component.value ? { revision: component.value.updatedAt } : {}
        const stored = await $fetch<Interaction[]>(`/api/plugins/website/interactions/${treeId.value}`, { method: 'PUT', body: { interactions: sent, tree: draft.value, ...base } })
        savedInteractions.value = stored
        if (interactions.value === sent) interactions.value = stored
        // A page's or part's changed animations are a new version of it (they go live only with it): the tree's save
        // below starts from that version.
        if (!isComponent.value) await refreshEntry()
      }
      step = 'tree'
      if (isComponent.value && (treeDirty.value || metaDirty.value) && meta.value) {
        // The component: its tree and settings in one, its slots as its tree places them.
        const { slotLabels, ...settings } = meta.value
        const slots = Object.fromEntries(placedSlots.value.map(slot => [slot, { label: slotLabels[slot] ?? slot }]))
        const sent = draft.value
        // Replaced whole, so the save names the revision it was read at: someone else's change since is a CONFLICT (W2).
        const result = await $fetch<LibraryEntry>(`/api/plugins/website/components/${componentName.value}`, { method: 'PUT', body: { ...settings, slots, tree: sent, revision: component.value?.updatedAt } })
        component.value = result
        savedMeta.value = meta.value = metaOf(result)
        storedTree(sent, result.tree)
        await refreshLibrary()
      }
      if (!isComponent.value && treeDirty.value && entry.value) {
        const sent = draft.value
        const result = await $fetch<PageEntry>(`/api/collections/${collection.value}/${id.value}`, {
          method: 'PUT',
          body: { data: { ...entry.value.data, content: sent }, baseVersionId: entry.value.meta.latestVersionId }
        })
        entry.value = result
        storedTree(sent, result.data.content ?? EMPTY)
      }
      step = 'styles'
      if (stylesDirty.value) {
        const sent = sheet.value
        // The styles are replaced whole, so the save names the revision they were read at: someone else's save since is a CONFLICT.
        const { sheet: stored, revision } = splitRevision(await $fetch<SavedStyleSheet>('/api/plugins/website/styles', { method: 'PUT', body: { ...sent, revision: styleRevision.value } }))
        // What the server stored is the saved styles; changes made while saving stay unsaved.
        savedSheet.value = stored
        styleRevision.value = revision
        if (sheet.value === sent) sheet.value = stored
        // Changed own styles are a new version of the page or part: the next save starts from it.
        if (!isComponent.value) await refreshEntry()
      }
      toast.add({ title: isComponent.value ? t('website.editor.componentSaved') : t('website.editor.saved'), color: 'success' })
    } catch (error) {
      // A page, a component or the styles saved by someone else meanwhile; a component's other refusals say why (what pages still use).
      const problem = apiErrorOf(error)
      if (problem?.code === 'CONFLICT' && (!isComponent.value || step === 'styles' || problem.key === 'website.errors.componentChanged')) {
        conflict.value = true
      } else {
        failed = true
        toast.add({ title: t('website.editor.saveFailed'), description: errorMessage(error), color: 'error' })
      }
    } finally {
      saving.value = false
    }
  }

  // ─── publishing, accessibility and history (C8) ──────────────────────────────────────────────────

  const publishing = ref(false)
  /** The side sheet open: none, Accessibility or History. */
  const sheetOpen = ref<'a11y' | 'history' | null>(null)
  const refusal = ref<string[]>([])
  /** What the check found on what was just published, when it has warnings: Accessibility lists them. */
  const published = ref<AccessibilityCheck | null>(null)
  const checks = useTemplateRef<InstanceType<typeof DraftAccessibility>>('checks')

  /**
   * Saves what is unsaved, then publishes the draft, or sends it for review. A refused publish opens Accessibility; so
   * does one with warnings, which never stop it (decision 0016), listing them with their elements.
   */
  async function publish() {
    if (publishing.value || !entry.value) return
    // A save already running is waited for; what is still unsaved after it (typed meanwhile, or refused) says why.
    if (saving.value && running) await running
    if (dirty.value) await save()
    if (conflict.value) {
      toast.add({ title: t('website.publish.inConflict'), color: 'warning' })
      return
    }
    if (dirty.value) {
      if (!failed) toast.add({ title: t('website.publish.saveFirst'), color: 'warning' })
      return
    }
    publishing.value = true
    refusal.value = []
    published.value = null
    try {
      if (mayPublish.value) {
        await $fetch(`/api/collections/${collection.value}/${id.value}/publish`, { method: 'POST', body: {} })
        toast.add({ title: isPart.value ? t('website.parts.published') : t('website.publish.published'), color: 'success' })
        await refreshEntry()
        await listWarnings()
      } else {
        await $fetch('/api/reviews', { method: 'POST', body: { collection: collection.value, id: id.value } })
        toast.add({ title: t('website.publish.submitted'), color: 'success' })
        await refreshEntry()
      }
    } catch (error) {
      const problem = apiErrorOf(error)
      if (problem?.code === 'VALIDATION' && problem.issues?.length) {
        refusal.value = problem.issues.map(issue => issue.message)
        sheetOpen.value = 'a11y'
        await nextTick()
        void checks.value?.check()
      } else {
        toast.add({ title: t('website.publish.failed'), description: errorMessage(error), color: 'error' })
      }
    } finally {
      publishing.value = false
    }
  }

  /**
   * The warnings of what was just published: the check a publish runs, on the saved tree (what was published), since a
   * publish's answer doesn't carry them. Accessibility opens only when there are some.
   */
  async function listWarnings() {
    try {
      const found = await $fetch<AccessibilityCheck>(`/api/plugins/website/${isPart.value ? 'parts' : 'pages'}/${id.value}/accessibility/check`, { method: 'POST', body: { tree: saved.value } })
      if (!found.warnings.length) return
      published.value = found
      sheetOpen.value = 'a11y'
    } catch (error) {
      toast.add({ title: isPart.value ? t('website.a11y.part.cannotCheck') : t('website.a11y.cannotCheck'), description: errorMessage(error), color: 'error' })
    }
  }

  /** Shows a version on the canvas, or the draft again (null). */
  function showVersion(version: ShownVersion | null) {
    showing.value = version
    sendChange(null)
  }
  watch(() => sheetOpen.value, (open) => {
    if (open !== 'history' && showing.value) showVersion(null)
    if (open !== 'a11y') published.value = null
  })

  /**
   * The site's styles and the tree's interactions as stored now, saved and draft alike. One that can't be read (no
   * permission) is left as it was, as the editor opened it.
   */
  async function readStyling() {
    const [styles, stored] = await Promise.all([
      $fetch<SavedStyleSheet>('/api/plugins/website/styles').catch(() => null),
      $fetch<Interaction[]>(`/api/plugins/website/interactions/${treeId.value}`).catch(() => null)
    ])
    if (styles) {
      const read = splitRevision(styles)
      savedSheet.value = sheet.value = read.sheet
      styleRevision.value = read.revision
    }
    if (stored) savedInteractions.value = interactions.value = stored
  }

  /** After History restored a version: the page as it is now is the draft. */
  async function restored() {
    showing.value = null
    await refreshEntry()
    await readStyling()
    saved.value = draft.value = entry.value?.data.content ?? EMPTY
    conflict.value = false
    selected.value = new Set()
    resetHistory()
    sendChange(null)
  }

  /** Reads the page, the styles and the interactions again after someone else saved: this editor's unsaved changes go. */
  async function reload() {
    if (dirty.value && !await confirm({ title: t('website.editor.reload.title'), description: t('website.editor.reload.description'), confirmLabel: t('website.editor.reload.confirm'), danger: true })) return
    if (isComponent.value) {
      // A component has no entry: its tree and settings are read again, with its revision.
      const result = await $fetch<LibraryEntry>(`/api/plugins/website/components/${componentName.value}`)
      component.value = result
      savedMeta.value = meta.value = metaOf(result)
      await readStyling()
      saved.value = draft.value = result.tree
    } else {
      await refreshEntry()
      await readStyling()
      saved.value = draft.value = entry.value?.data.content ?? EMPTY
    }
    conflict.value = false
    selected.value = new Set()
    resetHistory()
    sendChange(null)
  }

  return { saving, conflict, publishing, sheetOpen, refusal, published, checks, save, publish, showVersion, restored, reload }
}
