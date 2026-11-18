/*
 * The starters, in modules of their own: `helpers` (the types and building blocks), `account` (sign in, sign up, reset
 * password, my account), `library` (the other starters, and the list and build that serve them), `given` (starters
 * other plugins give) and `layout` (the site's starting header and footer) and `service` (listing the starters and adding one to the library).
 */
export type { BuiltStarter } from './helpers.ts'
export { buildStarter, sourceShape, starterKey, starterList, starterNamed } from './library.ts'
export { buildGivenStarter, givenStarterInfo, givenStarters, pickedName, type GivenStarter } from './given.ts'
export { layoutStarter } from './layout.ts'
export { addStarter, listStarterPicks, listStarters } from './service.ts'
