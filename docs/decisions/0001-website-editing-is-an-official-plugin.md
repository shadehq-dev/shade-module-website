# 0001 — Website editing is an official plugin

**Status: Accepted** (points accepted from 21 October 2026; moved from SHADE's records on 26 November 2026). Built, except publishing the plugin's package to npm, which waits for the release job, and its server entry for the WordPress importer (both point 20). Points 14 to 17 are core's, in SHADE's records. How it is built: the plugin's `README.md` ("What it does", "Code and tests", "Behaviour in detail"). Changes: [history](history/0001.md).

## Context
SHADE runs underneath client systems ([0001](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0001-what-shade-is.md)). It started as a website editor, and the website
was threaded through core: the AI tools edited pages and read the layout, delivery assembled the site data from the
layout and the theme, the plugin switch made redirects, and references and data tokens knew the pages table. The first
attempt to move the website out (old 0043 point 3, the first draft of old 0047) stopped there, so old 0047 kept pages,
blocks, layout, theme, redirects, preview and forms in core and only moved SHADE's own site and analytics out.

The cleanup that followed gave core front doors for references and paths ([0003](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0003-the-code-and-the-api.md)), let
plugins add manifest parts and act as themselves ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md),
[0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md)), keep collections with tables of their own and promise their
names, and let core keep node trees in fields a plugin checks ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)). What
old 0047 found threaded through became a handful of named dependencies, and website editing moved into a plugin (old
0059, built and accepted on 20 October 2026). Nothing was live: no instance stored pages, so the tables moved
without a migration per instance. The block editor was then replaced by a visual editor over the real frontend (the
website editor, built in autumn 2026): pages are trees of HTML elements and components, not lists of blocks. The editor's own
decisions are [website:0002](./0002-editing-over-the-real-frontend.md) (the canvas) and [website:0003](./0003-what-each-editor-role-may-change.md) (roles and locks); components as
data were recorded in the records they changed.

The words are the glossary's (Dimitri, 21 October 2026; shade-docs `content/1.start/3.glossary.md`): the **content
API** and its manifest parts; **rebuild** (asking the frontends to build), **build** (what a frontend runs, and reports)
and **build hook** (a frontend's webhook), with "deploy" only for shipping a new SHADE image; the scheduled-publish
schedule; **team members** (except the `editor` role and the visual editor) and **user accounts**. The old names
(the read API, slots, `site.read`, `Public*`, `deploy.*`, editors, visitor accounts) are gone.

## What it decides
1. **Website editing is the official plugin `website`**, in its own repository `shadehq-dev/shade-plugin-website`, in
   the SHADE workspace as `plugins/website` like the other official plugins. It is installed as a trusted plugin
   ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)) for clients with a site. A new instance has none
   ([0001](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0001-what-shade-is.md)): no pages, layout, theme, posts or redirects, its site data without them (no theme: the frontend
   styles itself), and the plugin's read models answer 404.
2. **Its collections**, with generated tables in its own migrations, as commerce's are: pages (title, slug, SEO, the
   content as a json field the plugin checks, the header and footer it shows, item template settings; built in the
   visual editor), headers and footers (point 3), the navigation and footer singletons (the content they show), posts
   (title, slug, date, summary, image, text and SEO, with item pages) and the theme, a hidden singleton (point 5).
   Posts, navigation and footer were core's; an instance without the plugin has none of them.
   - Their permissions are the collections' own, publish and delete included. The plugin's other actions cover
     designing and building pages ([website:0003](./0003-what-each-editor-role-may-change.md)), the styles, the component library, raw HTML embeds, redirects
     and builds. The `editor` role gets designing and building pages, reading the theme, the styles and the library,
     redirects and builds by default; changing and publishing the theme, changing the styles and the library, and raw
     HTML embeds are the admins'. The `ai` role gets designing and building pages, reading the library, and reading and
     changing the styles. Its own reader reads published content, media and its six collections
     ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)).
   - Scheduled publishing, custom roles, reviews and releases ([0010](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0010-permissions.md),
     [0008](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0008-content.md)) work on them as on any collection. Data tokens never reach entries with an address of their own,
     as they never reached pages.
3. **The layout.** There is no separate "Globals" concept. The site's headers and footers are trees in a collection of
   their own, built in the visual editor and published like a page, on their own Header and footer screen.
   - One header and one footer are the defaults (a save check keeps one of each); a page picks another of the right
     kind, or none.
   - The menu, the footer's columns, the social links and the copyright are content on the Navigation and Footer
     screens: singletons saved through the collection service, with their version history, which the headers and
     footers read through loops over the plugin's data sources.
   - A published page carries the header and footer it shows, and the layout read model gives a frontend's own pages
     the defaults. Their local styles are kept apart from the pages'.
   - Switching the plugin on makes the starting header and footer, published as the defaults; the screen makes them on
     a site that has none.
   - What old 0008 removed stays removed: the globals screens, routes, service and actions. Layout changes are saved
     and published on their own, never together with a page. The AI drafts the layout as it drafts pages (27 November
     2026, so a site can be built over MCP; Dimitri: "Let it create, full freedom on design."): it makes headers and
     footers and changes their trees with the node tools (point 11), and the Navigation and Footer entries with core's
     entry tools. It never publishes a header or footer; a person does. It may delete one nothing shows (Dimitri: "Let
     it delete", confirmed "Correct"): never the default of its kind, never one a page picks; it goes to the trash,
     where a person restores it or removes it for good. The collection opts in with `aiDeletes` (SHADE decision 0010
     point 4): core allows the AI's delete only over its MCP token and in a context core made for this plugin:
     `website_delete_part`, or this plugin's own offered calls, checks and data sources running in that request. Only
     `website_delete_part` deletes a part, so its checks can't be gone around.
4. **Item templates and item pages.** A collection opts in to item pages, which needs a slug field and a public API;
   plugins do the same for theirs (commerce's products).
   - A page becomes a collection's template in its page settings, with an address for the items, translated like a
     slug: `nieuws` gives `/nieuws/<item slug>`, and in English `/en/news/<item slug>`. One template per collection.
   - The template page is not on the site itself, nor in the pages' data source (a template is a page of SHADE, not of
     the site), so a normal page can live at `/nieuws` (the overview). A page at the same path as an item wins.
   - Page slugs and item addresses may not start with what the site itself uses (its preview, search index, assets
     and server islands; old 0016). The account is pages of the site, built from the account starters (point 13).
   - A template's tree binds to the item it is shown for, typed as its collection's data source types an item (its
     fields, id and path), checked when it is saved and published. A loop inside it binds to its own items.
   - The read model builds an item page from the template with the item's values, and lists item pages with the
     pages, so the site's routes, sitemap and search need nothing new. Its SEO comes from the item: its SEO group if it
     has one, else its title, first long text (as the description) and first image.
   - Items from a collection with a template carry their page's path in data sources, so cards link to them. The
     template's preview, the canvas and the editor's live values show the newest published item.
   - Item pages of a plugin's collection leave the site while that plugin is off: their templates are skipped, so a
     build never trips over a collection it may not read ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)).
   - Core keeps the item paths of any collection through the paths registry (0012 point 31).
5. **The theme.** A set of tokens (palette, type scale, spacing, radius, container width), kept as the theme entry
   (point 2), so it has drafts, versions, a history and a publish like any entry ([0008](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0008-content.md)).
   - Its schema stays the guard against injection in the field check; its save and publish checks want each web font
     to be a WOFF2 file and the consent banner's colours to keep their contrast with the styles. A theme publish runs
     after core locks the entry's row and takes the styles' row shared first, while a styles save reads the published
     theme, so the two never both pass a contrast check the other breaks.
   - The tokens are the default variables of the site's styles ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)): "variables first, classes on top".
     The Theme screen (admins) changes them and previews the home page on the canvas ([website:0002](./0002-editing-over-the-real-frontend.md)): it sends
     the page's tree and, as the `styles` message, the web fonts, the theme's CSS and the site's styles compiled with
     the unsaved tokens. The theme's web fonts are media the plugin uses beyond its collections.
   - The theme is the plugin's alone: its schema and default are its own, and core keeps no theme setting, shape or
     default (Dimitri, 7 November 2026: "a frontend without the website plugin should already have its own styling and
     theme"). The theme as CSS is `@shadestack/styles`', beside the theme as variables, for every frontend that renders
     a site the plugin keeps.
   - A theme can also be installed from a file, alone or with a site template, as a draft of this entry (proposed,
     [website:0004](./0004-site-templates.md)).
6. **The site's styles** ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)): one style sheet beside the trees.
   - Saving the sheet validates it and stores the copy validation gives back, with the theme's tokens first. Saving a
     stale sheet stores no local styles of nodes that are gone.
   - Local styles are kept per tree (a page, a header or footer, a component) and node. Saving a page removes, in the
     same transaction, the local styles of its nodes that are gone; deleting a page removes all of its own.
   - A node is gone when neither the page's working copy, its published version nor a version waiting to be published
     has it. A waiting version is one an open release, a pending schedule or a pending review keeps
     ([0008](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0008-content.md)), and it goes live as it was kept. Each of these reads the version again with the entry's
     row locked (shared, against a save's exclusive lock), so a save either comes first and the version kept is its
     own, or waits and sees what keeps the version; one that finds a save came in between refuses with CONFLICT. So a
     draft never takes styling off the live site or off a version about to go live, and publishing removes what the
     new published version dropped and nothing else has.
   - Publishing a page compiles the sheet, last of its checks, and refuses one that doesn't compile. The site writes
     the styles the last publish compiled on every page.
   - A page's or a header's or footer's own styles and animations go live with it, and only then: the sheet a publish
     compiles holds each one's as it last published them. A change of them saves a new version of the page or part,
     carrying a mark of them, so it shows as unpublished changes and in the history, and needs the page's update
     action. Publishing a version that carries the current mark puts them live; an older version (through a release, a
     schedule or any other way) keeps those the page had live. Versions keep the mark, not the styles: restoring an old
     version restores its content only. Classes, variables, breakpoints and components' own styles are the site's
     design and go live with the next publish of anything.
7. **Accessibility on publish** ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)).
   - Publishing a page checks its tree against the component library as it is now, then runs the accessibility check
     on the server in a worker thread with a 30-second budget, with the page and the header and footer it shows, the
     library, the styles and the site's languages. Publishing a header or footer checks it alone.
   - Errors refuse the publish with their issues, whichever route publishes: the entry routes, releases, schedules and
     reviews (the AI never publishes); each calls the plugin's checks as the plugin's code. Warnings are kept beside the
     page and shown in its accessibility panel. The editor checks a draft on demand, storing nothing.
   - A run past the budget, one that stopped and a worker that failed don't publish, and go to the error log
     ([0018](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0018-errors-alerts-and-security-testing.md)). At most two checks run at once in an API process, each worker with memory limits; a
     check waiting for its turn counts against its budget.
   - The worker run is a publish precheck: before the publish's transaction (a release's: before its one transaction),
     on the version being published, so a slow or waiting check holds no pooled connection and no row lock. In the
     transaction the page is checked against the library again. The precheck's result counts only while what it
     checked is what is published: core refuses with CONFLICT when the page was saved meanwhile (and the publish named
     no version); the plugin when its components, the styles it reads (the sheet's global parts and the local styles of
     the trees it renders, never another page's) or the languages changed.
   - The scheduled-publish schedule runs each due publish on the API's own pool, not in the schedule runner's
     transaction, so a later one's precheck never runs while an earlier publish's row locks are held.
   - Beside it, a search engine lint on the page's saved fields: no meta description, a title (its SEO title, else its
     title) another page's working copy has too, noindex on, and a canonical address other than its own, on this site
     or another. Warnings only, never refusing a publish, worked out when asked and never stored: in the editor's
     accessibility panel and the AI's publish check. A page without an h1 is the accessibility check's, not repeated.
8. **Redirects**, kept by hand and following moved addresses and the plugin switch.
   - One redirect per old path, normalised without a trailing slash, to a site path or a full http(s) URL, 301 or 302.
   - No chains: adding a redirect points older redirects past it, and loops are refused.
   - A page or item whose live address changes redirects its old path (301), unless something else is public there now;
     a path that is an address again keeps no redirect. This covers translated slugs, renamed posts, a template whose
     item address changed, and pages and items that come back online under a new slug (core's moved addresses, 0012
     point 32).
   - A switched-off plugin's item pages redirect too, as the admin chose when switching it off.
   - On the site, the build turns redirects into static redirect pages; a page at the same path wins.
   - The Redirects screen needs the plugin's own redirect actions (the `editor` role has them, never the AI). Adding and
     removing one is audited and rebuilds the site.
9. **Builds and preview.**
   - The plugin's part of every rebuild calls the site's build hook and keeps its build log. The builder reports back
     using the site's build token.
   - The build hook is a secret setting of the plugin (it usually holds a token: stored encrypted, never sent to the
     browser). It may call public addresses, or the site runner's rebuild on the internal network, nothing else. Empty
     means no builds are asked for.
   - The **Preview address** is a setting of the plugin: where the site's preview server answers. A static site's own
     domain answers 404 for its preview (its Caddy sends drafts nowhere), so preview and the canvas need the preview
     server's address. Empty: the editor shows no canvas and says why. Whether preview and builds work depends on
     whether a site answers, not on a switch: an instance with a site sets these two beside core's Site URL, one
     without sets none and loses nothing.
   - The admin may frame only the origins the plugins that are on name, here the Preview address.
10. **Its read models**, served through the content API under its own prefix: the pages (all and by slug), previews,
    the canvas (a draft with its tree), the layout, the redirects, and the theme and the styles as CSS. Its keys of the
    site data are the theme, its font faces, the navigation, the footer and the links; core's site data types the last
    three and passes the theme's as the plugin gives them, checking the shapes SHADE's renderers read, so the
    navigation and footer content must keep matching what the layout's sources give. The site data, the theme's CSS,
    SHADE's own link page, the social image and the styles a publish compiles read the theme's published version (the
    plugin's defaults before its first publish); the Theme screen, the editor and its canvas show the draft.
    - A published page gives its tree, its own field values, the components it uses and its header and footer. These
      shapes are `@shadestack/render`'s, beside the renderer that reads them: the plugin gives them, every frontend
      reads them (with `@shadestack/client/render`'s site client), both already depend on it, and core serves the read
      models without knowing their shapes. Nothing is live, so the old unprefixed addresses are gone without aliases.
    - A published page with neither its own social image nor the site's default is given one drawn from its title, the
      site name and the theme (its colours and one of its web fonts), a 1200×630 PNG at a public route of the plugin,
      its address ending in a hash of what it shows, so it changes with them. It is laid out as an SVG with its text as
      outlines and drawn as a PNG by the SDK ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 19), on the server only, kept in the process's memory, never
      stored; a theme without a web font gets none, since no font of the server is used. Previews get none.
11. **Its MCP tools**, safe for the AI, drafting only. They list and read pages, the headers and footers, the layout,
    the site, the components (SHADE's widgets with them) and the starters; make a draft page; change a page's or a
    header's or footer's tree node by node or a whole part at once (a node, or the whole content, replaced by a subtree
    in one change); place the library's components and SHADE's widgets (their properties, variants, slots and parts);
    translate texts by node; set a page's SEO fields; set an element's own styles and a page's, header's or footer's
    animations, which go live when a person publishes it (point 6); make a header or footer, unpublished and not the
    default, and move one nothing shows to the trash (point 3); and add, change or remove the site's classes, variables
    and breakpoints, against the styles' revision, checked as the Site styles screen's save, which go live with the next
    publish. The Navigation and Footer entries take drafts through core's entry tools.
    - A node edit given the page's version is refused when the draft changed since. A dry run runs every check a save
      runs, in a transaction rolled back after them, and saves nothing. The publish check says what publishing the
      saved draft would (the accessibility errors and warnings, and point 7's search engine warnings) and publishes
      nothing.
    - The theme has a draft (point 5), so the AI reads it and saves a draft of it that a person publishes: it reads the
      draft and published tokens with their versions, and merges a partial change (a section or single tokens) onto the
      draft, with the version it was based on (CONFLICT when the draft moved) and a dry run. The merged theme must pass
      the whole schema and the save's checks, and the AI's publish stays refused like any collection's.
12. **Its admin parts**: the visual editor (full screen, for a page, a component, or a header or footer), the Theme,
    Styles, Components, Header and footer, Redirects and Builds screens under its sidebar group "Site", dashboard
    widgets (pages, the site's builds) and the editor and accessibility panels beside a page. The Theme screen is the
    theme entry's editor (the collection hidden from the sidebar's list): it saves a draft, publishes it, opens its
    history and holds the editorial plugin's slot for an entry's actions (schedule, release), and a save from a stale
    version is a CONFLICT with *Reload the theme*.
13. **The visual editor** is the plugin's (built in autumn 2026): the canvas over the real frontend
    ([website:0002](./0002-editing-over-the-real-frontend.md)), structure, the style panel, data and logic, components as data, roles and locks enforced by
    the API ([website:0003](./0003-what-each-editor-role-may-change.md)), interactions, versions, reviews and publishing, and SHADE's site on the new
    renderer. The old block editor and its layout editor were dropped, not moved.
    - **The component library** (labels, variants and a default variant; components' own styles). Admins make, change
      and remove components; everyone who reads pages reads them. A component is built in the same visual editor as a
      page, on the Components screen. Removing a property, slot or variant, or changing a property's type, is refused
      while a page (its working copy, live version or a version waiting to be published) or another component uses it,
      naming where; removing a component is refused while used. Labels change freely; a property's name is its key,
      kept. The library is what the pages' and the headers' and footers' content check takes components from
      ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md) point 9).
    - **Starter components**, which an admin adds to the library from the Components screen when they choose; once
      added each is an ordinary component, and a name the library already has is left alone. The plugin's own (listed
      in the README) include four account starters (sign in, create account, new password, my account), each an
      interactive part using the account action, linking to the others' pages through link properties. List and Cards
      loop over one data source, chosen when added, and are added once per source. Search is a client island that
      searches the site's index and repeats over its results. The language switcher repeats over the page's languages,
      its own as text and the others as links named in their own language.
    - Form is the forms plugin's starter, not this plugin's (built 18 November 2026): built from a published form, chosen
      when added with the starter's pick ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 26), its fields as elements with their texts in the site's
      languages, sending to that form, added once per form. This plugin's own Form starter is gone.
    - **Starters from other plugins** ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 21): the Components screen lists them beside its own with the
      plugin they come from, while both plugins are on. A given starter is a component as data, its name starting with
      its plugin's, its texts in English and Dutch, each of the site's languages taking its own or the English; it is
      checked as any component when added, never brings raw HTML, and its route calls name routes of plugins that are on.
    - A plugin that gives starters builds them with this plugin's SDK and checks them in its tests with its testing entry
      (point 20); appointments and commerce do. It takes this plugin as an **optional peer** (and a dev dependency for
      its tests), never as a requirement (Dimitri, 7 November 2026): it bundles the builders it uses, and without the
      website plugin its components are simply not registered while its own features (bookings, the shop) still work;
      a site without the website plugin shows the plugin's data, read as JSON, in a component its developer builds.
    - **Raw HTML embeds** are a permission of their own, held to by the pages' and parts' content check; anyone else
      saves a page or component with its embeds unchanged.
14. **What core keeps.** Core's: [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 31.
15. **What core gives a plugin for this.** Core's: [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 32.
16. **Core never names the plugin.** Core's: [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 33.
17. **The SDK says what went.** Core's: [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 34.
18. **Tests.** Core's suite runs without the plugin, on a fixture's collections (a collection with a tree, a slug, a
    singleton and item pages, and an address source). SHADE's site's browser tests and the plugins' site tests install
    the plugin first, whose site seed makes the site's generic content. Plugins whose pages are the website's
    (commerce's item pages, appointments' booking starter on a page) install it in their tests; their own code names no
    collection of it. The plugin's own tests mirror its source, its browser tests in `e2e/`.
19. **Moving tables.** One core migration dropped the pages, navigation, footer and posts tables, redirects, theme and
    deploys; the plugin's first migration creates its own. No instance stored them, so there was no copy and no way
    back besides the backup taken before an update. This is the one-time exception to "releases only add" that
    [0004](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0004-an-instance.md) records. Once instances are live, moving tables between owners needs its own answer.
20. **The plugin's package is a published API** (Dimitri, 7 November 2026): `@shadestack/plugin-website`, with its
    own version line, as the framework adapters have ([0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md)
    point 7): a changelog section per release saying which SHADE versions it supports, and SHADE's plugin SDK as a peer
    with one range. Besides the plugin itself, it gives plugin authors the website editor's SDK:
    - an SDK entry: the tree and style builders, the starter helpers, the tree's types, and how a page's bindings read
      fields, data sources' items, the site and the visitor (in the plugin SDK until 7 November 2026);
    - a testing entry, a starter checked as this plugin checks it when an admin adds it, for tests only;
    - (to be built) a server entry through which the WordPress importer makes a 301 redirect for each old permalink
      that changes, without touching the plugin's table, built with the importer ([0007](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0007-postgres-and-redis.md) point 11.10);
    - (to be built) publishing it to npm waits for the release job, like SHADE's own packages
      ([0005](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0005-releases-docs-and-the-native-flake.md)); until then the package is private;
    - (proposed) the site template format, `.zip` and `.tar`, is part of this API: templates made for one version
      install on the versions its changelog names ([website:0004](./0004-site-templates.md)).

    Generic helpers stay in the engine's packages. The theme's default is the plugin's own (`@shadestack/styles`
    carries no theme).

## Rejected alternatives
- **Website parts in core** (old 0047 points 1–2, and old 0043 point 3's first draft that stopped at the coupling).
  With the coupling gone, keeping them in core would make every instance carry a website it may never have, against
  [0001](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0001-what-shade-is.md).
- **The "own website" switch** (old 0042 section 1): a site setting that hid theme, layout, redirects, preview and the
  site's builds on an instance without SHADE's site. What it really switched was preview and builds, and those depend
  on whether a site answers (the Preview address, the build hook), not on a switch. An instance without a site
  simply has no website plugin.
- **Moving the old visual editor into the plugin.** It is replaced by the new editor (editor plan); moving it would be
  work thrown away, and nothing live depended on it.
- **A separate "Globals" concept** for header and footer (old 0008): a second save and publish flow, with its own API
  shape and permissions, duplicating what the collection service does for every entry. Headers and footers are trees
  in a collection, published like a page.
- **Unprefixed read models** (old 0059 point 2 before its "since then" note): read routes and site keys first come,
  first served, so a second plugin keeping a website (a shop's own pages) could clash. A prefix per plugin settles it
  for routes.
- **Core's own analytics, forms or the Astro site in this plugin** (old 0043 point 3's list): the forms plugin has the
  intake and the builder, because systems collect submissions too, so a site without this plugin can still show forms
  ([0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md)); analytics is its own plugin ([0017](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0017-privacy-and-the-european-market.md)); SHADE's site is a frontend in its own
  repository ([0016](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0016-frontends-and-the-rendering-core.md)).
- **Free CSS on pages** (old 0018's Custom CSS field, gone with the blocks it styled): styles are typed data, validated
  and compiled ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)); the style panel and the site's styles take its place.

## Threat model
Attackers: a plugin's code that uses what SHADE gives it (the SDK and the context it is called with), written with a bug
or carelessly (the website plugin's own included); a read or build token in a site's build; a team member with fewer
rights than the website's screens need; the AI tools writing what a prompt injection asked for; and anyone who can make
a page publish (a release, a scheduled publish, a review).

Not an attacker these checks can stop: trusted code ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)) that sets out to get
around them. It runs in the API's process and can reach what the process can (the database's own connection, the app
secret that signs preview tokens, core's rebuild port (`ctx.rebuild`) on every context), so the rows on preview tokens
and rebuilds hold for code that goes through the SDK (`createPreviewToken`, `readPreviewToken`, `requestRebuild`).
Against such code the defence is who may make a plugin trusted (a trusted key or the approval flow) and the review
before that.

Core's tests are cited by their path in the `shade` repository, the website plugin's by their path in the workspace
(`plugins/website/…`).

| Threat | Defence | Proven by |
| --- | --- | --- |
| A read model writing, or reading drafts it shouldn't, with an admin's token | Read models run as the plugin's reader: its own actor, reading only, with its `uses` and the site's published content, whoever called; in a read-only transaction, so its own SQL on `ctx.db` doesn't write; core runs `select 1` right after `SET TRANSACTION READ ONLY`, so the read model's first statement can't set it back | `shade/test/features/content-delivery/server/read-api.test.ts`: "runs a read model as the plugin's reader, whoever's token calls it", "runs a read model and a site part in a read-only transaction, so not even its own SQL writes", "keeps the transaction read-only when the read model's first statement asks for read-write" |
| A read model's answer redirecting a site's build, or passing headers of its own | Only an allowed type and a 2xx or 4xx status are sent, with the API's own headers | `apps/api/test/http/controllers/content.plugin-read.test.ts`: "answers JSON and its own allowed answers…", "never sends on a redirect, another status or a type off the allow-list" |
| A plugin taking over core's read routes or site keys, or another plugin's | Each plugin's routes are under its own prefix; a plugin named like a core segment serves none; core's site keys and a second claimant of a site key are refused at validation and at load | `shade/test/features/content-delivery/server/read-api.test.ts`: "refuses core's read routes and site keys, and paths it can't serve", "refuses a second plugin on the same site key" |
| A switched-off plugin still serving the site | Read models, site parts and address sources count only while their plugin is on | `shade/test/features/content-delivery/server/read-api.test.ts`: "needs content.read, and serves nothing while the plugin is off"; `shade/test/features/paths/server/moves.test.ts`: "counts a plugin's sources only while the plugin is on" |
| One plugin reading another's preview links through the SDK | A preview token names the plugin that made it and is read back only by it, in code SHADE called as it | `shade/test/features/preview/server/preview.test.ts`: "gives a token back only to the plugin that issued it, and only to code SHADE called as that plugin" |
| A public route rebuilding the site on every call | `requestRebuild` needs `rebuild.request` in `uses` for the plugin's own actor; a read token asks for nothing; bursts are gathered (also for a request on `ctx.rebuild` itself, past the SDK) | `shade/test/features/content-delivery/server/rebuild.test.ts`: "needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/features/content-delivery/server/frontends.test.ts`: "calls the frontends’ webhooks, then each plugin’s rebuild target that is on, once per burst (decision 0012)" |
| A rebuild target making the site rebuild forever | What a rebuild target asks for itself (`requestRebuild`, `ctx.rebuild.request`) is dropped | `shade/test/features/content-delivery/server/frontends.test.ts`: "never takes a rebuild asked for from inside a rebuild target, so a target can't make rebuilds loop" |
| The build hook reaching into the server's network | Only public addresses, or the site runner's `/rebuild`; a refused one is logged as a failed build | `plugins/website/test/server/builds.test.ts`: "calls an internal address only for the site runner's /rebuild" |
| A forged build report | Only the site's build token reports (`build.report`); a read token or a session is refused | `plugins/website/test/server/builds.test.ts`: "records the build report on the builds sent before the build started"; `plugins/website/e2e/website.spec.ts`: "takes build reports from the site's build token only" |
| A page published with an accessibility error, or past the check | The publish check runs on every publish route, as the plugin's code, in a worker with a budget; errors, a timeout, a failed worker or an `internal` stop refuse with VALIDATION and go to the error log | `plugins/website/test/server/accessibility.test.ts`: "refuses a page with an accessibility error, with its issues", "refuses a run past its budget, or one that failed, and writes it to the error log", "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code"; `shade/test/features/entries/server/save-checks.test.ts`: "runs a publish check as its plugin's code too, with the caller's actor, from core's context"; `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross" |
| A header or footer slipping an accessibility error onto every page | It is checked alone when published, and with every page that shows it | `plugins/website/test/server/parts.test.ts`: "are checked for accessibility when published, alone and on the pages that show them" |
| Slow checks holding up every publish, or the server | The check runs before the styles compile (the styles' row is locked only for its upsert); at most two workers at once, each with memory limits | `plugins/website/test/server/accessibility.test.ts`: "holds nothing other publishes need while a page's check runs…"; `apps/api/test/threads/task-threads.test.ts`: "runs at most maxThreads at once; …", "gives the thread its plugin, task, input and heap limit, …" |
| A check waiting for a worker holding a pooled connection and the page's row lock (or a release's) for up to 30 seconds, so publishes queue and run out of connections | The worker run is a publish precheck, before the publish's transaction (and a release's), on the version being published; in the transaction only the version (core: CONFLICT when saved meanwhile) and the check's input (the plugin: CONFLICT when components, the styles it reads or languages changed) are compared; the scheduled-publish schedule publishes each due one on the API's pool | `shade/test/features/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of a release before the release's transaction, …", "runs a due schedule's precheck after the schedules before it committed, never inside the schedules job's transaction"; `plugins/website/test/server/accessibility.test.ts`: "checks a page before its publish locks anything: …", "uses a precheck's result only for what it checked, …" |
| A release (or any publish) refused for ever because another page's local styles changed while its check ran | The check's input, and so what is compared, holds only the styles the page reads: the sheet's global parts and the local styles of its own tree and its components' | `plugins/website/test/server/accessibility.test.ts`: "compares only the styles a page reads: …"; `plugins/website/e2e/website.spec.ts`: "publishes a release of two pages when the first one dropped a styled node" |
| A page whose component changed under it | A change that removes what pages use, and removing a used component, are refused, naming where; publishing checks the page against the library as it is now | `plugins/website/test/server/components.test.ts`: "refuses a change that removes what pages use, naming them; and its removal while it is used", "takes instances on pages, checked against it, and gives a page the components it uses with their own styles" |
| Styles that inject CSS | Saving validates against the allow-list; publishing compiles and refuses a stored sheet that doesn't (written past the gate) | `plugins/website/test/server/styles.test.ts`: "stores what validation gives back…", "compiles the styles when a page is published, and refuses styles that don't compile" |
| A node's local styles reattached to a new node with its id | Saving a page removes its gone nodes' local styles in the save's transaction; saving the sheet stores none of nodes that are gone; deleting a page removes its own | `plugins/website/test/server/styles.test.ts`: "removes a node's local styles when a saved page no longer has it…", "stores no local styles of nodes a page doesn't have…", "removes a page's local styles with the page" |
| A draft (an AI's included) taking styling off the live site | A node is gone only when neither the working copy nor the published version has it; publishing removes what it dropped | `plugins/website/test/server/styles.test.ts`: "keeps the local styles of a node the live page still has when a draft removes it, until it is gone from both" |
| A later draft taking styling off a version waiting to go live (in a release, a scheduled publish or a review) | A waiting version counts as shown too (`versionsAwaitingPublish`), on saving a page, saving the sheet and publishing; each reads it again with the entry's row locked (`FOR SHARE` against the save's `FOR UPDATE`) and refuses with CONFLICT when a save came in between | `plugins/website/test/server/styles.test.ts`: "keeps the local styles of a node a version waiting to be published has (a review, a release, a schedule), until nothing holds it"; `shade/test/features/content-delivery/server/waiting.test.ts`: "names the versions an open release, a pending schedule and a pending review hold, and none once they are done", "leaves out unpublishing: …", "never keeps a version a save is replacing: …" |
| A save check's write surviving a refused save | Save checks run in the save's transaction | `shade/test/features/entries/server/save-checks.test.ts`: "undoes what a check wrote when the save is refused" |
| A page hiding the preview, search or the islands' path | Slugs and item addresses may not start with the site's own segments (`RESERVED_SLUGS`) | `plugins/website/test/server/read.test.ts`: "keeps page and item addresses apart from the languages, the site and each other"; `plugins/website/e2e/website.spec.ts`: "edits pages as entries of its collection, with the site's own paths kept free" |
| The admin framing another origin | `frame-src` holds only http(s) origins the plugins that are on name, asked as each plugin | `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "takes the origins that the plugins that are on name, asked as each plugin, and only http(s) origins" |
| The AI publishing or removing what it drafts, or drafting past its role | MCP never reaches a collection's publish, nor its delete but for a collection that says `aiDeletes` (to the trash only). The AI drafts pages, headers and footers (it makes them too, unpublished and not the default; their trees, own styles and animations), the Navigation and Footer entries, and the site's classes, variables and breakpoints; a person publishes. The `ai` role reads, makes and updates headers and footers, and moves one nothing shows to the trash with `website_delete_part` (never the default, never one a page picks); restoring, removing for good and publishing stay a person's. A class, variable or breakpoint change is checked as a save of the styles, against the revision read | `shade/test/features/ai/server/mcp/tools.test.ts`: "never lets MCP publish or delete entries of any collection, a plugin's too"; `plugins/website/test/server/mcp.test.ts`: "creates an unpublished page, from elements and text only", "never publishes a page, and reaches no other role's actions", "lists, reads and edits a header as a page: nodes, own styles, animations, the publish check and translation, as drafts", "makes a header or footer, unpublished and not the default, which a person publishes", "lets the AI draft the navigation and the footer, which a person publishes", "adds, changes and removes the site's classes, variables and breakpoints, against the revision it read", "moves one nothing uses to the trash, where a person can restore it", "refuses the default one, and one a page picks, saying why"; `shade/test/features/entries/server/trash.test.ts`: "lets the AI move an entry of a collection that says aiDeletes to the trash, never restore or purge it (decision 0010 point 4)" |
| A data token reaching pages | Data tokens refuse collections whose entries have an address (`linkable`) | `apps/api/test/routes/data.test.ts`: "needs collections for a data token, and only for a data token" |
| Redirect chains and loops | Every redirect points at a final target; a loop is refused | `plugins/website/test/server/redirects.test.ts`: "never makes chains or loops" |
| Core growing a website part again, or naming the plugin | The architecture test and the plugin names rule | `test/scripts/architecture/architecture.test.ts`: "has none of the website’s parts and imports none"; `test/scripts/plugin-names.test.ts` |
| The editor's saves carrying what the collection's owner didn't give, a binding reading what the page can't, or a role lifting a lock in the browser only | The plugin's content check (`website:tree`), which core runs at every save and publish, takes components, embeds and interactions only from the plugin's own library, permission and interactions, and checks bindings against its own `treeTypes` ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)); the publish check again; locks and roles enforced against the stored version | `plugins/website/test/server/trees.test.ts`: "refuses scripts, components the library doesn't have, and bindings to what isn't there", "holds builders and content editors to their role and the locks, against what is stored, on headers and footers too"; `plugins/website/test/server/bindings.test.ts`: "types what a tree's bindings read: the entry's own fields, the site and each source's items"; `plugins/website/test/server/data.test.ts`: "saves and publishes a page bound to its fields and the posts, and gives the site its own values" |

Not covered here: a due schedule publishes in its own transaction and is marked done after it: a process that stops
between the two publishes the same version again a minute later, which changes nothing. Redirects that fail to follow
a plugin switched off: the website plugin hears `packages.module.switched` after the switch's transaction, so when its
redirects can't be written the plugin is off without them until a retry writes them; a delivery that keeps failing is
listed among the failed deliveries ([0014](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0014-one-event-bus-and-realtime.md)).

## Revisit when
- An instance is live: moving tables between owners, or converting stored data, needs a migration path of its own.
- A second plugin keeps a website (a shop's own pages): read routes are already per plugin, but site keys are first
  come, first served; a namespace for site keys would be the answer.
- A site needs layout content that varies per page section (several menus): more headers and footers, or components,
  not more singletons.
