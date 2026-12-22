import type { NodeTree } from '@shadestack/tree'

/*
 * What the editor's composables share. They are plain TypeScript over Vue's reactivity; what the admin app provides
 * (`useI18n`, `useToast`, `useConfirm`, its error helpers) is passed in by the page, which is the one place that calls
 * them.
 */

/** The admin's `t`: a text by key, with named values or a count. */
export interface Translate {
  (key: string): string
  (key: string, values: Record<string, unknown>): string
  (key: string, count: number): string
}

/** The admin's toasts. */
export interface Toaster {
  add: (toast: { title: string, description?: string, color: 'neutral' | 'success' | 'warning' | 'error' }) => unknown
}

/** A version History shows on the canvas instead of the draft: nothing changes meanwhile. */
export interface ShownVersion { id: string, tree: NodeTree }

/** A reactive value to read (a Vue `computed`), and one to read and set (a `ref`): what the composables ask for. */
export interface Readable<T> { readonly value: T }
export interface Writable<T> { value: T }
