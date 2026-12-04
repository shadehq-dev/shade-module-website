import { assertCan, conflict, listDataSources, notFound, parseInput, readSiteSettings, recordAudit, resolveDataSource, teamMemberIdOf, validation, type DbOrTx, type ServiceContext } from '@shadestack/module-sdk/server'
import { eq } from 'drizzle-orm'
import { validateTreeInteractions } from '@shadestack/interactions'
import { emptyStyleSheet, validateStyles, type StyleSheet } from '@shadestack/styles'
import type { NodeTree } from '@shadestack/tree'
import { ComponentInput, type LibraryEntry } from '../../shared/components.ts'
import { AddStarterInput, type StarterInfo } from '../../shared/starters.ts'
import { checkedTree, columnsOf, entryOf, type Row } from '../components.ts'
import { lockStyleSheet, readStyleSheet, refreshFoldRules } from '../styles.ts'
import { foldsChanged } from '../navigation-folds.ts'
import { websiteComponentInteractions, websiteComponents, websiteComponentStyles, websiteStyles } from '../website.sql.ts'
import { type BuiltStarter, wordsResolver } from './helpers.ts'
import { buildGivenStarter, givenStarterInfo, givenStarters, pickedName, type GivenStarter } from './given.ts'
import { buildStarter, sourceShape, starterList, starterNamed } from './library.ts'

/**
 * The starter components (editor plan C5b), the website's own and those other modules that are on give it (SHADE
 * decision 0012), in `locale`, and which the library has. Permission `website.components.read`.
 */
export async function listStarters(ctx: ServiceContext, locale: string): Promise<StarterInfo[]> {
  assertCan(ctx.actor, 'website.components.read')
  const names = new Set((await ctx.db.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
  const own = (await starterList(ctx, locale)).map(starter => (starter.source ? starter : { ...starter, added: names.has(starter.name) }))
  // One with a pick is added once per item, so it is never "added" as a whole.
  const given = await Promise.all(givenStarters().map(async one => ({ ...await givenStarterInfo(ctx, one, locale), ...(one.starter.pick ? {} : { added: names.has(one.starter.name) }) })))
  return [...own, ...given]
}

/**
 * The items an admin picks from for a given starter with a pick (SHADE decision 0012 point 26): its source's items, by
 * title (an item without one by its id), with whether the library has the starter for it already. Permission
 * `website.components.read`; NOT_FOUND for a starter without a pick.
 */
export async function listStarterPicks(ctx: ServiceContext, name: string): Promise<{ id: string, title: string, added: boolean }[]> {
  assertCan(ctx.actor, 'website.components.read')
  const given = givenStarters().find(other => other.starter.name === name)
  if (!given?.starter.pick) throw notFound('There is no such starter')
  const names = new Set((await ctx.db.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
  return (await pickItems(ctx, given.starter.pick.source)).map(item => ({ ...item, added: names.has(pickedName(name, item)) }))
}

/** A source's items as a pick shows them: id and title. */
async function pickItems(ctx: ServiceContext, source: string): Promise<{ id: string, title: string }[]> {
  const items = await resolveDataSource(ctx, source, {})
  return items.map(item => ({ id: item.id, title: typeof item.data.title === 'string' && item.data.title ? item.data.title : item.id }))
}

/**
 * Adds a starter another module gives (SHADE decision 0012), with the ones it holds that the library lacks: its
 * component checked as any component (a module can't give what an admin couldn't build), its styles as any styles.
 * One with a pick (SHADE decision 0012 point 26) needs `item`, one of its source's items: its source property shows that
 * item, and it is added once per item.
 */
async function addGivenStarter(ctx: ServiceContext, given: GivenStarter, locale: string, item: string | undefined): Promise<LibraryEntry> {
  const { languages } = await readSiteSettings(ctx.db)
  let picked: { id: string, title: string } | undefined
  if (given.starter.pick) {
    if (!item) throw validation('Choose what it shows', [{ path: 'item', message: 'Choose one' }])
    picked = (await pickItems(ctx, given.starter.pick.source)).find(candidate => candidate.id === item)
    if (!picked) throw validation('Choose what it shows', [{ path: 'item', message: 'There is no such item to show' }])
  }
  const options = { locale, languages: [languages.default, ...languages.others.map(other => other.code)] }
  const all = givenStarters().filter(other => other.plugin === given.plugin)
  // Built first, outside the transaction (their texts are read with a connection of their own, and the transaction
  // may hold the only one): the starter and each it holds, of which only those the library lacks are added below.
  const built = new Map(await Promise.all([given, ...all.filter(other => given.starter.requires?.includes(other.starter.name))]
    .map(async one => [one.starter.name, await buildGivenStarter(ctx, one, one === given && picked ? { ...options, picked } : options)] as const)))
  const name = built.get(given.starter.name)!.name
  return ctx.db.transaction(async (tx) => {
    // The styles are locked first: the starter's classes are added to the sheet as it is now, never over one saved meanwhile (W1).
    await lockStyleSheet(tx)
    const sheet = await readStyleSheet(tx)
    const taken = new Set((await tx.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
    if (taken.has(name)) throw conflict(`There is already a component named ${name}`)
    const held = (given.starter.requires ?? []).filter(name => !taken.has(name)).map((name) => {
      const found = all.find(other => other.starter.name === name)
      if (!found) throw validation('The starter can\'t be added', [{ path: 'requires', message: `It holds ${name}, which ${given.plugin} doesn't give` }])
      return found
    })
    const added: BuiltStarter[] = [...held, given].map(one => built.get(one.starter.name)!)
    let row: Row | undefined
    const trees = new Map<string, NodeTree>()
    for (const component of added) {
      const parsed = ComponentInput.safeParse(component.input)
      if (!parsed.success) throw validation('The starter can\'t be added', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })))
      // Never raw HTML from another module: an embed is the admin's own, behind its own permission.
      const tree = await checkedTree(tx, component.name, parsed.data, new Map())
      trees.set(component.name, tree)
      ;[row] = await tx.insert(websiteComponents).values({ name: component.name, ...columnsOf(parsed.data, tree), updatedBy: teamMemberIdOf(ctx) }).returning()
    }
    const styles = await addStarterStyles(tx, sheet, added, true)
    await addStarterInteractions(tx, ctx, styles, added, trees, true)
    // A starter is live once added: a navigation in it folds as soon as it is (the styles' row is held already).
    if ([...trees.values()].some(tree => foldsChanged(null, tree))) await refreshFoldRules(tx)
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: name, summary: `Added the starter component ${added.at(-1)!.input.label}`, meta: { starter: given.starter.name, plugin: given.plugin, with: added.slice(0, -1).map(component => component.name), ...(picked ? { item: picked.id } : {}) } })
    return entryOf(row!)
  })
}

/**
 * Adds the starter `name` to the library (editor plan C5b), with the starters its slots take when the library lacks
 * them (an FAQ's questions). Once added, each is an ordinary component.
 * - Permission `website.components.manage`. NOT_FOUND for an unknown starter.
 * - List and Cards need `source`, a data source whose items have a text to show (VALIDATION), and are added once per
 *   source (`list-posts`). A given starter with a pick needs `item` (`addGivenStarter`).
 *   CONFLICT when the library already has a component by its name: it is left alone.
 * - In one transaction: the components, checked as any component is, their elements' own styles, and the classes of
 *   their variants the site's styles don't have yet (a class with that id is kept as it is).
 */
export async function addStarter(ctx: ServiceContext, name: string, raw: unknown): Promise<LibraryEntry> {
  assertCan(ctx.actor, 'website.components.manage')
  const starter = starterNamed(name)
  const given = starter ? undefined : givenStarters().find(other => other.starter.name === name)
  if (!starter && !given) throw notFound('There is no such starter')
  const { locale, source, item } = parseInput(AddStarterInput, raw)
  if (given) return addGivenStarter(ctx, given, locale, item)
  if (!starter) throw notFound('There is no such starter')
  let shape: Exclude<ReturnType<typeof sourceShape>, string> | undefined
  if (starter.source) {
    if (!source) throw validation('Choose the data', [{ path: 'source', message: 'Choose which data it shows' }])
    const info = (await listDataSources(ctx)).find(candidate => candidate.name === source)
    if (!info) throw validation('Choose the data', [{ path: 'source', message: `The data source "${source}" does not exist` }])
    const found = sourceShape(info)
    if (typeof found === 'string') throw validation('Choose the data', [{ path: 'source', message: found }])
    shape = found
  }
  const { languages } = await readSiteSettings(ctx.db)
  const words = await wordsResolver(ctx, 'website', locale, [languages.default, ...languages.others.map(other => other.code)])
  return ctx.db.transaction(async (tx) => {
    // The styles are locked first: the starter's classes are added to the sheet as it is now, never over one saved meanwhile (W1).
    await lockStyleSheet(tx)
    const sheet = await readStyleSheet(tx)
    const options = { words, sheet, ...(shape ? { source: shape } : {}) }
    const taken = new Set((await tx.select({ name: websiteComponents.name }).from(websiteComponents)).map(row => row.name))
    const built = buildStarter(starter, options)
    if (taken.has(built.name)) throw conflict(`There is already a component named ${built.name}`)
    const added: BuiltStarter[] = [
      ...(starter.requires ?? []).filter(required => !taken.has(required)).map(required => buildStarter(starterNamed(required)!, options)),
      built
    ]
    let row: Row | undefined
    const trees = new Map<string, NodeTree>()
    for (const component of added) {
      const tree = await checkedTree(tx, component.name, component.input, 'any')
      trees.set(component.name, tree)
      ;[row] = await tx.insert(websiteComponents).values({ name: component.name, ...columnsOf(component.input, tree), updatedBy: teamMemberIdOf(ctx) }).returning()
    }
    const styles = await addStarterStyles(tx, sheet, added)
    await addStarterInteractions(tx, ctx, styles, added, trees)
    if ([...trees.values()].some(tree => foldsChanged(null, tree))) await refreshFoldRules(tx)
    await recordAudit(tx, ctx, { action: 'website.components.create', targetType: 'component', targetId: built.name, summary: `Added the starter component ${built.input.label}`, meta: { starter: name, with: added.slice(0, -1).map(component => component.name) } })
    return entryOf(row!)
  })
}

/**
 * The starters' own styles and their variants' classes, added to the site's styles, checked as a whole. The website's
 * own are written here, so one that doesn't pass is a bug; another module's (`given`) are refused as invalid.
 */
async function addStarterStyles(tx: DbOrTx, sheet: StyleSheet, added: readonly BuiltStarter[], given = false): Promise<StyleSheet> {
  const known = new Set(sheet.classes.map(item => item.id))
  const classes = added.flatMap(component => component.classes).filter(item => !known.has(item.id))
  const local = { ...sheet.local, ...Object.fromEntries(added.map(component => [`component-${component.name}`, component.local])) }
  const result = validateStyles({ ...sheet, classes: [...sheet.classes, ...classes], local })
  if (!result.ok && given) throw validation('The starter\'s styles are invalid', result.issues.map(issue => ({ path: `styles.${issue.path}`, message: issue.message })))
  // A starter's styles are written here: one that doesn't pass is a bug in it, not the admin's to fix.
  if (!result.ok) throw new Error(`Starter styles: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`)
  if (classes.length) {
    // Read under the lock the transaction took first (`lockStyleSheet`).
    const [current] = await tx.select({ sheet: websiteStyles.sheet }).from(websiteStyles).where(eq(websiteStyles.id, 1))
    const stored = current?.sheet ?? emptyStyleSheet()
    const next = { ...stored, classes: [...stored.classes, ...result.styles.classes.filter(item => classes.some(added => added.id === item.id))] }
    await tx.insert(websiteStyles).values({ id: 1, sheet: next }).onConflictDoUpdate({ target: websiteStyles.id, set: { sheet: next, updatedAt: new Date() } })
  }
  const rows = added.flatMap(component => Object.entries(result.styles.local?.[`component-${component.name}`] ?? {}).map(([nodeId, style]) => ({ component: component.name, nodeId, style: style as { rules: unknown[] } })))
  if (rows.length) await tx.insert(websiteComponentStyles).values(rows)
  return result.styles
}

/**
 * The starters' animations, checked as the editor checks them when they are saved (`validateTreeInteractions`, against
 * the component's checked tree and the styles with the starters' own), so a starter never holds one the editor would
 * refuse. As with the styles, one of the website's own that doesn't pass is a bug; another module's is refused.
 */
async function addStarterInteractions(tx: DbOrTx, ctx: ServiceContext, styles: StyleSheet, added: readonly BuiltStarter[], trees: ReadonlyMap<string, NodeTree>, given = false): Promise<void> {
  for (const component of added) {
    if (!component.interactions?.length) continue
    const treeId = `component-${component.name}`
    const result = validateTreeInteractions(treeId, component.interactions, { trees: id => (id === treeId ? trees.get(component.name) : undefined), styles })
    if (!result.ok && given) throw validation('The starter\'s animations are invalid', result.issues.map(issue => ({ path: `interactions.${issue.path}`, message: issue.message })))
    if (!result.ok) throw new Error(`Starter animations: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`)
    await tx.insert(websiteComponentInteractions).values({ component: component.name, interactions: result.interactions, updatedBy: teamMemberIdOf(ctx) })
  }
}
