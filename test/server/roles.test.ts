import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry } from '@shadestack/module-sdk/testing'
import { saveEntry, SYSTEM_ACTOR_ID, type ServiceContext, type ShadeError } from '@shadestack/module-sdk/server'
import website from '../../module.ts'
import { PAGES, PARTS } from '../../shared/collections.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * The editor's roles on pages (editor plan C6, decision website:0003): admins, editors and the AI are designers; whoever may
 * change a page without `website.pages.design` or `website.pages.build` is a content editor (here a data token that
 * may write pages, which holds neither), held to texts, media and properties and to the locks, against the stored
 * page, by the content's check (`website:tree`). Builders and custom roles are that check's tests (`trees.test.ts`) and
 * the editor's browser test.
 */
describe('roles and locks on pages', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const text = (id: string, nl: string) => ({ id, type: 'text', value: { kind: 'literal', value: { nl } } })
  const heading = (words: string, locks?: Record<string, unknown>) => ({ id: 'h', type: 'element', tag: 'h1', children: [text('h-text', words)], ...(locks ? { locks } : {}) })
  const tree = (...nodes: unknown[]) => ({ version: 2, nodes })

  const issuesOf = async (save: Promise<unknown>) => {
    try {
      await save
    } catch (error) {
      return ((error as ShadeError).issues ?? []).map(issue => issue.message)
    }
    return []
  }

  it('checks the content of pages, headers and footers itself, and makes admins, editors and the AI designers', () => {
    // Headers and footers are designed and built as pages are: one check holds both to the roles (the theme's tokens
    // have their own).
    expect(Object.keys(website.fieldChecks ?? {})).toEqual(['tree', 'design', 'theme'])
    const contents = (website.collections ?? []).filter(one => one.slug === PAGES || one.slug === PARTS).map(one => one.fields.find(field => field.name === 'content'))
    expect(contents).toEqual([expect.objectContaining({ kind: 'json', check: 'website:tree' }), expect.objectContaining({ kind: 'json', check: 'website:tree' })])
    expect(website.permissions?.grants?.editor).toEqual(expect.arrayContaining(['website.pages.design', 'website.pages.build']))
    expect(website.permissions?.grants?.ai).toEqual(expect.arrayContaining(['website.pages.design', 'website.pages.build', 'website.components.manage']))
  })

  it('lets a content editor change texts but not what is on the page, and nobody past a lock but a designer', async () => {
    const page = await createEntry(site.ctx('admin'), PAGES, { data: { title: 'Welkom', slug: '', content: tree(heading('Welkom', { properties: ['tag'] })) } })
    // A data token that may write pages: an editor's, limited to the pages' collection actions.
    const token = site.ctx('editor', { actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Token', token: { kind: 'data', actions: ['read', 'create', 'update', 'delete', 'publish'].map(verb => `collections.${PAGES}.${verb}`) } } })
    const save = (ctx: ServiceContext, content: unknown) => saveEntry(ctx, PAGES, page.id, { data: { ...page.data, content }, baseVersionId: page.meta.latestVersionId })

    expect(await issuesOf(save(token, tree(heading('Hallo', { properties: ['tag'] }))))).toEqual([])
    expect(await issuesOf(save(token, tree(heading('Welkom', { properties: ['tag'] }), { id: 'p', type: 'element', tag: 'p' })))).toEqual(['Only a builder or a designer adds to a page'])
    expect(await issuesOf(save(token, tree({ ...heading('Welkom', { properties: ['tag'] }), tag: 'h2' })))).toEqual(['tag is locked'])
    expect(await issuesOf(save(token, tree(heading('Welkom'))))).toEqual(['Only a designer sets or lifts locks'])
    // An editor is a designer: the lock and the tag change in one save.
    expect(await issuesOf(save(site.ctx('editor'), tree({ ...heading('Welkom'), tag: 'h2' })))).toEqual([])
  })
})
