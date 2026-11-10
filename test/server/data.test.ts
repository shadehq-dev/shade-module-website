import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { PAGES, POSTS } from '../../shared/collections.ts'
import { editorData, sampleItems } from '../../server/data.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import type { PublishedPage } from '@shadestack/render/published'

/*
 * Pages bound to data (editor plan C4): the editor's types and live items, a page whose texts read its own fields and
 * whose Each loops over the posts, checked when saved and published, and the page's own values in the read model.
 */
describe.skipIf(!TEST_DATABASE_URL)('pages bound to data', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = (): ServiceContext => site.ctx('admin')
  const path = (root: string, ...keys: string[]) => ({ kind: 'binding', expression: { type: 'path', root, keys } })
  const text = (id: string, value: unknown) => ({ id, type: 'text', value })

  /** The page's title as its heading, and a list of the newest posts, each a link to its own page. */
  const news = [
    { id: 'heading', type: 'element', tag: 'h1', children: [text('heading-text', path('entry', 'title'))] },
    {
      id: 'posts',
      type: 'each',
      source: { kind: 'literal', value: { source: `collection:${POSTS}`, parameters: { limit: 2 } } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] },
      children: [{ id: 'post', type: 'element', tag: 'h2', children: [text('post-title', path('post', 'title'))] }],
      empty: [{ id: 'none', type: 'element', tag: 'p', children: [text('none-text', { kind: 'literal', value: { nl: 'Nog geen nieuws' } })] }]
    }
  ]

  it('gives the editor what bindings read, the sources, and a few live items', async () => {
    for (const title of ['Eerste', 'Tweede', 'Derde', 'Vierde']) {
      const post = await createEntry(admin(), POSTS, { data: { title, slug: title.toLowerCase() } })
      await publishEntry(admin(), POSTS, post.id, {})
    }
    const data = await editorData(site.ctx('editor'))
    expect(data.types.entry.fields).toMatchObject({ title: { kind: 'text' }, seo: { kind: 'object' } })
    expect(data.types.entry.fields).not.toHaveProperty('content')
    expect(data.types.sources[`collection:${POSTS}`]!.fields).toMatchObject({ id: { kind: 'text' }, title: { kind: 'text' }, path: { kind: 'optional' } })
    expect(data.sources.find(source => source.name === `collection:${POSTS}`)).toMatchObject({ label: 'Posts', parameters: expect.any(Array) })
    expect(data.site.name).toBe('Voorbeeld')
    // Islands (C4b): the visitor as server islands read them, and the routes client islands may call.
    expect(Object.keys(data.types.visitor.fields).sort()).toEqual(['email', 'name', 'signedIn'])
    expect(data.routes).toEqual(expect.any(Array))

    const items = await sampleItems(site.ctx('editor'), `collection:${POSTS}`, { limit: 10 })
    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({ id: expect.any(String), title: expect.any(String) })
    await expect(sampleItems(site.ctx('editor'), 'collection:nope', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(editorData(site.ctx(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('saves and publishes a page bound to its fields and the posts, and gives the site its own values', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Nieuws', slug: 'nieuws', content: { version: 2, nodes: news } } })
    await publishEntry(admin(), PAGES, page.id, {})
    const published = await site.read<PublishedPage>('/pages/by-slug', { slug: 'nieuws' })
    expect(published.entry).toMatchObject({ title: 'Nieuws', slug: 'nieuws' })
    expect(published.entry).not.toHaveProperty('content')

    // A field the page doesn't have, and one the posts don't have, are refused when saved, with where they are.
    const refused = async (nodes: unknown[]) => {
      const error = await createEntry(admin(), PAGES, { data: { title: 'Fout', slug: 'fout', content: { version: 2, nodes } } }).then(() => null, (caught: unknown) => caught) as { code?: string, issues?: { path: string }[] } | null
      expect(error?.code).toBe('VALIDATION')
      return error!.issues!.map(issue => issue.path)
    }
    expect(await refused([text('price', path('entry', 'price'))])).toEqual([expect.stringMatching(/^data\.content\.nodes\.0\.value/)])
    expect(await refused([{ ...news[1], children: [text('author', path('post', 'author'))] }])).toEqual([expect.stringMatching(/^data\.content\.nodes\.0\.children\.0\.value/)])
  })
})
