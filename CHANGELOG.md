# @shadestack/plugin-website

The website plugin's package has a version line of its own (SHADE decisions 0012 point 7 and website:0001 point 20), as the
framework adapters do: a release says which SHADE versions it supports (its peer range on `@shadestack/plugin-sdk`,
and the plugin's `shade` range) and what changed for plugins built on its SDK (`./sdk`, `./sdk/testing`).

## 0.1.0

Not released yet.

The first release: the website plugin (decision website:0001) for SHADE `^0.1.0`. A business's site in SHADE's admin:
pages, posts, the navigation and footer, the theme, redirects and builds, edited in the visual editor over the real
site and by AI assistants over MCP, with an accessibility check before every publish. Elements, typed styles (a
few of them experimental, as the MCP tools say), animations, components and starters, structured data per page, and
videos and maps behind the visitor's consent.

For plugins that give the editor starter components: `@shadestack/plugin-website/sdk` (the tree and style builders,
the starter helpers, `NodeTree`, `TreeNode` and the binding types) and `@shadestack/plugin-website/sdk/testing`
(`checkComponent`).
