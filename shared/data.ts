import type { DataSourceInfo } from '@shadestack/plugin-sdk/shared'
import type { TypeEnvironment } from '@shadestack/tree'

/*
 * What the website editor's Data tab needs to bind a page to data (editor plan C4): what its bindings may read, as
 * the save checks it (`treeTypes`), the data sources an Each may loop over, and the site's values.
 */

type ObjectType = NonNullable<TypeEnvironment['entry']>

export interface EditorData {
  /** The types of `entry` (the page's own fields), `site` and each source's items, by source name. */
  types: { entry: ObjectType, site: ObjectType, sources: Record<string, ObjectType> }
  /** The data sources: their names, labels and settings (`label`s may be translation keys). */
  sources: Omit<DataSourceInfo, 'item'>[]
  /** What `site` holds, in the site's default language. */
  site: { name: string, url: string }
}

/** At most this many items of a source are shown as live values. */
export const SAMPLE_ITEMS = 3
