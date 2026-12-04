// What the module's Postgres tests share: a test database with the module loaded and migrated, switched on, and the
// contexts core gives its code (an editor's on its routes, a read token's for its read models). Not part of
// the package: only tests import it.
import { fileURLToPath } from 'node:url'
import {
  builtinCollections,
  clearCollections,
  createPreviewTokens,
  createTestDatabase,
  createVault,
  getPublicSite,
  loadModules,
  log,
  trace,
  moduleContext,
  readModuleModel,
  registerCollectionActions,
  registerCollections,
  resetPermissions,
  setInstalledModuleSwitch,
  tables,
  type TestDatabase
} from '@shadestack/module-sdk/testing'
import { SYSTEM_ACTOR_ID, type PublishedSiteData, type ServiceContext } from '@shadestack/module-sdk/server'
import type { PublishedTheme } from '@shadestack/render/published'
import website from '../../module.ts'
import { websiteCollections } from '../../shared/collections.ts'
import type { SiteLayoutData } from '../../shared/layout.ts'

export const PREVIEW_SECRET = 'a-preview-secret-that-is-long-enough-for-tests'
// The module's own folder by its path, so its migrations are found whatever the checkout is called (a worktree).
const moduleDirs = { website: fileURLToPath(new URL('../..', import.meta.url)) }

export interface WebsiteTest {
  test: TestDatabase
  /** Rebuild requests made so far (reasons). */
  rebuilds: string[]
  /** An editor's (or admin's, ai's) context as core gives it to the module's routes. */
  ctx: (role?: 'admin' | 'editor' | 'ai' | null, extra?: Partial<ServiceContext>) => ServiceContext
  /**
   * An editor's context as core's own routes have it (the entry routes, releases, schedules): not made for the module.
   * Core calls the module's checks with it.
   */
  core: (role?: 'admin' | 'editor' | 'ai' | null, extra?: Partial<ServiceContext>) => ServiceContext
  /** A read token's context, as the read API's middleware makes it (the read model runs as the module's reader). */
  token: (extra?: Partial<ServiceContext>) => ServiceContext
  /** One of the module's read models as the read API answers it, by its path under the prefix (`/api/v1/content/website<path>`). */
  read: <T>(path: string, query?: Record<string, string>) => Promise<T>
  drop: () => Promise<void>
}

/** Files (the `files` port) that only know addresses: the read models put media addresses in their answers. */
export const files = {
  url: (key: string) => `https://admin.example.org/uploads/${key}`,
  put: async () => {},
  get: async () => null,
  delete: async () => {},
  exists: async () => false
}

/** The site's settings the tests start from: Dutch, with English visible and German hidden. */
export const SETTINGS = {
  siteName: 'Voorbeeld',
  siteUrl: 'https://example.org',
  languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] },
  defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld', image: null }
}

/**
 * A fresh test database with the website module loaded (its migrations run), switched on, its settings (the Preview
 * address) set, and the site's settings.
 */
export async function websiteTest(options: { settings?: Record<string, unknown>, plugins?: readonly unknown[] } = {}): Promise<WebsiteTest> {
  registerCollections([...builtinCollections, ...websiteCollections])
  registerCollectionActions([...builtinCollections, ...websiteCollections])
  const test = await createTestDatabase()
  const loaded = await loadModules([website, ...(options.plugins ?? []) as never[]], { db: test.db, migrate: true, moduleDirs })
  setInstalledModuleSwitch(loaded.plugins.map(plugin => plugin.name), loaded.plugins.map(plugin => plugin.name))
  await test.owner.insert(tables.settings).values({ id: 1, values: { ...SETTINGS, ...options.settings } as never })
  await test.owner.insert(tables.modules).values({ name: 'website', enabled: true, settings: { previewUrl: 'https://preview.example.org' } })
  const rebuilds: string[] = []
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  const base = (actor: ServiceContext['actor'], extra: Partial<ServiceContext> = {}): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    files,
    rebuild: { request: reason => void rebuilds.push(reason), flush: async () => {} },
    log,
    trace,
    vault,
    previews: createPreviewTokens(PREVIEW_SECRET),
    ...extra
  })
  const core: WebsiteTest['core'] = (role = 'admin', extra = {}) => base(role ? { id: SYSTEM_ACTOR_ID, role, name: role } : null, extra)
  const ctx: WebsiteTest['ctx'] = (role = 'admin', extra = {}) => moduleContext(core(role, extra), 'website')
  const token: WebsiteTest['token'] = (extra = {}) => base({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', token: { kind: 'read', actions: [] } }, { via: 'api', ...extra })
  return {
    test,
    rebuilds,
    ctx,
    core,
    token,
    // As the read API serves them: under the module's prefix, /api/v1/content/website/….
    read: async <T>(path: string, query: Record<string, string> = {}) => await readModuleModel(token(), `/website${path}`, query) as T,
    drop: async () => {
      setInstalledModuleSwitch([], [])
      clearCollections()
      resetPermissions()
      await test.drop()
    }
  }
}

/**
 * The site data as a frontend reads it, with this module's theme and layout keys (core types only its own; the module's
 * pass as it gave them).
 */
export async function publicSite(ctx: ServiceContext, locale?: string): Promise<PublishedSiteData & PublishedTheme & SiteLayoutData> {
  return await getPublicSite(ctx, locale) as PublishedSiteData & PublishedTheme & SiteLayoutData
}
