import { PAGE_TYPE } from '@shadestack/tree'
import {
  assertCan,
  can,
  listDataSources,
  listPublishedForms,
  readSiteSettings,
  resolveDataSource,
  visitorRouteList,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, VISITOR_EXPRESSION_TYPE } from '../shared/bindings.ts'
import { PAGES, pages } from '../shared/collections.ts'
import { SAMPLE_ITEMS, type EditorData } from '../shared/data.ts'
import { sourceItemValue } from '@shadestack/render/published'

/*
 * The website editor's data (editor plan C4): what a page's bindings may read, the same types the save checks them
 * with (`treeTypes`), and a few published items of a source as live values. Permission: reading pages; the sources
 * give published content only.
 */

/** The types, the data sources, the site's values and the routes a client island may call, for the Data tab. */
export async function editorData(ctx: ServiceContext): Promise<EditorData> {
  assertCan(ctx.actor, `collections.${PAGES}.read`)
  const [settings, sources, forms] = await Promise.all([
    readSiteSettings(ctx.db),
    listDataSources(ctx),
    can(ctx.actor, 'collections.forms.read') ? listPublishedForms(ctx) : []
  ])
  const codes = [settings.languages.default, ...settings.languages.others.filter(other => other.visible).map(other => other.code)]
  return {
    types: {
      entry: fieldsExpressionType(pages.fields),
      site: SITE_EXPRESSION_TYPE,
      page: PAGE_TYPE,
      visitor: VISITOR_EXPRESSION_TYPE,
      sources: Object.fromEntries(sources.map(source => [source.name, sourceItemType(source.item)]))
    },
    sources: sources.map(({ item: _item, ...source }) => source),
    site: { name: settings.siteName, url: settings.siteUrl },
    page: { language: settings.languages.default, languages: codes.map(code => ({ code, name: languageName(code), url: code === settings.languages.default ? '/' : `/${code}`, current: code === settings.languages.default })) },
    forms,
    routes: visitorRouteList().map(({ plugin, method, path, auth, answer }) => ({ plugin, method, path, auth, ...(answer ? { answer } : {}) }))
  }
}

/** A language's name in itself ("Nederlands", "English"), or its code where the runtime doesn't know it. */
function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

/**
 * The first `SAMPLE_ITEMS` published items of `source` with these parameters, as bindings read them
 * (`sourceItemValue`). NOT_FOUND for a source that doesn't exist or is off; VALIDATION for parameters it refuses.
 */
export async function sampleItems(ctx: ServiceContext, source: string, parameters: unknown): Promise<Record<string, unknown>[]> {
  assertCan(ctx.actor, `collections.${PAGES}.read`)
  const items = await resolveDataSource(ctx, source, parameters)
  return items.slice(0, SAMPLE_ITEMS).map(sourceItemValue)
}
