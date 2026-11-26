# 0004 — Site templates: a site's design as a file anyone can open

**Status: Proposed** (27 November 2026). Nothing of it is built. It would amend [website:0001](./0001-website-editing-is-an-official-plugin.md) points 5 and 20 (a theme can be installed from a template; the template format is part of the plugin's published API) and leans on [0007](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0007-postgres-and-redis.md)'s rejected `.zip` export, amended with it. Changes: [history](history/0004.md).

## Context
A new site starts from the plugin's starting header and footer, the default theme and an empty page list. Building
a first design takes a designer hours, and nothing made on one instance can be carried to another: the starter
components are single components, the starter projects in the frontend kit are code for a headless frontend, and
the instance export (0007 point 11) is for leaving SHADE, not for reusing a design. Its content import
(0007 point 11.12) brings back collections and media but not plugins' tables, so the site's styles and components
are lost on the way.

Everything a design is made of is already the plugin's and already checked when it is saved: the theme entry
(website:0001 point 5), the site's styles (point 6), components, headers and footers (point 3), navigation, pages and
item templates (point 4). Media is referred to by id everywhere. A template is those pieces written out as files,
with the media beside them, read back through the same checks.

Dimitri asked on 27 November 2026 for templates people can open, read and change to their own needs, even if that
means some of them take the design and never use it in SHADE.

## What it decides
1. **A site template is the website plugin's, and data only.** Core never knows a template, as it never knows a
   page (website:0001 point 16). A template holds no code: no plugin, no script, nothing that runs on the server.
   That is why it needs no signature and no approval, unlike a plugin package
   ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)).
2. **What it may hold, every part optional.** The theme and its web fonts, the site's styles (variables, breakpoints,
   containers, classes), components with their styles, headers and footers, navigation and footer content, pages
   with their local styles and interactions, item templates, and media. A template with only the theme and the site's
   styles is a theme: one format for both (their names are an open question, point 18).
3. **Checked as a save.** Installing runs every piece through the checks a save in the admin runs: the tree check,
   the style sheet's, the theme's contrast and WOFF2 checks, the accessibility check on publish, the roles of
   [website:0003](./0003-what-each-editor-role-may-change.md) for the installer. SVG files pass the allow-list
   of `@shadestack/svg`. Raw HTML embeds are left out of a template, so the embeds permission never comes up.
4. **Media by key, rewritten on install.** Inside a template, trees, the theme's fonts and pages' SEO images refer to
   media by a key of the template (`media:hero.jpg`), never by an instance's id. Installing uploads each file as
   ordinary media and replaces each key with the new id; a key with no file is refused.
5. **Licences are part of it.** The manifest names the template's licence, and for every font and image its licence
   and source. A template without them is refused. A font or photo that may not be passed on can't go into a
   template by accident, which matters most for the public gallery (point 16).
6. **Other plugins' pieces are named, never needed.** A template that uses another plugin's starters (a booking
   form, a product grid) lists that plugin under `uses`. Without the plugin, those pieces are skipped and the install
   says which, as contributions are applied only when the receiver is there.
7. **Two file formats with the same files inside.** `.zip` for people: the gallery offers it and "Save as template"
   writes it unless asked otherwise, because Windows and macOS open it with a double click and zip it up again after
   an edit. `.tar` for SHADE itself (the console, scripts, Shade Desk), like the backup and the export. Installing
   accepts either.
8. **SHADE's own archive code, no dependency.** The zip reader and writer are written for SHADE, like the tar
   writer before them (0007 point 11.1), with Node's own `zlib` for deflate. Both live in one small package that
   core and the plugin import (to be built); its name and the move of the tar code are settled when it is built,
   and 0007 is amended then. Dimitri, 27 November 2026: our own code, so core stays clean.
9. **Readable inside.** A `README.md` first, saying what each file is for. JSON indented, with its keys in a fixed
   order so two versions compare line by line. One file per page, component and header or footer, named by its
   slug or name. Media under its own file name. A `site/` folder may hold every page rendered to HTML and CSS, for
   someone who wants the design without SHADE; installing ignores it.
10. **Hashes say what changed, they don't refuse.** The manifest lists every file's SHA-256. An edited template no
    longer matches, and that is allowed: installing says which files changed since the template was made and goes
    on, because the checks of point 3 keep the instance safe, not the hashes. A download from the gallery is checked
    against the hash the gallery publishes beside it.
11. **Errors an editor can act on.** A refused piece names its file and the place inside it
    (`pages/home.json: content.children[2]`), and what the check wanted.
12. **Unpacked with care.** A template is at most 50 MB. Entries with `..`, an absolute path or a link are refused,
    and so is a file the manifest doesn't list (except `site/`), and an archive that unpacks to many times its own
    size. A zip is read from its central directory, in memory, which the size cap allows.
13. **Installing into an empty site.** An admin installs a template from a file, or picks one when the plugin is
    first set up. It writes ordinary rows: from then on the pages, components and styles are the site's own, as an
    added starter becomes an ordinary component. The theme arrives as a draft of the theme entry and is published
    like any theme change; pages arrive as drafts. A short record of each install (template, version, hash, who,
    when) says where a design came from.
14. **Installing into a site with content** (to be decided, point 18.2). The proposal: the theme as a draft, as in
    point 13; a component, class or variable whose name is taken is left alone, as with starters; pages as drafts,
    with a taken slug given a new one; headers and footers replaced only when the admin ticks it.
15. **Save as template.** A designer can write the current site, or a chosen part of it, as a template: the
    published versions, media turned back into files and keys, every licence asked for before the file is written.
    It is also the readable way out for the plugin's styles and components that the content import leaves behind.
16. **A public gallery, built as static pages.** Our templates are kept as folders in a repository and packed by a
    script. Each is rendered by the site renderer to plain HTML and hosted as static files beside the docs, on a
    subdomain of its own: no instance runs behind it, so there is nothing to sign into and nothing to attack. Each
    template has its pages to click through, its licences and its download. It is curated (ours only at first, 0011
    turns down a marketplace for now) and stays behind access control until the public release.
17. **The plugin ships at most one template.** Media makes a package heavy; the others come from the gallery.
18. **Open questions** (for Dimitri):
    1. The names. "Template" already means an item template, and "starter" a starter component and a starter project.
       Proposed: **theme** for the look alone and **site template** for the rest, or another word for both.
    2. Installing into a site with content (point 14) now, or only into empty sites at first.
    3. An "Install from the gallery" button in the admin, which fetches from outside: off by default, with the
       gallery's hash checked, or no button and the file downloaded and uploaded by hand.

## Rejected alternatives
- **Templates as plugins.** A plugin is code, needs signing or approval, and installs on a restart; a design is data
  the plugin already knows how to check.
- **Only `.tar`, as the export.** SHADE could reuse its code, but people can't open and zip up a tar on every system
  as easily, and Dimitri wants templates people edit.
- **A zip library** (`fflate` and others): a dependency for a format small enough to write, against keeping core
  clean.
- **One JSON file with media as base64**, as a plugin package: a third bigger, read whole into memory, and not
  something a person edits.
- **A live demo instance per template behind the gallery.** Costly to run and open to anyone; static pages show the
  same design. The demo instance (its own plan) can still offer "try it in the admin".
- **Refusing a template whose hashes don't match.** It would refuse every edited template, which is the point of
  zip; the checks keep the instance safe.
- **Keeping installed templates on the instance**, to update a site when a template changes. Once installed, the
  design is the site's own and changes with it; an update would overwrite a designer's work.

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| A path out of the unpack folder (`../`, an absolute path, a link) | Refused before anything is written (point 12) | To be built |
| A zip bomb, or a file far past the cap | 50 MB cap, a limit on how far it may unpack (point 12) | To be built |
| A script or a hostile style in a tree, the theme or the site's styles | The same checks as a save (point 3); embeds left out | To be built |
| A script in an SVG | The `@shadestack/svg` allow-list (point 3) | To be built |
| A template overwriting a live site | Pages and theme arrive as drafts; taken names left alone (points 13 and 14) | To be built |
| A font or photo passed on without the right to | A licence and source for every one, or the template is refused (point 5) | To be built |
| A gallery download swapped on the way | The hash published beside it (point 10) | To be built |
| Someone without design rights installing one | Installing is an admin's; the roles of website:0003 hold for every piece (point 3) | To be built |

## Revisit when
- Others want to share templates in the gallery: then who reviews them, and whether a signature says who made one.
- A template needs code (an island with its own script, a plugin of its own): it is then a plugin, not a template.
- 50 MB is too small for real templates, or a zip read in memory is too heavy for the API.
- A second plugin keeps a website, and its pieces belong in a template too.
