# Decisions

The website plugin's own decision records: what was decided, why, what was turned down, how it is defended, and
what would make us look again. They are cited as `website:0001 point 5`, and follow the rules of SHADE's records
([SHADE's index](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/index.md), "How records change").
They were SHADE's records 0013, 0021 and 0022 until 26 November 2026, with their point numbers kept; SHADE's index
maps them.

| Record | Title | Status | In one line |
| --- | --- | --- | --- |
| [0001](0001-website-editing-is-an-official-plugin.md) | Website editing is an official plugin | Built, except publishing to npm and the WordPress importer's entry | Pages, theme, navigation and builds are the website plugin's; core keeps no site structure |
| [0002](0002-editing-over-the-real-frontend.md) | Editing over the real frontend | Built, except canvas helpers for frameworks other than Astro | The editor works on the real frontend through a canvas protocol |
| [0003](0003-what-each-editor-role-may-change.md) | What each editor role may change | Built | The website editor's roles, enforced by the tree check on every save |
| [0004](0004-site-templates.md) | Site templates: a site's design as a file anyone can open | Proposed (27 November 2026) | A site's design as data in a `.zip` or `.tar`, checked as a save on install, with a static public gallery |
