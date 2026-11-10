import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, TEST_DATABASE_URL } from '@shadestack/plugin-sdk/testing'
import { findVisitorRoute, publishEntry, type FieldDescriptor } from '@shadestack/plugin-sdk/server'
import { sourceItemType } from '../../shared/bindings.ts'
import { createExpressionChecker, validateTree, type NodeTree, type TreeNode } from '@shadestack/tree'
import { posts } from '../../shared/collections.ts'
import { eachSourceIssues, treeFormLookup, treeTypes } from '../../server/bindings.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { sourceItemValue } from '@shadestack/render/published'

/*
 * What a tree's bindings, loops and forms may name (server/bindings.ts; moved from core's data sources and forms on 7
 * November 2026): the types a tree in an entry is checked with, the data sources its loops name with the settings they
 * take, and the published forms its `sendForm` actions send to. The site is Dutch, with English and German.
 */
describe.skipIf(!TEST_DATABASE_URL)('bindings', () => {
  let site: WebsiteTest

  beforeEach(async () => {
    site = await websiteTest()
  })
  afterEach(async () => {
    await site.drop()
  })

  const TITLE: FieldDescriptor[] = [{ kind: 'text', name: 'title', label: 'Title', required: true }]

  /**
   * What a tree in an entry with a title is refused for, as `path: message` under `data.body`: `validateTree` with the
   * bindings `treeTypes` gives and the visitor routes, then its data sources (`eachSourceIssues`), as the check runs them.
   */
  const treeIssues = (value: unknown): string[] => {
    const checked = validateTree(value, {
      languages: { default: 'nl', others: ['en'] },
      expressions: createExpressionChecker(treeTypes(TITLE)),
      visitorRoutes: findVisitorRoute
    })
    const issues = checked.ok ? eachSourceIssues(checked.tree, 'data.body') : checked.issues.map(issue => ({ ...issue, path: issue.path ? `data.body.${issue.path}` : 'data.body' }))
    return issues.map(issue => `${issue.path}: ${issue.message}`)
  }

  it('checks the loops of a tree over its data sources: Each nodes and component instances', () => {
    const each = (id: string, source: string, parameters?: Record<string, unknown>): TreeNode => ({
      id,
      type: 'each',
      source: { kind: 'literal', value: { source, ...(parameters ? { parameters: parameters as never } : {}) } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] } as never,
      children: []
    })
    const tree = (...nodes: TreeNode[]): NodeTree => ({ version: 2, nodes })
    expect(eachSourceIssues(tree(each('a', 'collection:website-posts', { sort: '-publishedAt', limit: 6 })), 'content')).toEqual([])
    expect(eachSourceIssues(tree(each('b', 'collection:nope')), 'content')).toEqual([{ path: 'content.nodes.0.source.value.source', message: 'The data source "collection:nope" does not exist' }])
    // Inside another node too, with the source's own settings checked.
    const nested: TreeNode = { id: 'el', type: 'element', tag: 'section', children: [each('c', 'collection:website-posts', { limit: 500 })] }
    expect(eachSourceIssues(tree(nested), 'content')).toEqual([{ path: 'content.nodes.0.children.0.source.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
    // Within the tree when there is no base.
    expect(eachSourceIssues(tree(nested), '')).toEqual([{ path: 'nodes.0.children.0.source.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
    // A loop over a binding is the expression checker's, not the sources'.
    const bound: TreeNode = { ...each('d', 'collection:website-posts'), source: { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['items'] } } } as TreeNode
    expect(eachSourceIssues(tree(bound), 'content')).toEqual([])
    // A component instance's source property, written in the tree (editor plan C5).
    const instance = (parameters: Record<string, unknown>): TreeNode => ({ id: 'f', type: 'component', component: 'feed', props: { feed: { kind: 'literal', value: { source: 'collection:website-posts', parameters } as never }, title: { kind: 'literal', value: { nl: 'Nieuws' } } } })
    expect(eachSourceIssues(tree(instance({ limit: 6 })), 'content')).toEqual([])
    expect(eachSourceIssues(tree(instance({ limit: 500 })), 'content')).toEqual([{ path: 'content.nodes.0.props.feed.value.parameters.limit', message: expect.stringMatching(/^Posts: /) }])
  })

  it('types what a tree\'s bindings read: the entry\'s own fields, the site and each source\'s items', () => {
    const path = (root: string, ...keys: string[]) => ({ kind: 'binding', expression: { type: 'path', root, keys } })
    const text = (id: string, value: unknown) => ({ id, type: 'text', value })
    const list = {
      id: 'posts',
      type: 'each',
      source: { kind: 'literal', value: { source: 'collection:website-posts', parameters: { limit: 3 } } },
      item: 'post',
      key: { type: 'path', root: 'post', keys: ['id'] },
      children: [{ id: 'card', type: 'element', tag: 'article', children: [
        { id: 'post-title', type: 'element', tag: 'h3', children: [text('post-title-text', path('post', 'title'))] },
        { id: 'post-link', type: 'element', tag: 'a', attributes: { href: path('post', 'path') }, children: [text('post-link-text', { kind: 'literal', value: { nl: 'Lees' } })] }
      ] }],
      empty: [text('none', { kind: 'literal', value: { nl: 'Nog niets' } })]
    }
    const tree = {
      version: 2,
      nodes: [
        { id: 'heading', type: 'element', tag: 'h2', children: [text('heading-text', path('entry', 'title'))] },
        { id: 'named', type: 'if', condition: { kind: 'binding', expression: { type: 'binary', operator: '!=', left: { type: 'path', root: 'site', keys: ['name'] }, right: { type: 'literal', value: '' } } }, then: [text('site', path('site', 'name'))] },
        list
      ]
    }
    expect(treeIssues(tree)).toEqual([])
    const refused = (nodes: unknown[]) => treeIssues({ version: 2, nodes })
    // A field the entry doesn't have, the visitor outside a server island, a source that doesn't exist or refuses its
    // parameters, and a field its items don't have.
    expect(refused([text('a', path('entry', 'price'))])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.value/)])
    expect(refused([text('b', path('visitor', 'name'))])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.value/)])
    expect(refused([{ ...list, source: { kind: 'literal', value: { source: 'collection:nope' } } }])).not.toEqual([])
    expect(refused([{ ...list, source: { kind: 'literal', value: { source: 'collection:website-posts', parameters: { limit: 500 } } } }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.source\.value\.parameters\.limit: Posts: /)])
    expect(refused([{ ...list, children: [text('price', path('post', 'price'))] }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.value/)])

    // The types: what may be empty may be nothing; an item has its id and its own page's path.
    const types = treeTypes(posts.fields)
    expect(types.entry!.fields).toMatchObject({ title: { kind: 'text' }, date: { kind: 'optional', type: { kind: 'date' } }, image: { kind: 'optional', type: { kind: 'image' } }, body: { kind: 'optional', type: { kind: 'richtext' } } })
    expect(types.sources!({ source: 'collection:website-posts' })).toEqual(sourceItemType(posts.fields))
    expect(types.sources!({ source: 'collection:nope' })).toBeUndefined()
    // An item template's entry is the item it is shown for (SHADE decision 0013); a source that is gone gives nothing.
    expect(treeTypes(posts.fields, 'collection:website-posts').entry).toEqual(sourceItemType(posts.fields))
    expect(treeTypes(posts.fields, 'collection:nope').entry).toBeUndefined()
    expect(sourceItemValue({ id: 'p1', data: { title: 'Hallo', id: 'not this' }, path: '/blog/hallo' })).toEqual({ title: 'Hallo', id: 'p1', path: '/blog/hallo' })
  })

  it('types islands in a tree: the visitor in a server island, state and actions in a client island', () => {
    const path = (root: string, ...keys: string[]) => ({ type: 'path', root, keys })
    const text = (id: string, value: unknown) => ({ id, type: 'text', value })
    const greeting = {
      id: 'greeting',
      type: 'island',
      render: 'server',
      children: [{
        id: 'signed-in',
        type: 'if',
        condition: { kind: 'binding', expression: path('visitor', 'signedIn') },
        then: [{ id: 'hello', type: 'element', tag: 'p', children: [text('hello-name', { kind: 'binding', expression: path('visitor', 'name') })] }],
        else: [{ id: 'sign-in', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/account' } }, children: [text('sign-in-text', { kind: 'literal', value: { nl: 'Inloggen' } })] }]
      }]
    }
    const button = (events: unknown[]) => ({ id: 'more', type: 'element', tag: 'button', attributes: { type: { kind: 'literal', value: 'button' } }, events, children: [text('more-text', { kind: 'literal', value: { nl: 'Meer' } })] })
    const toggle = (events: unknown[]) => ({
      id: 'toggle',
      type: 'island',
      render: 'client',
      state: { open: { type: 'boolean', initial: { kind: 'literal', value: false } }, label: { type: 'text', initial: { kind: 'literal', value: '' } } },
      children: [
        button(events),
        { id: 'shown', type: 'if', condition: { kind: 'binding', expression: path('state', 'open') }, then: [{ id: 'extra', type: 'element', tag: 'p', children: [text('extra-text', { kind: 'binding', expression: path('state', 'label') })] }] },
        { id: 'signup', type: 'element', tag: 'form', attributes: { id: { kind: 'literal', value: 'signup' } }, children: [] }
      ]
    })
    const actions = [
      { on: 'click', actions: [
        { action: 'toggleState', state: 'open' },
        { action: 'setState', state: 'label', value: path('entry', 'title') },
        { action: 'submitForm', form: 'signup' },
        { action: 'navigate', to: { kind: 'literal', value: '/over-ons' } }
      ] }
    ]
    expect(treeIssues({ version: 2, nodes: [greeting, toggle(actions)] })).toEqual([])
    const refused = (nodes: unknown[]) => treeIssues({ version: 2, nodes })
    // Nothing of the account but signed in, name and email; state no one declared; a route no plugin has.
    expect(refused([{ ...greeting, children: [text('phone', { kind: 'binding', expression: path('visitor', 'phone') })] }])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.value/)])
    expect(refused([toggle([{ on: 'click', actions: [{ action: 'toggleState', state: 'closed' }] }])])).toEqual([expect.stringMatching(/^data\.body\.nodes\.0\.children\.0\.events\.0\.actions\.0\.state: The island has no state closed/)])
    expect(refused([toggle([{ on: 'click', actions: [{ action: 'callRoute', plugin: 'wishlist', method: 'POST', route: '/items' }] }])])).toEqual([expect.stringMatching(/route: The plugin wishlist has no visitor route POST \/items/)])
  })

  it('looks up the published forms a tree sends to, by the ids it names', async () => {
    const admin = site.ctx('admin')
    const form = async (publish: boolean) => {
      const entry = await createEntry(admin, 'forms', { data: {
        title: 'Aanmelden',
        fields: [
          { type: 'text', label: 'Naam', required: true },
          { type: 'email', label: 'E-mail', required: false }
        ],
        submitLabel: 'Verstuur',
        successMessage: 'Dank je',
        consent: 'Ik ga akkoord.'
      } })
      if (publish) await publishEntry(admin, 'forms', entry.id, {})
      return entry.id
    }
    const contact = await form(true)
    const draft = await form(false)
    const lookup = await treeFormLookup(site.test.db, { nodes: [{ events: [{ actions: [{ action: 'sendForm', to: contact.toUpperCase() }, { action: 'sendForm', to: draft }] }] }] })
    expect(lookup(contact.toUpperCase())).toEqual({ fields: [{ name: 'f0', required: true }, { name: 'f1', required: false }], consent: true })
    expect(lookup(draft)).toBeUndefined()
    // A tree that sends no form looks none up.
    expect((await treeFormLookup(site.test.db, { nodes: [] }))(contact)).toBeUndefined()
  })
})
