import {
  dataSourceParameterIssues,
  findDataSource,
  findPublishedForms,
  type DbOrTx,
  type FieldCheckResult,
  type FieldDescriptor
} from '@shadestack/plugin-sdk/server'
import { fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, VISITOR_EXPRESSION_TYPE } from '../shared/bindings.ts'
import { PAGE_TYPE, SourceLiteral, walkNodes, type FormInfo, type NodeTree, type TypeEnvironment } from '@shadestack/tree'

/*
 * What a tree's bindings, loops and forms may name (SHADE decisions 0005 and 0014, editor plan C4 and C5c; moved from
 * core on 7 November 2026, step 4 of moving the editor's engine out of core). Core gives the lookups: a data source by
 * name and what its settings refuse, and the published forms by id; how a field reads in a binding is
 * `shared/bindings.ts`.
 */

/**
 * What a tree's bindings may read when it is saved in an entry with these fields, for `createExpressionChecker`: the
 * entry's own fields (`entry.title`), or, in an item template (`itemSource`, its collection's source, SHADE decision
 * 0013), the item it is shown for (nothing when the source is gone); the site (`site.name`), the page in each language
 * (`page.languages`) and the items of each data source that exists and is on (an Each's `post.title`), and inside a
 * server island the visitor (signed in, name, email). Nothing else.
 */
export function treeTypes(fields: readonly FieldDescriptor[], itemSource?: string): TypeEnvironment {
  const sourceItem = (name: string) => {
    const source = findDataSource(name)
    return source ? sourceItemType(source.item) : undefined
  }
  const entry = itemSource ? sourceItem(itemSource) : fieldsExpressionType(fields)
  return {
    ...(entry ? { entry } : {}),
    site: SITE_EXPRESSION_TYPE,
    page: PAGE_TYPE,
    visitor: VISITOR_EXPRESSION_TYPE,
    sources: ({ source }) => sourceItem(source)
  }
}

/**
 * Problems with the data sources written in a tree (`{ source, parameters }`): an Each's, and a component instance's
 * source property (editor plan C5). The tree's own check sees only their shape, so this checks that the source exists
 * (and is on) and takes those parameters. An Each over a binding (`entry.items`, a component's source property in its
 * own tree) is the expression checker's. Issue paths are under `base` (`content.nodes.2.source.value.parameters.limit`;
 * an empty one: within the tree, `nodes.2…`).
 */
export function eachSourceIssues(tree: NodeTree, base: string): FieldCheckResult['issues'] {
  const issues: FieldCheckResult['issues'] = []
  const paths = new Map<string, string>()
  walkNodes(tree, (node, { parentId, list, index }) => {
    const parentPath = parentId === null ? (base ? `${base}.nodes` : 'nodes') : `${paths.get(parentId)}.${list.startsWith('slot:') ? `slots.${list.slice(5)}` : list}`
    const path = `${parentPath}.${index}`
    paths.set(node.id, path)
    if (node.type === 'each' && node.source.kind === 'literal') check(node.source.value, `${path}.source.value`)
    if (node.type === 'component') {
      for (const [name, value] of Object.entries(node.props ?? {})) {
        const literal = value.kind === 'literal' ? SourceLiteral.safeParse(value.value) : undefined
        if (literal?.success) check(literal.data, `${path}.props.${name}.value`)
      }
    }
  })
  function check({ source, parameters }: SourceLiteral, at: string) {
    const found = findDataSource(source)
    if (!found) {
      issues.push({ path: `${at}.source`, message: `The data source "${source}" does not exist` })
      return
    }
    for (const issue of dataSourceParameterIssues(found, parameters)) {
      issues.push({ path: [at, 'parameters', ...(issue.path ? [issue.path] : [])].join('.'), message: `${found.label}: ${issue.message}` })
    }
  }
  return issues
}

/** The most forms one tree's `sendForm` actions are checked against; more is refused as unknown. */
const MAX_TREE_FORMS = 32

/**
 * What the published forms the `sendForm` actions anywhere in `value` (entry data, a tree) name take, for
 * `validateTree`'s `forms` (editor plan C5c): their fields by name and whether they ask for consent. Read with `db`
 * alone: the check holds for whoever saves. An id that isn't a published form gives undefined.
 */
export async function treeFormLookup(db: DbOrTx, value: unknown): Promise<(id: string) => FormInfo | undefined> {
  const ids = new Set<string>()
  const stack: unknown[] = [value]
  while (stack.length && ids.size < MAX_TREE_FORMS) {
    const next = stack.pop()
    if (!next || typeof next !== 'object') continue
    if (Array.isArray(next)) {
      stack.push(...next)
      continue
    }
    const node = next as Record<string, unknown>
    if (node.action === 'sendForm' && typeof node.to === 'string') ids.add(node.to)
    stack.push(...Object.values(node))
  }
  if (!ids.size) return () => undefined
  const found = new Map([...await findPublishedForms(db, [...ids])].map(([id, form]): [string, FormInfo] =>
    [id, { fields: form.fields.map(field => ({ name: field.id, required: field.required })), consent: form.consent !== null }]))
  return id => found.get(id)
}
