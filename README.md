<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Website

A SHADE plugin (`website`): a client's website, edited in SHADE's admin and read by the site over the read API.
Pages, the navigation and footer around them, posts with pages of their own, the theme and the site's styles,
redirects, the site's builds and its Preview address (decision 0013). It uses SHADE only through
`@shadestack/plugin-sdk`, and works with SHADE `^0.1.0`. A new instance has none; install it for clients with a site.

Until October 2026 this was part of SHADE's core (`shade/features/pages`, `layout`, `redirects`, the theme in
`settings`, the deploys in `publishing`); decision 0013 made it a plugin. Earlier history is in SHADE's repository.
The old visual editor was not moved; the new editor (SHADE's website editor plan, track C) is built here. Until it
lands, pages are edited as entries, with the blocks field's editor.

## What it does
- **Its collections**, with generated tables in its migrations: pages (`website-pages`: a slug, SEO, blocks; the empty
  slug is the home page), navigation and footer (singletons), posts (`website-posts`, with item pages). A page marked
  as a collection's template gives each published item a page at `/<item path>/<slug>`, for any collection with item
  pages (the shop's products too). Its save checks keep the site's own paths free and one template per collection.
- **Publishing a page** compiles the site's styles and runs the accessibility check on the server (in a worker thread,
  30 seconds at most): errors refuse the publish, warnings show in the *Accessibility* panel beside the page.
- **Theme** (`/plugins/website/theme`): colours, fonts, sizes, web fonts from the media library and the client's own
  CSS, with a live preview from the Preview address. Its tokens are the default variables of the site's styles.
- **Redirects** (`/plugins/website/redirects`): kept by hand, and made when a published page or item moves (SHADE's
  `onAddressesMoved`) or a plugin with item pages is switched off (`onPluginSwitch`); never chains or loops.
- **Builds** (`/plugins/website/builds`): every rebuild calls the site's build hook (a secret setting) and is
  logged; the site's builder reports back with its build token (`POST /api/plugins/website/builds/report`).
- **The read API**, under the plugin's prefix `/api/v1/content/website`: `/pages`, `/pages/by-slug`, `/preview`,
  `/redirects`, `/theme.css`, `/styles.css` (`/api/v1/content/website/pages` …; no aliases at the old unprefixed
  addresses, as nothing was released), and the site data's `theme`, `fontFaces`, `navigation`, `footer`, `links` and `clientCss`, as SHADE's site and the
  framework packages read them.
- **MCP tools** for AI clients: list and read pages and the layout, draft pages and change their blocks one at a time,
  translate a block. Never publishing.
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
plugins' site tests install this plugin first (`siteE2eConfig(…, { plugins })`), so its `e2e/site-seed.ts` is the
content every site test builds on.

## Releasing it
```
pnpm package                                         # dist/website-<version>.shade-plugin.json
pnpm exec shade-plugin sign dist/website-<version>.shade-plugin.json --name <key name> --key <private key file>
```

## Licence

Apache-2.0, like SHADE: see `LICENSE` and `NOTICE`.

The name SHADE and its logo belong to RG Digital and are not covered by the licence: see [TRADEMARKS.md](https://github.com/shadehq-dev/shade/blob/main/TRADEMARKS.md).
