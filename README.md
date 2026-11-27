<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Website

A SHADE plugin (`website`): a business's website, edited in SHADE's admin and read by the site over the read API.
Pages, the navigation and footer around them, posts with pages of their own, the theme and the site's styles,
redirects, the site's builds and its Preview address (decision website:0001). It uses SHADE through `@shadestack/plugin-sdk`
and the website editor's packages (`@shadestack/tree`, `styles`, `expressions`, `render`, `interactions`, `a11y`, which
core doesn't depend on), and works with SHADE `^0.1.0`. A new instance has none; install it for a business with a site.

Its package, `@shadestack/plugin-website`, has a version line of its own (`versioning: 'own'`, `CHANGELOG.md`; SHADE
decisions 0012 point 7 and website:0001 point 20). Besides the plugin itself (its entry, `./collections` and `./tables`), it
gives other plugins the website editor's SDK:
- `@shadestack/plugin-website/sdk` (`sdk/index.ts`): the tree and style builders (`el`, `words`, `show`, `when`,
  `each`, `slot`, `use`, `on`, formulas; `v`, `rem`, `style`, `sides`, `radius`…), the starter helpers (`routeCall`,
  `stateIs`, `outcomes`, `labelledField`, `introHead`, `themeBorder`, `themeButton`, `themeControl`, `themeHeading`,
  `themeIntroStyles`, with `StarterWords`, `StarterExpression`, `StarterValue`, `StyleDeclarations`), `NodeTree` and
  `TreeNode`, and how a binding reads fields, a source's items, the site and the visitor (`shared/bindings.ts`:
  `fieldExpressionType`, `fieldsExpressionType`, `sourceItemType`, `bindableValues`, `SITE_EXPRESSION_TYPE`,
  `VISITOR_EXPRESSION_TYPE`). The plugin's own starters are built with it.
- `@shadestack/plugin-website/sdk/testing` (`sdk/testing.ts`): `checkComponent(starter, { uses })`, a starter checked
  as the editor checks it when an admin adds it (the loaded plugins' data sources and visitor routes, the default
  theme's variables), with `ComponentInCode` and `CheckComponentOptions`. For tests only.
- (to be built) `@shadestack/plugin-website/server`: a server entry with `addRedirect`, through which SHADE's WordPress
  importer makes a 301 redirect for each old permalink that changes, without touching the plugin's table.

The SDK entry builds on `@shadestack/tree/build` and `@shadestack/styles/build`. A plugin that gives starters
(`contributes: { website: { starters } }`: appointments, commerce) takes this package as
an optional peer and a dev dependency, bundles the builders it uses, and works without this plugin installed (its
components are then not registered). A starter's tree carries the tree format's schema version (`tree(…)` writes
`{ version, nodes }` with the `@shadestack/tree` the giving plugin was built with); adding it checks the version with
the rest (`validateComponent` in `server/components.ts`'s `checkedTree`), so a starter of another version is refused
with the version's message and nothing is added. A release that changes the tree format says so in `CHANGELOG.md`.
The two entries moved here from SHADE's plugin SDK on 7 November 2026 (step 7 of moving the
editor's code out of core). Tests: `test/sdk/index.test.ts`, `test/sdk/testing.test.ts`.

Until October 2026 this was part of SHADE's core (`shade/features/pages`, `layout`, `redirects`, the theme in
`settings`, the deploys in `content-delivery`); decision website:0001 made it a plugin. Core's migration `0008_site_tables_to_a_plugin` dropped the pages, navigation,
footer and posts tables, redirects, theme and deploys, and this plugin's `0000_website` created its own (no instance
stored them). Earlier history is in SHADE's repository.
The old visual editor was not moved; the new visual editor (SHADE's website editor plan, track C) is built here:
pages, headers, footers and components are trees of HTML elements and components, edited over the real site.

## What it does
- **Its collections**, with generated tables in its migrations: pages (`website-pages`: a slug, SEO, a content tree;
  the empty slug is the home page), navigation and footer (singletons), posts (`website-posts`, with item pages). A page marked
  as a collection's template gives each published item a page at `/<item path>/<slug>`, for any collection with item
  pages (the shop's products too). Its save checks keep the site's own paths free and one template per collection.
- **Publishing a page** compiles the site's styles and runs the accessibility check on the server (in a worker thread,
  30 seconds at most): errors refuse the publish, warnings show in the *Accessibility* panel beside the page. The
  compiled styles end with the fold rules (`navigationFoldCss`) of the breakpoints the live navigations fold at (their
  `foldAt`: published pages, headers and footers, the one being published and the components), after a marker so a
  component save whose fold changed writes them again alone (`refreshFoldRules`: a component is live once saved, the
  rest of the styles only with a publish); the canvas's have every breakpoint's (`admin/editor/useCanvas.ts`).
- **Where navigations fold** (`server/navigation-folds.ts`): a navigation's `foldAt` is one of the styles'
  breakpoints or `none`. A page, header or footer save (`navigationFoldSaveCheck`, the styles' row locked for share)
  and a component save (`assertComponentFolds`) refuse another; a styles save refuses taking away a breakpoint one
  folds at, in a draft, live or in a version waiting to be published (`assertFoldBreakpointsKept`, naming where); a
  `foldAt` bound to a component's property isn't checked; the editor offers the breakpoints, the
  default and never (`admin/InstanceSettings.vue`, which also sets a component instance's classes and a widget's
  parts' classes, `website.builtins.<widget>.parts.<part>`). Tests:
  `test/server/navigation-folds.test.ts`.
- **Theme** (`/plugins/website/theme`): colours, fonts, sizes and web fonts from the media library, previewed on the
  home page in the canvas. It is the `website-theme` entry (a hidden singleton with drafts, its one json field
  `tokens` checked by `website:theme`), so a save keeps a draft and *Publish* puts it on the site, with the entry's
  history, schedule and release like any other. Its published tokens are the default variables of the site's styles;
  the Theme page, the visual editor and the canvas show the draft. A Google Fonts family is imported, never linked:
  its WOFF2 files are downloaded once into the media library (`server/google-fonts.ts`).
- **Redirects** (`/plugins/website/redirects`): kept by hand, and made when a published page or item moves (SHADE's
  `paths.addresses.moved`) or a plugin with item pages is switched off (`plugins.plugin.switched`); never chains or loops.
- **Two changes at once** (concurrency pass, 13 November 2026): what is replaced whole carries the revision it was
  read at and is a CONFLICT when someone saved since: the styles (`revision`), the theme (its entry's
  `baseVersionId`, W7: the Theme page's warning with *Reload the theme*), a component and its animations (`revision`, its `updatedAt`, W2:
  `website.errors.componentChanged`, the component editor's warning with *Reload the component*), a page's or part's
  animations (`baseVersionId`). Rules over several rows are held by the database or a lock taken first: one item
  template per collection by a unique index, item paths and live templates by the plugin's `lockKey(ctx, 'item-paths')` (saves and template publishes),
  redirects by `lockKey(ctx, 'redirects')` (W5, W6, W10). Rows are locked before they are read for a write: the styles'
  row by adding a starter (W1) and by the publish that compiles the CSS (W8, `lockStyleSheet`), the theme's row (by
  core) then the styles' row (shared, its publish check first) by a theme publish, while a styles save reads the
  published theme (W7), a page's, part's or component's row by a save of its animations (W2, W3), and the
  components a page or part places by its save (`treeComponentsSaveCheck`, `for key share`, W4). Not locked: a
  non-designer's styles save reads the pages' style locks unlocked (W9; locking them would deadlock with W8's publish).
- **Builds** (`/plugins/website/builds`): every rebuild calls the site's build hook (a secret setting) and is
  logged; the site's builder reports back with its build token (`POST /api/plugins/website/builds/report`). A build that `succeeded` purges the caches in front of the site (`purgeSiteCaches`, SHADE decision 0016 point 11.2); a failed one purges nothing. The Builds screen has **Clear cache now** beside **Rebuild now** (`rebuild.trigger`). Each call is kept in SHADE's one delivery log of build hooks, beside the other frontends' calls (`callBuildHook`, `listBuildHooks`, `reportBuildHooks`; SHADE decision 0016): SHADE settles a build still pending a minute later (SHADE stopped during the call) as failed, and deletes builds older than its retention kind `build-hook-deliveries` (90 days by default, at least 7), the newest always kept. Tests: `test/server/builds.test.ts`.
- **The read API**, under the plugin's prefix `/api/v1/content/website`: `/pages`, `/pages/by-slug`, `/preview`,
  `/canvas`, `/layout`, `/redirects` (at most 10,000; more is refused with CONFLICT), `/theme.css`, `/styles.css` (`/api/v1/content/website/pages` …; no aliases at
  the old unprefixed addresses, as nothing was released), and the site data's `theme`, `fontFaces`, `navigation`,
  `footer` and `links`, as SHADE's site and the framework packages read them. A published page gives `PublishedPage.tree`,
  `.entry`, `.components`, `.header` and `.footer`; the shapes (`PublishedPage`, `PublishedPart`, `PublishedLayout`,
  `PublishedComponent`, and `PublishedTheme` for the theme's keys) are `@shadestack/render`'s, and a frontend reads them
  with `@shadestack/client/render`'s `createSiteClient` (`layout()`, `canvas(token)`, …).
- **MCP tools** for AI clients (`website_list_components` lists SHADE's widgets after the library, with what each
  renders and its parts, `WIDGET_ABOUT`): list and read pages, headers and footers and the layout, make draft pages,
  add, change, move and remove nodes one at a time in a page's or a header's or footer's draft (`pageId` or `partId`,
  one of the two: `targetOf`, `readDraft`, `editDraft`), read the component library, set an element's own styles and
  animations, translate texts by node, and add, change or remove the site's classes and variables against the styles'
  revision (`website_set_class`, `website_set_variable`, `currentSheet`). Never publishing. The Navigation and Footer
  entries take the AI's drafts through core's entry tools (their collections' `ai` option). The tools:
  `website_list_pages`, `website_get_page`, `website_list_parts`, `website_get_part`, `website_create_part`
  (`server/parts.ts`'s `listPartSummaries`, `getPartDraft`, `savePartDraft`, `createPartDraft`), `website_get_layout`,
  `website_create_draft_page`, `website_add_node`, `website_update_node`, `website_move_node`,
  `website_remove_node_from_draft`, `website_replace_nodes` (a node, or the whole content, replaced by a subtree),
  `website_check_publish` (what publishing the saved draft would say: the accessibility check and `seoWarnings`),
  `website_set_seo`, `website_translate_texts`, `website_list_components`, `website_list_starters`, `website_get_site`,
  `website_set_class`, `website_set_variable`, `website_set_breakpoint`, `website_get_styles`,
  `website_set_element_style`, `website_get_animations`, `website_set_animations`, `website_get_theme`,
  `website_save_theme_draft` and those named below (structured data, copying, making a component). A node edit given the
  `version` from `website_get_page` is refused when the draft changed since; `dryRun` runs a save's checks in a
  transaction rolled back after them.
- **Settings** on the Plugins screen: the Preview address and the build hook.

## Working on it
In the SHADE workspace (`shade-workspace`, with this repository at `plugins/website`), SHADE's `.env` lists it:

```
SHADE_DEV_PLUGINS=../plugins/website
```

`pnpm dev` in the workspace then loads it as if it were installed. Switch it on under *Plugins* in the admin.

```
pnpm test         # its tests (the service tests need SHADE_TEST_DATABASE_URL)
pnpm typecheck
pnpm collections  # its collections' tables after changing shared/collections.ts, then pnpm db:generate
pnpm db:generate  # a migration after changing server/*.sql.ts
pnpm test:e2e     # its admin in a browser: SHADE's test instance with this plugin installed as a package
pnpm test:site    # SHADE's built site on its content (e2e/site-seed.ts)
```

The browser tests need SHADE built first (`pnpm --dir ../../shade build`), Postgres and Redis (SHADE's test Redis, which starts on its own while Docker runs; or `E2E_REDIS_URL`). SHADE's site and the other
plugins' site tests install this plugin first (`siteE2eConfig(…, { plugins })`, `pluginSiteE2eConfig(…, { plugins })`), so its `e2e/site-seed.ts` is the
content every site test builds on.

## Code and tests

Keep this section true in the same pull request as the code it describes.

What the [website plugin](https://docs.shadehq.dev/guide/website/website) in the docs is made of in the code: the
manifest parts of SHADE it fills, its API and read models, and its tests. Paths are from this repository's root.

### Code

- `plugin.ts`: the manifest. `uses` (`content.read`, `media.read`, its collections' `read`), settings `previewUrl` and
  `buildHookUrl` (a secret), its collections and their `db.collectionTables`, `saveChecks`, `publishChecks` and
  `publishPrechecks` (the accessibility check's run in a worker thread, before the publish's transaction) for
  pages, `threadTasks` (`accessibility`: that run, in its thread), `paths`, `read`, `rebuild`, `links` (its theme for SHADE's own page of a signed link), `mediaUsers`, `adminFrames`, `on` (`paths.addresses.moved`, `plugins.plugin.switched`, with the `subscribe` capability), the `cache` capability (the site data's navigation, footer and links), `mcp`,
  `server.routes`, `admin` (pages, the visual editor's page, its sidebar group, two dashboard widgets, the editor's and
  the accessibility panel) and its
  `permissions` (`WEBSITE_ACTIONS` in `shared/actions.ts`: `website.pages.design`, `website.pages.build`,
  `website.styles.read`, `website.styles.update`, `website.components.read`, `website.components.manage`,
  `website.embeds.manage`, `website.redirects.read`, `website.redirects.manage`, `website.builds.read` and
  `website.builds.trigger`; the collections keep their own, `collections.website-pages.read`, `.publish`, …; the
  `editor` and `ai` roles' grants, decision website:0001 point 2). The Theme screen is the theme entry's editor
  (`admin.editorRoute`).
- `shared/collections.ts`: `website-pages` (its `content` a json field checked by `website:tree`, editor plan C3; `linkable`, `templates`,
  `ai: false` with `access.ai` for its page tools), `website-navigation` and `website-footer` (singletons, read by the ai role), `website-theme` (a hidden singleton,
  `tokens` checked by `website:theme`, `ai: false` with `access.ai` read and update, the Theme page its editor), `website-posts` (item
  pages, `ai` read and write). `shared/actions.ts`, `shared/pages.ts`, `shared/redirects.ts`, `shared/builds.ts`.
- `server/collections.generated.sql.ts` (`pnpm collections`, the theme's `website_theme` and its versions too),
  `server/website.sql.ts` (`website_styles`, `website_local_styles` with a foreign key to its page, `website_components` (with labels, variants
  and a default variant) and `website_component_styles` (a component's own local styles, removed with it),
  `website_redirects`, `website_accessibility`), `migrations/` (one baseline, `0000_website.sql`,
  since 17 November 2026, with every table above: the content columns nullable, as a json field's are; a published
  entry always has its published version, SHADE's `publishedVersionCheck`; one default header and footer),
  `0001_website_published_read_indexes.sql` (the versions tables' indexes and the unique `published_version_id` SHADE
  plans for published reads) and `0002_drop_website_builds.sql` (the builds moved to SHADE's log of build hooks,
  18 November 2026), tracked in `__drizzle_migrations_website`.
- `server/trees.ts`: the content check, `website:tree` (the manifest's `fieldChecks.tree`, SHADE decisions 0008 and
  0015): the pages' and the headers' and footers' `content` is a json field (`jsonValueType<NodeTree>`) that core runs
  it on at every create, save, restore and publish. `readTree` (an older schema version migrated) with the site's
  languages, `treeTypes` (an item template's item, from the entry's `templateFor`), `findVisitorRoute`,
  `treeFormLookup`, `componentLookup` and the entry's interactions; `eachSourceIssues`; media of the type each place
  takes (an image for an image's `src`, a video's `poster` and a component's image property, a video, audio or WebVTT
  file per attribute, read with core's `findMediaTypes`); and at a save embeds only for `website.embeds.manage` and the
  editor roles against the stored tree (`editProblems`). Nothing slow: the accessibility check is the publish check's.
  Tests: `test/server/trees.test.ts`.
- `server/changes.ts` (7 November 2026, step 6 of moving the editor's code out of core): `treeChanges`, the check's
  `changes`: what changed between two versions of a tree for SHADE's version history, reviews and AI changes, node by
  node (`summarizeChanges`), as plain data SHADE shows as it is (`ValueChanges`): each node by its tag, component or
  kind (`website.history.nodes.*`), its first words in the language asked for, the fields that changed
  (`website.changes.fields.*`) and the note that styles and animations are the site's (`website.changes.note`).
  Tests: `test/server/changes.test.ts`; the browser test "lists the changes of a page node by node in the version
  history" (`e2e/website.spec.ts`).
- `server/bindings.ts` (moved from core on 7 November 2026, step 4 of moving the editor's code out of core): what a
  tree's bindings and loops may name. `treeTypes(fields, itemSource?)`, the `TypeEnvironment` a tree in an
  entry is checked with (its fields, or an item template's item; the site, the page, the sources' items and the
  visitor in a server island, typed with `shared/bindings.ts`' `fieldsExpressionType`, `sourceItemType`,
  `SITE_EXPRESSION_TYPE` and `VISITOR_EXPRESSION_TYPE`); `eachSourceIssues(tree, base)`, the data sources its Each nodes and component instances
  name, looked up with core's `findDataSource` and checked with `dataSourceParameterIssues`. Tests:
  `test/server/bindings.test.ts`.
- `server/components.ts` (editor plan C5): the library (`libraryOf`, interfaces through `describeComponent`, each when
  first asked for;
  `componentLookup`, which the content check takes components from), `listComponents`, `getComponent`, `createComponent`,
  `updateComponent` (refused while what it removes is used: `componentUses`, a page's working copy, live version or a
  version waiting, and other components), `deleteComponent`, `componentsForTrees` (what a published page carries: the
  components its tree, header and footer use, transitively, with their nodes with local styles, from one read of the
  library), `componentMedia`; `shared/components.ts`
  (`ComponentInput`, `ComponentKey`, `LibraryEntry`, `ComponentUse`). `server/preview.ts`'s `createComponentCanvasLink`
  and `server/read.ts`'s component canvas (`component:<name>` as the token's subject, on a page that hosts it).
  `server/styles.ts` keeps local styles under `component-<name>` in `website_component_styles`. Embeds (C5b): the
  content check (`server/trees.ts`) holds pages and parts to `website.embeds.manage`, and a component's tree takes new or changed embeds
  only from whoever holds it (`embedRule`); the publish's accessibility check takes the embeds a version was saved with.
  Versions and publishing (C8): `HistoryPanel.vue` (a page's versions, `summarizeChanges` from each to the saved draft,
  the canvas's `marks` outlining them, a version shown on the canvas read-only, restore), `DraftAccessibility.vue` (the
  check on the draft, `POST /api/plugins/website/pages/:id/accessibility/check`, `checkDraftAccessibility` in
  `server/accessibility.ts`: the publish's check, nothing stored, issues with their node on the page) and Publish or
  Submit for review in `EditorPage.vue` (`editor/useSaving.ts`: a publish with warnings, which never stop it, opens
  `DraftAccessibility.vue` with them, `published`, checked on the saved tree; decision 0015). Tests: the Playwright
  spec `e2e/editor-canvas.spec.ts` (C8). MCP (`server/mcp.ts`): `website_list_components`, components in
  `website_add_node` and `website_update_node` (properties, variant, slots by `list: slot:<name>`),
  `website_get_styles`, `website_set_element_style`, `website_get_animations`, `website_set_animations`, and the theme's `website_get_theme` and `website_save_theme_draft` (a partial merge onto the draft, saved through the entry's own checks; a person publishes); the `ai` role
  holds `website.components.read`, `website.styles.read` and `website.styles.update`. Since the AI-native review
  (WS-AI): `website_get_site` (the languages, and the style properties with what each takes, `takes`),
  `website_list_starters` (read-only), every input strict (an unknown key is refused), a refused tree naming its node
  (`nodePath`), a style refused for a node the draft lacks, and a form outside a client island refused
  (`assertFormsCanSend`: it would send nothing).
  Own styles and animations go live with their page (WS-AI U1, `server/design.ts`): a page's and a part's `design`
  field (`website:design`) carries a mark of them (`designMark`); a save of the styles or the animations that changes
  it saves a new version of the page or part (`markDesign`; with the editor's draft for animations), and the publish
  checks copy them live (`website_published_local_styles`, `website_published_part_styles`, the published
  interactions) only for a version carrying the current mark (`designIsCurrent`). The compiled CSS reads the published
  copies; previews and the canvas mark the working ones. Tests: `test/server/design.test.ts`.
  Interactions (C7, decision 0015): `server/interactions.ts` keeps each tree's (`website_page_interactions`,
  `website_component_interactions`) checked with `validateTreeInteractions` against the tree (the editor's draft when
  it sends one) and the styles (`saveTreeInteractions`, `GET`/`PUT /api/plugins/website/interactions/:tree`;
  `website.styles.update` and the page's `website.pages.design` or the component's `website.components.manage`);
  `interactionsSaveCheck` drops a page's that name nodes no version it shows has, `components.ts` a component's that
  its new tree lost; `interactionsPublishCheck` keeps what `pageInteractions` makes of a published page's and its
  components' (`website_published_interactions`), which the read model gives as `interactions` (a preview's from the
  draft); `pageInteractionLookup` is what the content check (and the accessibility check) plays from, and the styles
  save refuses removing a breakpoint or colour an animation uses (`missingStyles`). Tests: `test/server/interactions.test.ts`,
  `test/admin/motion.test.ts`, the editor's "animates an element in the Motion tab" and the site's "plays a page's
  animations" and "plays the animation the editor previews".
  Roles and locks (C6, decision website:0003): `website.pages.design` and `website.pages.build` (both granted to editors
  and the AI); the content check (`server/trees.ts`) holds builders and content editors to `editProblems` (against `stored()`,
  after `readTree`) when a page, header or footer is saved; `server/styles.ts`'s `assertStyleLocksKept` refuses a change to the own styles of
  a node with a `styles` lock for whoever isn't a designer. Tests: `test/server/roles.test.ts`, `test/server/trees.test.ts`; the browser test "locks parts
  of a page as a designer, and holds a content editor to texts and to the locks (C6)" in `e2e/editor-settings-and-styles.spec.ts`.
- `server/starters/` (editor plan C5b; `library.ts`, `account.ts`, `helpers.ts`): the starter components as data (`STARTERS`, built per site by
  `buildStarter`: texts in its languages, labels in the admin's, grid breakpoints by its starting point, List and Cards
  by `sourceShape` from their data source, C5c; the account
  starters `sign-in`, `sign-up`, `reset-password` and `my-account` with `ACCOUNT_WORDS` and `ACCOUNT_PAGES`, their link
  properties to each other's pages, layout plan step 2),
  `starterList`, `starterKey` (`list-<source>`, so `list-website-posts`); the plugin's own: Section, Spacer, Columns, Grid,
  Text, Hero, Call to action, Features with Feature, FAQ with Question, Download, List, Cards, Account, Search and the
  language switcher, and the account starters linking to `/account`, `/sign-up` and `/reset-password` by default; `shared/starters.ts` (`StarterInfo`, `AddStarterInput` with `source`
  and `item`). `server/starters/service.ts`'s `listStarters` and `addStarter` (with the components their slots take,
  their own styles and their variants' classes, checked by `validateStyles` as a whole, in one transaction), at
  `GET /components/starters` and `POST /components/starters/:name`. `editorData` gives `page` (`PAGE_TYPE`, the site's
  languages as its sample). The Form starter is the forms plugin's, given with a pick (below).
- Starters other plugins give (SHADE decision 0012, the plugins' starter components): the manifest's
  `accepts: { starters: ContributedStarters }` (`shared/starters.ts`: `ContributedStarter`, a component as data with
  `{ $t: key }` texts (keys in the giving plugin's `locales/<language>.json`), its own styles and classes). `server/starters/given.ts`'s `givenStarters` (from `pluginContributions`;
  a name not starting with its plugin's, or one of the website's own, is left out), `givenStarterInfo` and
  `buildGivenStarter` (each `{ $t }` text in each of the site's languages from the giving plugin's catalogue, which falls back to the site's default language and English; labels in the admin's language).
  `server/starters/service.ts`'s `listStarters` lists them with `plugin` and `description`; `addStarter` adds one with the
  ones it `requires` (`addGivenStarter`): its input parsed by `ComponentInput`, its tree checked as any component's
  with no embeds allowed, its styles refused as invalid (not a bug) when they don't pass. A component's client islands
  call plugins' visitor routes, checked with `findVisitorRoute`. A given starter may declare one `pick` (SHADE decision
  0012 point 26): an item of one of its giver's data sources (`pick.source`), which `listStarterPicks` lists by title
  (`GET /components/starters/:name/pick`, with whether the library has it already) and `addStarter` takes as `item`:
  the item becomes the default of its source property `pick.prop` (`{ source, parameters: { [pick.parameter]: id } }`)
  and the starter is added once per item, named by `pickedName` (`forms-form-contact`; this plugin's own Form starter
  and `form: true` are gone). A given starter's name starts with its plugin's (`appointments-booking`); its plugin
  checks it in tests with `checkComponent`. The forms plugin's Form starter
  is its first user; `editorData`'s `routes` carry each route's `answer`,
  and the editor types answer states with it (`statesOf`, `islandScope` and `scopeAt` take the routes).
  `IslandState.vue` edits a route's answer state (its route) and **Keep in the browser**; `ActionsEditor.vue` a route
  call's address values, its answer state and its status.
- `server/pages.ts`: typed views over the collection service (`listPages`, `getPage`, `createPage`, `saveDraft`,
  `untranslatedTexts`, `translatePageTexts`), the save check (`RESERVED_SLUGS`: `preview`, `pagefind`, `_astro` and `_server-islands`; item paths that
  contain one another, one template per collection) and the template publish check. A page's template settings are
  `templateFor` and `itemPath`; a collection opts in to item pages with `itemPages: true`, which needs a slug field and
  `publicApi`.
- `server/paths.ts`: the address sources `website.pages` and `website.items` and the item paths. Items are read with
  core's `listPublishedSummaries` (slug, title, `seo.noindex` and dates, one query per collection and language), and
  linked items' paths (`itemLinkPaths`, also used by the read models' links) with one read per collection, not one per
  link. After a publish `website.items` says what moved (`moved`): an item's own addresses, every item for a live template's
  publish, none for another page's (read and publish speed RP3; `test/server/paths.test.ts`).
- `server/read.ts`: the read models (a page with its node tree, `PublishedPage.tree`;
  `getCanvasPage`, the draft for the canvas) and the site data's parts (`siteParts`: the navigation and footer per
  language and the paths they link to are kept in the plugin's cache, `pluginCache`, tagged with the site settings and
  every collection they were read from, so a save, publish or delete there clears them; the theme is read every time);
  `server/layout.ts` (the published navigation and footer, read by their published version only), `server/theme.ts` (the
  published and draft theme, its field, save and publish checks, its changes for the history, its media use), `server/styles.ts` (`saveStyles`,
  `localStylesSaveCheck`, `compileStylesPublishCheck`; a node's local styles stay while its working copy, its
  published version or a version waiting to be published has it, `versionsAwaitingPublish`, each read again `FOR SHARE`
  against a save's `FOR UPDATE`), `server/seo.ts` (`seoWarnings`, the search engine lint; a missing h1 is the
  accessibility check's `heading-missing`), `server/accessibility.ts`
  (`accessibilityPrecheck`, `accessibilityPublishCheck`, `accessibilityTask` (the thread task: `validateTree`, then
  `@shadestack/a11y`'s `checkAccessibility`; a run that stops with `internal` publishes nothing), core calls each as the
  plugin's code (`forPlugin`), `accessibilityBudget`; the check's input, which the publish compares with what the precheck checked, holds only the
  styles the page reads: the sheet's global parts and the local styles of its own tree and its components'), `server/redirects.ts` (`followMoves`, `followPluginSwitch`), `server/builds.ts`
  (`siteRebuild`; `callBuildHook`, the webhook POSTed with `pluginFetch` and `allowInternal: 'rebuild'`; `reportBuild`, `rebuildNow`), `server/preview.ts` (preview links, the canvas link `createCanvasLink`, `previewOrigins`),
  `server/mcp.ts` (its MCP tools: pages node by node, `website_add_node`, `website_update_node`, `website_move_node`,
  `website_remove_node_from_draft`, `website_translate_texts`, `website_set_structured_data`, `website_duplicate_node`, `website_duplicate_page`), `server/data.ts` (the editor's data, editor plan
  C4a: `editorData`, the types bindings are checked with (the visitor's too), the data sources, the site's values and
  the routes client islands may call (C4b); `sampleItems`, a
  source's first items as live values; `GET /api/plugins/website/data` and `/data/items`; `shared/data.ts`),
  `server/routes.ts`. A page's read model gives its own field values (`PublishedPage.entry`; an item page its item's,
  `@shadestack/render`'s `sourceItemValue`), and the publish check checks its bindings with `treeTypes` (a template's against its item).
- `admin/`: `ThemePage.vue`, `RedirectsPage.vue`, `BuildsPage.vue`, `EditorPage.vue` (the visual editor, decision website:0002,
  a `fullScreen` page with its own header: the site's edit route in an iframe at each breakpoint, the colour modes,
  the selected node's path; editor plan C2 and C3: the page's elements and texts, changed with `@shadestack/tree`'s
  operations and sent to the canvas as patches, the styles compiled with `compileStyles` and sent as `styles`, one
  undo history over both, the clipboard, the shortcuts, the language text is written in, saving the page with its
  `baseVersionId` and then the styles; what is typed while a save is on its way stays as unsaved changes, a page in
  conflict saves nothing until Reload, and Reload or a restored version starts the undo history over), `StructurePanel.vue` (the nodes as a tree, selection, folding, drag and drop
  where the nesting rules allow), `ElementPicker.vue` (the elements that fit where the new one goes),
  `ElementSettings.vue` (the selected element's tag, its tag's attributes from `@shadestack/tree/html`, a text's words
  per language, a bound value's formula; a link's `href` through core's link picker, `FieldLink`: a page by id
  (`EntryLink`) or an address, its new tab as `target="_blank"`; a bindable enum, `aria-current`, with its bind
  button), `DataPanel.vue` (the Data tab, C4a: a text, an element's bindable
  attributes, an If's condition and Otherwise, an Each's source, settings, item name, key and "none" list),
  `FormulaBar.vue` (the `fx` bar: checked as typed, the problem marked, the value now, autocomplete),
  `DataPicker.vue` (what may be read, with live values), `IslandState.vue` (a client island's state, C4b),
  `ActionsEditor.vue` (an element's events and their actions in a client island), `bindings.ts` (the scope where a
  node stands, islands' included, the picker's tree, a formula checked as the save checks it, what it shows now,
  autocomplete, a client island's forms and first values, a component's `props`; no Vue), `ComponentsPage.vue` (the
  library: made, opened, removed, where it is used; the starter components, added), `ComponentPanel.vue` (a
  component's properties, slots and variants; a source property's data source), `InstanceSettings.vue` (a use's
  variant and properties), `SourceSettings.vue` (a data source and its settings: an Each's, a source property's),
  `EmbedSettings.vue` (an embed's HTML, read-only without `website.embeds.manage`), `MotionPanel.vue` with `motion.ts` (C7: the Motion tab, its presets, from/to states and the canvas preview), `LockSettings.vue` (C6: a
  designer's locks on the selected node: keep in place, keep styles, keep chosen settings; `EditorPage.vue` checks each
  change with `editProblems` against the saved page for builders and content editors, and `ElementSettings.vue` and
  `InstanceSettings.vue` take `locked` per field), `StylePanel.vue` (decision 0015: the element's own styles or one of its classes, made, renamed, taken
  off; the state, pseudo-element and container query; a control per allowed property; `originsOf`'s indicators),
  `StylesPage.vue` (the Site styles screen: the starting point, breakpoints, container queries and variable
  collections, with what is still used listed instead of removed), `site-styles.ts` (its changes, the uses of a
  variable, breakpoint or container query, renaming a variable with every reference; no Vue),
  `StyleValueInput.vue` with `StyleLength.vue`, `StyleNumber.vue` and `StyleColor.vue` (one typed value of each kind
  a property takes: a `calc` as two lengths and an operator, a linear or radial gradient with its shape, size, centre,
  **Repeat the colours** and each stop at a percentage or a length in `STOP_UNITS`), `styles.ts` (one declaration changed, new classes and their ids, the screens previewed, the kinds
  of value and their starting values; no Vue), `editor.ts` (the panel's rows, the selection, keyboard moves, what the
  canvas is sent, the history, the clipboard's format, new ids for pasted nodes, the picker's elements with If and
  Each, a tag's family and attributes, an If's and an Each's lists as rows; no Vue),
  `PagesWidget.vue`, `BuildsWidget.vue`, `EditorPanel.vue`, `AccessibilityPanel.vue`, `admin/locales/{en,nl,labels.nl,errors.nl}.json`. Like every plugin's screens they use the
  admin's auto-imports and their own types, never the admin's packages.

### Header and footer

The site's headers and footers are trees (decision website:0001's amendment), in the collection
`website-parts` (`PARTS` in `shared/collections.ts`: title, kind, default, content; hidden from the content menu; not
in core's entry tools, the AI makes them and drafts their trees with the website's tools, its role reading, making,
updating and deleting; `aiDeletes`: the AI moves one nothing shows to the trash with `website_delete_part`, `deletePart`
in `server/parts.ts`). A page's `layout` group picks one of each kind, or none (`noHeader`, `noFooter`). The old
globals (the `/globals` screens, `/api/globals/*`, the globals service and the `globals.*` actions) stay removed.

- `server/parts.ts`: `partFor` (the part a page shows: none, its own published pick of the right kind, the published
  default, or none) gives `PublishedPart`; `shownPartTree` reads the same tree through a transaction, for the
  accessibility check; `createStartingParts` makes the starting header and footer (`layoutStarter` in
  `server/starters/layout.ts`), their styles and their publish, called by `onEnable`, `POST /parts/start` and the site seed;
  `makeDefaultPart` switches the default (then asks for a rebuild); `partSaveCheck` keeps one default per kind, naming
  the one there is, and the partial unique index `website_parts_kind_when_default_unique` (the collection's `indexes`) holds it in the database;
  `pageLayoutSaveCheck` refuses a header picked as a footer and the other way round.
- `server/layout-sources.ts`: the data sources the starting trees loop over, `website.navigation`, `website.cta`,
  `website.footer`, `website.social` (`PLATFORMS`, with each platform's Lucide icon) and `website.footer-info`, read
  from the published Navigation and Footer entries, their links resolved (`linksIn`). A menu item's `current`
  compares its address with the page's, which core's data sources get with the language (`DataSourceOptions.page`,
  from the content API's `?page=`, sent per page by `@shadestack/client`'s `renderPublishedPage`, `pageAddress`).
  The starting header (`server/starters.ts`) binds each menu link's `aria-current` to it.
- `server/styles.ts` and `server/theme.ts`: saving the styles, or saving or publishing the theme, runs
  `consentContrastIssues` (the consent banner's `consent-*` variables and the theme colours they fall back to, 4.5:1
  in every mode); the theme's save and publish checks also want each web font to be a WOFF2 file.
- `server/styles.ts`: a part's local styles in `website_part_styles` under the tree id `part-<id>` (`PART_TREE`,
  `partShownIds`, `partStyledNodes`); `server/read.ts`: `resolvePage` gives a page its `header` and `footer` (none on
  the canvas) with their components, media and links, `getPublicLayout` the defaults (`/layout`), and the canvas of a
  part alone (`partCanvas`, the token's subject `part:<id>`, `PublishedPage.part`); `server/preview.ts`:
  `createPartCanvasLink`.
- `server/accessibility.ts`: a page is checked with the header and footer it shows as the layout's parts before and
  after it; a part alone around an empty page (`partAccessibilityPrecheck`, `partAccessibilityPublishCheck`), and its
  editor draft the same way (`checkDraftAccessibility` with the collection `website-parts`,
  `POST /parts/:id/accessibility/check`).
- `server/interactions.ts`: a part's interactions under the tree id `part-<id>` in `website_part_interactions`
  (saved as a page's, `website.pages.design`), trimmed on its save (`partInteractionsSaveCheck`, `partShownIds`),
  kept at its publish in `website_published_part_interactions` (`partInteractionsPublishCheck`), carried by
  `partFor` as `PublishedPart.interactions`; its islands play its own (`partInteractionLookup`, which the content check
  plays from).
- `server/components.ts`: `componentLookup` answers SHADE's widgets (`WIDGETS` from `@shadestack/tree`) by their
  `shade:` names.
- `admin/PartsPage.vue`: the Header and footer screen; `admin/EditorPage.vue` edits a part at
  `/plugins/website/parts/:id/edit` (`isPart`, the collection `website-parts`, its canvas link),
  `admin/HistoryPanel.vue` takes the collection and `admin/DraftAccessibility.vue` checks a part (`part`).
- On the site, `Base.astro` renders the page's `header` and `footer` with `renderPart` (`src/lib/page.ts`), the
  defaults from `shade.layout()` on its own pages, none on the canvas. A page has one interactions script:
  `Base.astro` takes the page's (`interactions`) and writes them with the header's and footer's (`allInteractions`).

### What SHADE gives it

Each through `@shadestack/plugin-sdk` ([Writing a plugin](https://docs.shadehq.dev/developers/plugins)):

| Manifest part or service | In SHADE | Used for |
| --- | --- | --- |
| `read` (read models, site data) | `shade/features/content-delivery/server/read-api.ts`, `manifest.ts` | pages, preview, redirects, `theme.css`, `styles.css`; `theme`, `navigation`, `footer`, … |
| `paths`, `paths.addresses.moved` | `shade/features/paths/server` | where pages and items live; redirects for moved ones |
| `fieldChecks` (`check`, `empty`, `changes`) on a json field | `shade/features/entries/server/field-checks.ts` | `website:tree`: the trees of pages, headers and footers checked on every write, and what changed in them for the version history |
| `saveChecks`, `publishChecks`, `publishPrechecks` | `shade/features/entries/server/save-checks.ts`, `publish-checks.ts` | page rules, local styles, compiling styles, accessibility (its worker run before the transaction) |
| `versionsAwaitingPublish` | `shade/features/content-delivery/server/waiting.ts` | keeping the local styles of versions in a release, a schedule or a review |
| `rebuild`, `requestRebuild` | `shade/features/content-delivery/server/rebuild.ts`, `rebuild-trigger.ts` | the site's webhook and builds |
| `callBuildHook`, `listBuildHooks`, `reportBuildHooks` | `shade/features/plugin-manager/server/build-hooks.ts`, `shade/features/content-delivery/server/build-hooks.ts` | the site's builds, in SHADE's one log of build hooks |
| `createPreviewToken`, `readPreviewToken` | `shade/features/preview/server/preview.ts` | preview links of pages, the theme and the layout |
| `adminFrames` | `shade/features/plugin-manager/server/admin-parts.ts` | framing the Preview address |
| `mediaUsers` | `shade/features/media/server/manifest.ts` | the theme's web fonts |
| `links` | `shade/business/codes/server/manifest.ts` | the theme of SHADE's link page (`themeStyles`, as `/theme.css` gives it) |
| `plugins.plugin.switched` | `shade/features/plugin-manager/server/plugins.ts` | redirects of a switched-off plugin's item pages |
| `threadTasks`, `runThreadTask`, `reportError` | `shade/kernel/plugins/thread-tasks.ts`, the API's thread entry (`apps/api/src/threads/task-thread.ts`) | the accessibility check (`@shadestack/a11y`) in a worker thread with its budget |
| `mcp` | `shade/features/ai/server/mcp` | its page tools |

### API

Session routes under `/api/plugins/website`: `POST /theme/preview`, `POST /theme/google-fonts`,
`GET`/`PUT /styles`, `POST /pages/:id/preview`, `POST /pages/:id/canvas` (a link to the page on
the site's edit route, `/preview/canvas`), `GET /pages/overview`,
`GET /pages/:id/accessibility`, `POST /pages/:id/accessibility/check`, `POST /parts/:id/accessibility/check`, `POST /parts/:id/canvas`, `POST /components/:name/canvas`, `POST /parts/:id/default`, `POST /parts/start`, `GET`/`POST /redirects`, `DELETE /redirects/:id`, `GET`/`POST /builds`; with the site's
build token, `POST /builds/report`. Public, under `/api/v1/account/website`: `GET
/social-image/:locale/:page/:key` and `GET /social-image/:locale/:page/:item/:key` (a page's generated social image,
PNG). Its pages, navigation, footer, posts and theme use the collection routes
(`/api/collections/website-pages`, `/api/collections/website-theme/singleton`, …): admins change and publish the
theme, editors read it. Read models under the plugin's prefix, `/api/v1/content/website`: `/pages`,
`/pages/by-slug`, `/layout` (the default header and footer), `/preview`, `/canvas` (the draft, for the edit route), `/redirects`, `/theme.css`, `/styles.css` (so `GET /api/v1/content/website/pages`).

### Tests

- `test/plugin.test.ts`: the manifest passes SHADE's checks, its texts in both languages.
- Two writes at once (W1-W8, W10): the SDK testing entry's `holdLock` holds a lock (a `lock table audit_log`) so one
  write stops before it commits while another runs (`untilWaiting`), in `starters`, `styles`, `theme`, `components`,
  `interactions`, `items` and `redirects` tests; `e2e/website.spec.ts` and `e2e/editor-components-and-starters.spec.ts`
  show the Theme page's and the component editor's CONFLICT and their Reload.
- `test/admin/editor.test.ts`: the structure panel's rows (an If's and an Each's lists too), the selection, keyboard moves
  (within, out of and into those lists), the canvas's operations, undo and redo, the clipboard and new ids for pasted
  nodes, every element the picker makes a page saves (If and Each with their bindings), tags and their attributes.
- `test/admin/editor/useHistory.test.ts`: undo and redo, and neither while a version is shown.
- `test/admin/bindings.test.ts`: the scope where a node stands (not an Each's item in its "none" list; the visitor in a
  server island, the state in a client island, the event in an action), the data picker's
  tree with live values, formulas checked as the save does with the part to mark, what a formula shows now,
  autocomplete, which attributes may be bound.
- `test/server/data.test.ts`: the editor's types, sources and live items (editors only), a page bound to its title and the
  posts saved, published and given with its own values, bindings to fields that aren't there refused with where.
- `test/admin/site-styles.test.ts`: collections with a dark mode and a variable of every type, a rename rewriting every
  reference, nothing removed while used (the theme's never), dark values dropped and restored, breakpoints and
  container queries changed and removed, the starting point locked by rules at breakpoints, ids from names.
- `test/admin/styles.test.ts`: a declaration changed in a node's local styles and a class (rules and local styles made and
  removed), class ids from names, renaming and containers, the screens previewed desktop-first and mobile-first, every
  allowed property in a section and named in both languages, every kind of value it takes starting valid, a typed
  number kept within its property's limits.
- `test/server/read.test.ts`: pages per language, a page in a language (SEO, media, links, alternates), the site data's
  parts, previews (only its own, only with a Preview address), the canvas's draft with its node tree, the nodes with
  local styles a page names, addresses kept apart; a link's `href` to a page by id given its address per language,
  the linked page kept, a link to a page that is gone refused; the site data's statements (at most 13 from the cache,
  the same answer as without it) and what clears its cache (a publish of the navigation, a linked page or item, the
  site settings); a page's social image (its own, the site's default, none, and the generated one: its address on the
  public route, a PNG of 1200×630 there, its key following the title, the site name and the theme, an item page's,
  none for previews, drafts and hidden languages).
- `test/server/social-image.test.ts`: which web font the generated social image takes, what its key follows, the
  dark colours of a site that starts dark, and the PNG for a short and a long title (drawn in Geist,
  `test/testing/fixtures/Geist-Variable.woff2`, under the SIL Open Font License in `Geist-OFL.txt`).
- `test/server/components.test.ts`: the library (admins only; a component's tree checked as one; instances on pages
  checked against it, a page given its components with their own styles; changes refused while used, naming the page;
  a component alone on the canvas).
- `test/server/starters.test.ts`: the starter components (listed for editors, added by admins only; their own styles and
  variant classes, in the admin's language; added once; the components their slots take, those the library has kept;
  List and Cards per data source; every one on a page with an embed, saved, published and passing the accessibility
  check).
- `e2e/site-seed.ts` builds the site's account pages from the account starters: `/account` (Sign in and My account,
  with My appointments and My orders when the appointments and commerce plugins are on), `/sign-up` and
  `/reset-password`, in Dutch and English, hidden from search engines.
- `e2e/site-seed.ts` adds every starter other plugins give and puts each on a page of its own at `/<name>`, with its
  defaults, published, for those plugins' site tests (`/appointments-booking`, `/appointments-host`).
- `test/server/given-starters.test.ts`: starters other plugins give (listed with their plugin, in the admin's language,
  none from a plugin that is off or named otherwise; added as ordinary components with their texts in the site's
  languages, their variant classes and their route calls checked; never with an embed; not while the route they call
  is gone; with a pick, asking for one of the giver's items, added once per item, the item as its property's default).
- `test/server/items.test.ts`: item templates and item pages; a template bound to its item (the item page's `entry`, a
  page's field refused on a template and an item's on a page).
- `test/server/redirects.test.ts`: hand-made redirects, no chains or loops, moved pages and items, a switched-off plugin's
  item pages.
- `test/server/builds.test.ts`: the webhook per rebuild through `pluginFetch` (the network stubbed with
  `stubPluginNetwork`), internal addresses and http only for the site runner's `/rebuild`, a redirect (301, 302 or
  307) failing with the words SHADE's frontends use (scheme and host only; none or an unreadable `Location` says "a
  redirect"), Rebuild now, build reports and their purge, only the plugin's own calls in its list. The sweep and the
  retention are SHADE's (its `build-hooks.test.ts`).
- `test/server/theme.test.ts`: the draft and the published theme, admins' and editors' rights, the schema, a stale
  save, WOFF2 and the consent banner's contrast at save and publish, media use, a theme publish beside a styles save
  (W7), the changes the history lists.
- `test/server/google-fonts.test.ts`: the Google Fonts CSS addresses asked in order, the latin WOFF2 files read from
  the answer (variable, regular, bold; only on fonts.gstatic.com), an unknown family refused, and the import through
  `pluginFetch` (the network stubbed): admins only, stored once in the media library, reused on a second import.
- `test/server/styles.test.ts`: saving validated styles, local styles removed with their nodes (once neither the draft, the
  live page nor a version waiting in a review, a release or a schedule has them) and their page, a stale sheet's
  styles of nodes that are gone, compiling on publish, background images whatever the publisher may read, the starting
  point switched only while no rule is set at a breakpoint.
- `test/server/accessibility.test.ts`: warnings kept, errors refused, a changed component, a run past its budget or failed,
  publishing from core's own routes, a slow check holding up no other publish, the check run before the publish locks
  anything (the page saves meanwhile; CONFLICT when the page or the styles it reads changed; another page's local
  styles going leave it be).
- `test/server/parts.test.ts`: the starting header and footer (once, published as the defaults, their loops over the
  layout's data sources, `aria-current` on the menu), the menu's `current` per page and language, dropdown items
  too, the default on every page, another a page picks or none, the defaults for `/layout`, one
  default per kind and switching it, a part pages pick not removed, a header not a footer, the accessibility check
  alone and on a page with its header, its draft checked with its own elements named, its animations (a designer's,
  on the site from its next publish, gone with their node), a part alone on the canvas.
- `test/server/mcp.test.ts`: its MCP tools, moved from SHADE's `tools.test.ts`.
- `test/server/bindings.test.ts`: what a tree's bindings and loops may name, moved from SHADE's `sources.test.ts`
  (7 November 2026): an Each's and a component instance's source and its settings, bindings to the entry, the site
  and a source's items (an item template's item), and islands (the visitor in a server island, state and actions in a
  client island, a route no plugin has).
- `test/server/trees.test.ts`: the content check, moved from SHADE's `tree-field.test.ts` (7 November 2026): elements and
  text in the site's languages, saved and published as checked, empty and migrated trees, scripts and unknown
  components and bindings refused, the library's components, embeds and who may add them, builders and content
  editors against the stored tree (pages and parts), forms and `page.languages`, data sources and an item template's
  bindings, media types per place.
- `e2e/styles.spec.ts`: the Site styles screen (a used breakpoint not removed and its use shown, the starting point
  locked, a breakpoint added, the theme's link, a collection with a dark mode and a renamed colour variable, saved,
  axe).
- `e2e/website.spec.ts`: its screens and settings in the admin, and a release of two pages whose first drops a
  styled node; `e2e/editor-*.spec.ts` (one per editor area: canvas, arranging, settings and styles, data, components and
  starters, parts; their stand-in for the site's edit route is `e2e/editor-helpers.ts`): the visual editor opened from a page's form, without and with a Preview address,
  at each breakpoint, the clicked node's path, axe; arranging elements (a keyboard move sent as a patch, delete, undo,
  redo, copy and paste, dragging into a section, the element picker, saving, and a save refused after someone else's;
  the tree's keys moving the focus, folding with Left and Right, Home and End, Backspace on a button leaving the page
  alone, Ctrl+S saving from a field);
  the settings panel (a heading's level, a link's address, a text in two languages); the style panel (the whole
  window without the sidebar, an element's own colour and a new class's size sent to the canvas as CSS, undo and redo,
  the origin indicator at a breakpoint, both saved, axe); the Data tab (a text bound to the page's title through a
  suggestion, with a refused formula first and the value now, a Repeat for each over the posts with its live item and
  its "none" list, a Show if refused and then kept, saved, axe); islands (an interactive part with a value added, its
  button's actions with a formula filled from the data picker, a part per visitor, saved, axe); an item template's
  text bound to its item (a page's field refused, the newest post's title as the value); components (made on the
  Components screen, a property shown by its heading in the editor, used on a page with its property filled, made from
  a selection, not removed while used, axe); starter components (Hero added, List added for posts, the hero used
  with its headline filled, an embed added and written, saved, axe); headers and footers (SHADE's to start from, a
new header built in the editor, faded in from its Motion tab, checked in Accessibility and published, made the default, axe); `e2e/site/canvas.spec.ts`: the
  site's edit route with an editor on the admin's origin (the page on the new renderer, every element marked, a tree and patches rendered, a patch on
  another revision answered with `resync`, selection, the colour mode, clicks that select instead of navigating, its
  headers and its render route's refusals); `e2e/site/website.spec.ts` (the starting header and footer around the pages, the header's menu on a phone, with the news page bound to its title, the
  site's name and the newest posts linked to their pages, its part per visitor rendered per request and its "show
  more" in the browser, its animations played with its own footer's from one script; each post's page from the posts'
  template) and
  every site test in
  the workspace: SHADE's built site on its content (`e2e/site-seed.ts`).
- In SHADE: `read-api.test.ts`, `moves.test.ts`, `save-checks.test.ts`, `publish-prechecks.test.ts`, `waiting.test.ts`,
  `rebuild.test.ts`, `frontends.test.ts`, `accessibility.test.ts`, `preview.test.ts`, `turn-off.test.ts`,
  `admin-parts.test.ts`, the API's `plugin-read.test.ts` and the architecture test (no website part in core) test the
  manifest parts it uses, on the `entry-probe` fixture.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Structured data (WS3): a page's `structuredData` group (`shared/collections.ts`: article, breadcrumb, a FAQ repeater,
  software application) holds typed presets, never JSON; `shared/structured-data.ts` converts between the stored
  group and the nested presets the MCP tools use (`presetsOf`, `groupOf`), and `server/structured-data.ts` writes the
  JSON-LD objects (`structuredDataOf`, the breadcrumb trail `breadcrumbsOf`) from the presets and the page's own
  fields. `resolvePage` puts them in `PublishedSeo.structuredData` (`@shadestack/render`); the site's layout and the
  starters hand them to `headData`, which checks and escapes them. Item pages have none. A software application
  without a category is refused on save (`pageSaveCheck`).
- The generated social image: `resolvePage` gives a published page with neither its own image nor the site's default
  one (`generatedImage` in `server/read.ts`) whose address is the public route above, ending in the image's key, a
  hash of what it shows (`socialImageKey`: the title, the site name, the theme's colours and the font file), so the
  address changes with it and the answer may be kept a day. The route (`getSocialImage`) draws the page as it is now,
  and answers NOT_FOUND for a page that isn't public in that language, one with an image, and a theme without a web
  font. `server/social-image.ts` lays it out with satori (the text as outlines in one of the theme's web fonts, the
  WOFF2 file decompressed by wawoff2, so no font of the server is used) and draws the PNG with the SDK's `svgToPng` (SHADE's image library, after the
  SVG upload check: satori's meaningless box attributes on a `path` are dropped first); images and fonts
  are kept in the process's memory, a few at a time, nothing stored. Previews get none. The search engine lint says
  nothing about images: a page without one is shared with the default or the drawn one.
- Copying (WS1): `server/duplicate.ts` copies a page as a draft (`duplicatePage`: every language through the collection
  service, slugs by `copySlug`, own styles and animations through `saveStyles` and `saveTreeInteractions` when the actor
  may change them, all in one transaction) and gives copied nodes their own styles (`copyOwnStyles`, for the MCP tool
  `website_duplicate_node`). `shared/copying.ts` holds what the editor and the server share: `withNewIds` (collects old
  and new ids), `componentSelection`, `withCopiedStyles`. `makeComponent` (`server/components.ts`, behind
  `POST /components/:name/make`) makes the component and gives back the tree with the instance, which the editor applies
  as one undoable change. Given the tree's animations (`interactions`), it stores those whose nodes all moved as the new component's (`splitInteractions`, saved against the revision the component was just made at, W2) and gives back what the tree keeps (`remaining`); one that names moved and unmoved nodes together, or an island animation that a node staying plays, can be kept by neither tree and is `dropped`, named to the editor and in the tool's result. The editor and the tool share this path; the tool saves the page's remaining animations with the draft.
  `website_make_component` is the AI's way to it, so the `ai` role holds `website.components.manage` (26 November 2026); only
  that tool reaches the action. It moves the nodes' own styles first, while they are still in the page's draft, as saving
  the draft drops the styles of nodes it lacks.
- Page editor top bar is `VisualToolbar.vue`; autosave is in `useEditor.ts` (a save 2 seconds after each change;
  changes during a running save are saved next; leaving or closing saves pending changes first). The conflict dialog's
  **Copy my content** copies the tree as JSON to the clipboard.
- Languages on the built site: `<html lang>` is the page's language; pages with more than one language carry `<link
  rel="alternate" hreflang>` for each visible language plus `x-default` (the default language's path); `sitemap.xml` is
  an index of one sitemap per visible language (`sitemap-nl.xml`, `sitemap-en.xml`), each listing that language's
  indexable pages with `hreflang` alternates and `x-default`; Pagefind groups pages by `<html lang>`, so search covers
  the visitor's language only; previews of hidden languages are `noindex` without alternates; the *Language switcher*
  starter lists the page's alternates.
- Error codes of the pages' save and publish checks: a slug already taken is refused with CONFLICT; making a page the
  template of a collection without item pages is refused with VALIDATION; a second template for the same collection
  (also among the live pages) is refused with CONFLICT naming the page that already is the template; a save whose base
  version is no longer the latest (someone else saved in between) is refused with CONFLICT and the editor offers to
  reload.
- Admin routes: the visual editor is `/plugins/website/pages/<id>/edit` for a page and
  `/plugins/website/components/<name>/edit` for a component (decision website:0002); the Header and footer screen is
  `/plugins/website/parts` (a part's editor `/plugins/website/parts/<id>/edit`); the Navigation and Footer screens are the collection routes
  `/collections/website-navigation` and `/collections/website-footer`; Site styles is `/plugins/website/styles`.
- Header and footer on the site: rendered on the same renderer as the page, with their own styles; `<main>` holds the
  page. AI clients read the published layout with the MCP tool `website_get_layout` (`content.read`), draft the
  headers and footers with the node tools (`partId`), and the Navigation and Footer entries with core's entry tools.
- The Footer's closing words (`copyright`, up to 1,000 characters, multi-line): `website.footer-info` gives one item
  per paragraph (a blank line between them), each split around its first `{year}`.
- Theme live preview: on opening, the Theme screen asks for a canvas link (`POST /api/plugins/website/theme/preview`)
  to the home page (else the most recently changed page) on the site's edit route `/preview/canvas` at the Preview
  address, default language (editor plan C9, decision website:0002); the iframe gets the page's draft tree, then, 150 ms after
  every form change, the canvas protocol's `styles` message (the web fonts as `@font-face` rules, the theme's variables
  and the site's styles compiled with the unsaved tokens as their theme variables, in place of what the last publish
  compiled); it waits until all tokens are valid; when the canvas (re)loads and says `ready`, the page and current
  tokens are sent again. Hidden below the `lg` breakpoint. On the canvas the `styles` message replaces the page's
  `<style data-shade-styles>` with a constructed style sheet (`document.adoptedStyleSheets`; `connectCanvas` in
  `packages/client/src/canvas.ts`), which comes after the saved theme, so the unsaved tokens win, and which the
  preview's Content-Security-Policy allows without `'unsafe-inline'`.
- Theme on the site: at build time the site fetches the theme with the site data and `Base.astro` puts one `<style>`
  rule in every page's `<head>`: `themeToCss(site.theme)` from `@shadestack/styles` (given again by
  `@shadestack/render` and `@shadestack/client/render`), e.g. `:root{--color-primary:#2563eb;…}`. Type scale
  `--text-xs`..`--text-5xl` each `base × ratio^step` in `rem`, `--text-3xl` and larger use `clamp()`; spacing
  `--space-N` each N × spacing unit in `rem`; `--radius` and `--container` in px. `site/src/styles/base.css` and the
  site's styles (`themeVariables`, the theme as their default variables) use these variables.
- Theme rules: `ThemeTokens` in `shared/theme.ts`, the plugin's own (core keeps no theme: a frontend without this
  plugin gets none from SHADE and styles itself), with `WebFont` and `DEFAULT_THEME` (the plugin's own default tokens,
  read with the schema; `@shadestack/styles` carries no theme); the site data's `theme` and `fontFaces` are `@shadestack/render`'s `PublishedTheme`; font
  defaults are system-ui / ui-monospace stacks; the colour and font patterns are what keep the generated CSS safe from
  injection and the code says never to relax them; the Theme page always saves the whole tokens; a stored theme
  missing newer keys is filled in per section from the defaults; the site, `/theme.css`, SHADE's link page, the social
  image and the published styles read the published version (the defaults before the first publish), and publishing
  it rebuilds the site as any entry's publish does. The visual editor sends the canvas the draft's web fonts with
  the styles.
- Theme web fonts: `ThemeTokens.webFonts` is `{ family, mediaId, weight, style }`; the public site data
  (`getPublicSite`) carries `fontFaces` (each font's family, weight, style and file address); the layout writes them as
  `@font-face` rules (`fontFacesCss` in `@shadestack/styles`) before the theme's variables, with
  `font-display: swap`; families and addresses that could end the rule are left out; the build copies font files into
  the site under `/media/…`, and the site preloads the first three files in each page's head; the preview loads them
  from SHADE's `/uploads` (CORS) and the Content-Security-Policy allows fonts from the site and the media address
  (`font-src`). Tests: the plugin's `theme.test.ts` (refusing an
  image, media use), `read.test.ts` (`fontFaces`), `e2e/website.spec.ts` (adding, saving, removing a font), core's
  `media.test.ts` (WOFF2 uploads, a plugin's use), `packages/styles/test/theme.test.ts` (`fontFacesCss`), the plugin's `test/shared/theme.test.ts` (the schema),
  `site/e2e/site.spec.ts` (the built site serves the font), `e2e/site/canvas.spec.ts` (the canvas takes the styles the
  screen sends).
- Redirects on the site: the site build (`site/src/pages/[...slug].astro`) fetches every redirect through the SDK
  (`shade.redirects()`) and makes a static page at each old path with `Astro.redirect`, unless a published page lives
  there; the fallback page is plain HTML with `<meta http-equiv="refresh" content="0;url=…">`, `noindex`, a canonical
  link to the target and a "Redirecting from … to …" link (used on hosting without these Caddyfiles and on the preview
  server). The build also writes `redirects.caddy` (`site/src/pages/redirects.caddy.ts`, rules from
  `site/src/lib/redirects.ts`): one `redir` per redirect, for the path with and without a trailing slash, with its 301
  or 302; both Caddyfiles import it (`site/Caddyfile`, `site/Caddyfile.runner`), so Caddy answers before it looks for a
  file; the file itself answers 404. The runner reloads Caddy after switching to a new build through Caddy's admin
  endpoint on `127.0.0.1:2019` (inside the container only). Paths or targets with spaces, quotes or `{` are left out of
  the Caddy rules (they still get the page).
- Redirect rules in code: paths are `RedirectPath` and targets `RedirectTarget` (`shade/features/paths/shared`, shapes
  SHADE keeps); the New redirect form checks input in the browser with the same schema as the server. `%` is refused
  because the site build decodes the path it renders, so an encoded path stopped the whole build; the site skips any
  old row with `%` (both the redirect page and the Caddy rule). `putRedirect` refuses a self-redirect (VALIDATION) and
  a loop (CONFLICT); a redirect pointed further because a plugin was switched off remembers its old target in
  `repointed_from`; deleting a page or item forgets its `public_paths`; automatic redirects are tracked per
  `<id>:<locale>`; a hand-made redirect from a published page's path is VALIDATION. Plugin redirects have source
  `plugin`; switching on removes those with that source and note; the turn-off field is normalised like any target so
  the skip of the target's own item page compares normalised paths; the redirects are written in the switch's own
  transaction, and switching on removes them in its transaction. Automatic redirects come from SHADE's
  events `paths.addresses.moved` and `plugins.plugin.switched`, which the plugin hears in `on` and SHADE delivers on
  its worker as the plugin itself (SHADE decision 0014): they write as the plugin and ask for the rebuild with `rebuild.request` in its `uses`; tested in
  `redirects.test.ts` ("follows a switch and moved pages as the plugin itself, with a rebuild in its own name"). Route: `/plugins/website/redirects`.
- Builds: statuses `pending` (webhook call under way), `sent` (2xx, with the response status), `failed` (error or
  non-2xx, with the status or message). The call is a `POST` to the webhook, no body, 10-second timeout, the URL read
  when the call fires, through SHADE's `pluginFetch` under the plugin's `network` capability; a `3xx` is not followed.
  Without a webhook URL requests are dropped: no row, no call. The builder reports at `POST
  /api/plugins/website/builds/report` (`reportBuild`, the site's build token of kind `build`; a read token or a session
  gets 403) with `{ ok, error?, startedAt }`, which marks every sent, unreported build from before the build started. A
  build still `pending` a minute after it started is settled as `failed` by SHADE's sweep of its build-hook log. Admin routes: the Builds screen is
  `/plugins/website/builds`; the build hook is the plugin's secret setting `buildHookUrl`, never sent back to the
  admin.

## Licence

Apache-2.0, like SHADE: see `LICENSE` and `NOTICE`.

RG Digital made the name SHADE and its logo. See [BRAND.md](https://github.com/shadehq-dev/shade/blob/main/BRAND.md).

## Releasing

A release has two parts: the signed package an instance installs, and the npm package for plugin authors.

### The signed package

An instance never installs plugins from npm: it runs packages signed by a key its operator trusts, or approved by an
admin (SHADE decision 0011). The package is built and signed on the machine that holds the private key, never in CI:

```
pnpm package                                         # dist/website-<version>.shade-plugin.json
pnpm exec shade-plugin sign dist/website-<version>.shade-plugin.json --name <key name> --key <private key file>
```

Anyone can build this plugin from its source and sign it with a key of their own; an instance trusts the keys its operator sets in `SHADE_TRUSTED_PLUGIN_KEYS`, or an admin approves the package.

### npm

The package, `@shadestack/plugin-website`, goes to npm, public, with its own version line (SHADE decisions 0005, 0012
point 7 and website:0001 point 20): the whole plugin, with the editor's SDK for plugin authors (`./sdk`, `./sdk/testing`). Its
`files` say what goes out; tests, browser tests, scripts and configuration stay here. The signed package an instance
installs is made separately (above).

```
pnpm release              # a dry run: stages, packs and checks the package, publishes nothing
pnpm release --publish    # the same, then publishes it with npm provenance (the release workflow only)
```

`scripts/release.ts` holds the package to the rules SHADE's `pnpm release:packages` holds a framework adapter to: a
`## <version>` section in `CHANGELOG.md`; the plugin SDK as a peer with one caret range that holds the workspace's SDK
and equals the manifest's `shade`; `access: public`, `license: Apache-2.0`, and `LICENSE` and `NOTICE` in the tarball;
`workspace:` ranges published as the linked package's version, none left; every export target in the tarball, nothing of
`test/`, `e2e/` or the repository's configuration, and every import inside the package or declared. Publishing also
refuses a version npm has already, an `@shadestack` dependency npm doesn't have yet, a git tree with changes and a tag
other than `v<version>`.

To release: give the version a `## <version>` section in `CHANGELOG.md` with the SHADE versions it supports, set
`version`, merge, then push the tag `v<version>`. The workflow (`.github/workflows/release.yml`) checks out the SHADE
workspace with this commit, runs the typecheck and tests, then `pnpm release --publish` with the repository secret
`NPM_TOKEN`. Run by hand, it is a dry run unless `publish` is ticked.
