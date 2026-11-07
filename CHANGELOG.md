# @shadestack/plugin-website

The website plugin's package has a version line of its own (SHADE decisions 0009 point 7 and 0013 point 20), as the
framework adapters do: a release says which SHADE versions it supports (its peer range on `@shadestack/plugin-sdk`,
and the plugin's `shade` range) and what changed for plugins built on its SDK (`./sdk`, `./sdk/testing`).

## 0.1.0

Not released yet.

- The first release: the website plugin (decision 0013) for SHADE `^0.1.0`, with the website editor's SDK for plugins
  that give it starter components: `@shadestack/plugin-website/sdk` (the tree and style builders, the starter helpers,
  `NodeTree`, `TreeNode` and the binding types, from SHADE's plugin SDK) and `@shadestack/plugin-website/sdk/testing`
  (`checkComponent`, from SHADE's plugin SDK's testing entry).
