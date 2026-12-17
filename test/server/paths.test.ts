import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntry, followPublicPaths, publishEntry } from '@shadestack/module-sdk/testing'
import { getEntry, saveEntry } from '@shadestack/module-sdk/server'
import { allPages, itemAddresses } from '../../server/paths.ts'
import { PAGES, POSTS } from '../../shared/collections.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'

/*
 * The paged light read (RS5i): `allPages` asks for the first page and follows `next` until the last, so a list of
 * addresses gets every published summary, not just the first page's.
 */
describe('following a paged read', () => {
  it('reads the first page and every next until the last, in order', async () => {
    const asked: number[] = []
    const pages = new Map<number, { items: string[], next?: number }>([
      [1, { items: ['a', 'b'], next: 2 }],
      [2, { items: ['c'], next: 7 }],
      [7, { items: ['d', 'e'] }]
    ])
    const all = await allPages(async page => {
      asked.push(page)
      const found = pages.get(page)
      if (!found) throw new Error(`page ${page} asked for that does not exist`)
      return found
    })
    expect(all).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(asked).toEqual([1, 2, 7])
  })

  it('reads a single page when no next follows', async () => {
    const asked: number[] = []
    const all = await allPages(async page => {
      asked.push(page)
      return { items: ['a', 'b', 'c'] }
    })
    expect(all).toEqual(['a', 'b', 'c'])
    expect(asked).toEqual([1])
  })
})

/*
 * Following only what a publish moved (read and publish speed RP3): an item's publish reads that item's addresses, a
 * live template's publish reads every item of its collection, and any other page's publish reads no item. Each leaves
 * `public_paths` as a full read would: a full follow afterwards finds nothing more to move.
 */
describe('the item addresses a publish moved', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest({ settings: { languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } })
  })
  afterEach(async () => {
    await site.drop()
  })

  const admin = () => site.ctx('admin')
  const core = () => site.core('admin')
  const content = { version: 2, nodes: [] }

  async function republish(collection: string, id: string, data: Record<string, unknown>) {
    const current = await getEntry(admin(), collection, id)
    await saveEntry(admin(), collection, id, { data: { ...current.data, ...data }, baseVersionId: current.meta.latestVersionId })
    await publishEntry(admin(), collection, id, {})
  }
  /** Follows `id`'s publish as core's subscriber does, counting the item source's full reads. */
  async function follow(collection: string, id: string) {
    const list = vi.spyOn(itemAddresses, 'list')
    try {
      const moves = await followPublicPaths(core(), { collection, id })
      return { moves, fullReads: list.mock.calls.length }
    } finally {
      list.mockRestore()
    }
  }
  const settled = async () => expect(await followPublicPaths(core())).toEqual([])

  async function postsUnder(itemPath: string) {
    const template = await createEntry(admin(), PAGES, { data: { title: 'Bericht', slug: 'sjabloon', templateFor: POSTS, itemPath, content } })
    await publishEntry(admin(), PAGES, template.id, {})
    const posts = []
    for (const slug of ['een', 'twee', 'drie']) {
      const post = await createEntry(admin(), POSTS, { data: { title: slug, slug } })
      await publishEntry(admin(), POSTS, post.id, {})
      posts.push(post)
    }
    await followPublicPaths(core())
    return { template, posts }
  }

  it('reads only a published item\'s addresses, in every language', async () => {
    const { posts } = await postsUnder('nieuws')
    await republish(POSTS, posts[0]!.id, { title: 'een', slug: 'eerste' })
    const { moves, fullReads } = await follow(POSTS, posts[0]!.id)
    expect(fullReads).toBe(0)
    expect(moves.map(move => `${move.from} → ${move.to}`).sort()).toEqual(['/en/nieuws/een → /en/nieuws/eerste', '/nieuws/een → /nieuws/eerste'])
    await settled()
  })

  it('reads every item when a live template\'s publish moves them all', async () => {
    const { template } = await postsUnder('nieuws')
    await republish(PAGES, template.id, { itemPath: 'blog' })
    const { moves, fullReads } = await follow(PAGES, template.id)
    expect(fullReads).toBe(1)
    expect(moves).toHaveLength(6)
    expect(moves.map(move => move.to)).toContain('/blog/twee')
    await settled()
  })

  it('reads no item for another page\'s publish', async () => {
    await postsUnder('nieuws')
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons', content } })
    await publishEntry(admin(), PAGES, page.id, {})
    const { moves, fullReads } = await follow(PAGES, page.id)
    expect(fullReads).toBe(0)
    expect(moves.map(move => move.to).sort()).toEqual(['/en/over-ons', '/over-ons'])
    await settled()
  })
})
