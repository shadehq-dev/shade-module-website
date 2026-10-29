import type { DataSourceInfo } from '@shadestack/plugin-sdk/shared'
import type { RouteMethod, ScopeState } from '@shadestack/tree'
import type { TypeEnvironment } from '@shadestack/tree'

/*
 * What the website editor's Data tab needs to bind a page to data (editor plan C4): what its bindings may read, as
 * the save checks it (`treeTypes`), the data sources an Each may loop over, the site's values, and the plugins'
 * routes a client island may call (C4b).
 */

type ObjectType = NonNullable<TypeEnvironment['entry']>

export interface EditorData {
  /**
   * The types of `entry` (the page's own fields), `site`, `visitor` (in server islands) and each source's items, by
   * source name; in a component's own tree, `props` (its properties, editor plan C5: the editor adds them).
   */
  types: { entry: ObjectType, site: ObjectType, page: ObjectType, visitor: ObjectType, sources: Record<string, ObjectType>, props?: ObjectType }
  /** The data sources: their names, labels and settings (`label`s may be translation keys). */
  sources: Omit<DataSourceInfo, 'item'>[]
  /** What `site` holds, in the site's default language. */
  site: { name: string, url: string }
  /**
   * What `page` holds in the editor (C5c): its language (the site's default) and the site's languages, named in
   * themselves, the default as the page's own.
   */
  page: { language: string, languages: { code: string, name: string, url: string, current: boolean }[] }
  /** The published forms a client island may send its form to (C5c), when whoever edits may read them. */
  forms: { id: string, title: string }[]
  /**
   * The user and public routes of the plugins that are on, which a client island may call, with what each says it
   * answers (`answer`), which an answer state keeps.
   */
  routes: { plugin: string, method: RouteMethod, path: string, auth: 'user' | 'public', answer?: ScopeState['answer'] }[]
}

/** At most this many items of a source are shown as live values. */
export const SAMPLE_ITEMS = 3
