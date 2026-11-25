# @shadestack/plugin-website

The website plugin's package has a version line of its own (SHADE decisions 0009 point 7 and 0013 point 20), as the
framework adapters do: a release says which SHADE versions it supports (its peer range on `@shadestack/plugin-sdk`,
and the plugin's `shade` range) and what changed for plugins built on its SDK (`./sdk`, `./sdk/testing`).

## 0.1.0

Not released yet.

- **Decorative (hidden from screen readers)** in an element's Accessibility settings (25 November 2026): a switch that
  sets `aria-hidden="true"` or takes it out, with a hint that its words must show somewhere visible on the page too.
  The accessibility check already refuses it on anything that takes focus; the MCP tools could set it before.
- 3D transforms in the style panel and the Motion tab (25 November 2026, experimental): under Effects, **Perspective**,
  **Perspective origin** (once a perspective is set), **Children in 3D** and **Back side**; **Rotate** takes an angle or,
  as **About an axis**, an axis (x, y or z) and an angle; **Move** takes a third value, a depth, which starts at 0px.
  The Motion tab's states gain **Move closer**, **Tilt** and **Swing** (`translateZ`, `rotateX`, `rotateY`).
  `website_get_site` describes the axis and the depth, and the animation tools list the new keyframe parts.
- A text outline in the style panel (25 November 2026, experimental): **Text outline** and **Text outline colour**
  under Text, beside the text colour (the colour shows once a width is set); `website_get_site` lists
  `text-stroke-width` and `text-stroke-color` for the MCP style tools, marked "experimental: may change", as it now
  marks every experimental property.
- The SDK entry names what it hands over (25 November 2026): the tree builders `binary`, `bound`, `call`, `each`, `el`, `formula`, `lit`, `literal`, `not`, `on`, `path`,
  `show`, `slot`, `tree`, `use`, `when`, `words` and the style builders `ch`, `columns`, `fit`, `kw`, `num`, `pct`, `px`, `radius`, `rem`, `row`, `sides`, `stack`,
  `style`, `v`, instead of every export of `@shadestack/tree/build` and `@shadestack/styles/build`; `em` and `fr` are no longer handed over.
- Copying (25 November 2026): a page can be duplicated from the editor's menu and over MCP (`website_duplicate_page`), keeping
  every language's title, address and SEO, its own styles and animations; copied and pasted elements keep their own
  styles, and `website_duplicate_node` copies one in a page or into another; "Make component" is done by the server
  (`POST /components/:name/make`), and the AI makes components with `website_make_component` (its role holds
  `website.components.manage`, 25 November 2026).
- Structured data per page (25 November 2026): a `structuredData` group on pages with typed presets (article, breadcrumb,
  frequently asked questions, software application), written as JSON-LD in `PublishedSeo.structuredData`, and the MCP
  tool `website_set_structured_data`; `website_get_page` returns them.
- A new site's theme starts from SHADE's own look (17 November 2026): the colours, fonts, spacing and radius of
  `shared/shade-theme.website.json`, generated from SHADE's brand tokens, instead of blue on white with system fonts;
  switching dark mode on gives the default colours SHADE's dark ones (`DEFAULT_DARK_COLORS`).
- The plugin's migrations start again from one baseline, `0000_website.sql` (17 November 2026); a database migrated
  by the earlier history is refused at start with a message to reset it.
- Videos and maps behind the visitor's consent (SHADE decision 0018 point 6): consent categories `website.youtube`,
  `website.vimeo` and `website.maps` (OpenStreetMap) with their frame hosts as site sources, and the "Video or map"
  starter placing SHADE's `shade:embed` widget, turning a pasted YouTube or Vimeo link into its embed address.

- The first release: the website plugin (decision 0013) for SHADE `^0.1.0`, with the website editor's SDK for plugins
  that give it starter components: `@shadestack/plugin-website/sdk` (the tree and style builders, the starter helpers,
  `NodeTree`, `TreeNode` and the binding types, from SHADE's plugin SDK) and `@shadestack/plugin-website/sdk/testing`
  (`checkComponent`, from SHADE's plugin SDK's testing entry).
