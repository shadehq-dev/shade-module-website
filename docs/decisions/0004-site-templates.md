# 0004 — Site templates: a site's design as a file anyone can open

**Status: Proposed** (27 November 2026). Nothing of it is built. It would amend [website:0001](./0001-website-editing-is-an-official-plugin.md) points 5 and 20 (a theme can be installed on its own or with a site template; the site template format is part of the plugin's published API) and leans on [0007](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0007-postgres-and-redis.md)'s rejected `.zip` export, amended with it. Changes: [history](history/0004.md).

## Context
A new site starts from the plugin's starting header and footer, the default theme and an empty page list. Building
a first design takes a designer hours, and nothing made on one instance can be carried to another: the starter
components are single components, the starter projects in the frontend kit are code for a headless frontend, and
the instance export (0007 point 11) is for leaving SHADE, not for reusing a design. Its content import
(0007 point 11.12) brings back collections and media but not plugins' tables, so the site's styles and components
are lost on the way.

Everything a design is made of is already the plugin's and already checked when it is saved: the theme entry
(website:0001 point 5), the site's styles (point 6), components, headers and footers (point 3), navigation, pages and
item templates (point 4). Media is referred to by id everywhere. A site template is those pieces written out as files,
with the media beside them, read back through the same checks.

Dimitri asked on 27 November 2026 for site templates people can open, read and change to their own needs, even if that
means some of them take the design and never use it in SHADE.

## What it decides
1. **A site template is the website plugin's, and data only.** Core never knows a site template, as it never knows a
   page (website:0001 point 16). A site template holds no code: no plugin, no script, nothing that runs on the server.
   That is why it needs no signature and no approval, unlike a plugin package
   ([0011](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0011-trusted-and-untrusted-plugins.md)).
2. **Two kinds, one format.** A **theme** holds only the theme: the tokens it sets and its web fonts. A **site
   template** holds a theme and the rest of a design: the site's styles (variables, breakpoints, containers,
   classes), components with their styles, headers and footers, navigation and footer content, pages with their
   local styles and interactions, item templates, and media. A theme leaves the site's styles out because another
   site's classes would clash with the ones a site already has. (The names are point 18's.)
3. **Checked as a save.** Installing runs every piece through the checks a save in the admin runs: the tree check,
   the style sheet's, the theme's contrast and WOFF2 checks, the accessibility check on publish, the roles of
   [website:0003](./0003-what-each-editor-role-may-change.md) for the installer. SVG files pass the allow-list
   of `@shadestack/svg`. Raw HTML embeds are left out of a site template, so the embeds permission never comes up.
4. **Media by key, rewritten on install.** Inside a site template, trees, the theme's fonts and pages' SEO images refer to
   media by a key of the site template (`media:hero.jpg`), never by an instance's id. Installing uploads each file as
   ordinary media and replaces each key with the new id; a key with no file is refused.
5. **Licences are part of it.** The manifest names the site template's licence, and for every font and image its licence
   and source. A site template without them is refused. A font or photo that may not be passed on can't go into a
   site template by accident, which matters most for the public gallery (point 16).
6. **Other plugins' pieces are named, never needed.** A site template that uses another plugin's starters (a booking
   form, a product grid) lists that plugin under `uses`, with the range of its versions the site template was made for
   (`"commerce": "^0.3.0"`). Without the plugin, or with a version outside the range, those pieces are skipped and the
   install says which and why, as contributions are applied only when the receiver is there.
7. **Two file formats with the same files inside.** `.zip` for people: the gallery offers it and "Save as site template"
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
10. **Hashes say what changed, they don't refuse.** The manifest lists every file's SHA-256. An edited site template no
    longer matches, and that is allowed: installing says which files changed since the site template was made and goes
    on, because the checks of point 3 keep the instance safe, not the hashes. The gallery shows each file's hash
    beside its download, for whoever wants to check what they downloaded.
11. **Errors an editor can act on.** A refused piece names its file and the place inside it
    (`pages/home.json: content.children[2]`), and what the check wanted.
12. **Unpacked with care.** A site template is at most 50 MB. Entries with `..`, an absolute path or a link are refused,
    and so is a file the manifest doesn't list (except `site/`), and an archive that unpacks to many times its own
    size. A zip is read from its central directory, in memory, which the size cap allows. Because the reader is
    SHADE's own (point 8), it also refuses two entries with the same name (once case is ignored), an entry whose
    local header disagrees with the central directory (name, size or method), encrypted entries, any method but
    stored and deflate, and zip64 archives, which a 50 MB site template never needs.
13. **A theme works with the site.** Pages, components and the site's styles read the theme as variables, so a new
    theme changes the look of the whole site and none of its content. It arrives as a draft of the theme entry and
    is published like any theme change. A value the theme doesn't set keeps the default theme's value (Dimitri,
    27 November 2026: the default theme's values can stay).
14. **A site template replaces the site, never merges into it** (Dimitri, 27 November 2026). An admin installs one
    from a file, or picks one when the plugin is first set up. On a site with content it replaces the pages,
    components, headers and footers, navigation, the site's styles and the theme; nothing is merged. Three things
    keep that safe:
    1. **An undo file first.** Before anything is replaced, the install writes the current site as a site template
       (point 15) and offers it for download; installing that file brings the old site back.
    2. **A confirm that says what goes**: how many pages, components and headers and footers are replaced, and
       which posts, other entries and menus link to a page that the site template does not have. Those links are left as
       they are and listed again when the install is done, so an editor can fix them; the site's
       redirects are kept, and the confirm offers a redirect for each replaced page's path that the site template drops.
    3. **The live site stays until a publish.** The site template becomes the site's draft, and visitors see the old site
       until an admin publishes the whole of it at once. That needs publishing a whole site in one step, which the
       plugin can't do today (it publishes entries one by one): installing a site template on a site with content
       waits for it (to be built, point 19). A theme, and a site template on a site with no content, need it not.

    What it writes are ordinary rows: from then on the pages, components and styles are the site's own, as an added
    starter becomes an ordinary component. A short record of each install (site template, version, hash, who, when) says
    where a design came from.
15. **Save as site template.** A designer can write the current site, or a chosen part of it, as a site template: the
    published versions, media turned back into files and keys, every licence asked for before the file is written.
    It is also the readable way out for the plugin's styles and components that the content import leaves behind.
16. **A public gallery, built as static pages.** Our site templates are kept as folders in a repository and packed by a
    script. Each is rendered by the site renderer to plain HTML and hosted as static files beside the docs, on a
    subdomain of its own: no instance runs behind it, so there is nothing to sign into and nothing to attack. Each
    site template has its pages to click through, its licences and its download. It is curated (ours only at first, 0011
    turns down a marketplace for now) and stays behind access control until the public release. The admin only
    links to it ("Browse themes", "Browse site templates", in a new tab); the file is downloaded there and uploaded in the
    admin. The instance never fetches from the gallery, so it contacts no one and works the same when the gallery is
    down (Dimitri, 27 November 2026).
17. **The plugin ships at most one site template.** Media makes a package heavy; the others come from the gallery.
18. **The names** (Dimitri, 27 November 2026): **theme** for the look alone and **site template** for the whole
    design. "Template" alone keeps meaning an item template, and "starter" a starter component or a starter project;
    the admin, the docs and the gallery never shorten "site template" to "template".
19. **(to be built) Publishing the whole site at once**, the step point 14.3 needs: every draft of the pages,
    components, headers and footers, navigation, the site's styles and the theme published in one transaction and one
    build, or none of them. Until it is built, a site template installs only on a site with no content.

## Rejected alternatives
- **Site templates as plugins.** A plugin is code, needs signing or approval, and installs on a restart; a design is data
  the plugin already knows how to check.
- **Only `.tar`, as the export.** SHADE could reuse its code, but people can't open and zip up a tar on every system
  as easily, and Dimitri wants site templates people edit.
- **A zip library** (`fflate` and others): a dependency for a format small enough to write, against keeping core
  clean.
- **One JSON file with media as base64**, as a plugin package: a third bigger, read whole into memory, and not
  something a person edits.
- **A live demo instance per site template behind the gallery.** Costly to run and open to anyone; static pages show the
  same design. The demo instance (its own plan) can still offer "try it in the admin".
- **Refusing a site template whose hashes don't match.** It would refuse every edited site template, which is the point of
  zip; the checks keep the instance safe.
- **Merging a site template into a site with content** (taken names left alone, slugs renamed): a half-old,
  half-new site that is neither design, and a rule for every clash. Dimitri, 27 November 2026: a site template replaces.
- **An "Install from the gallery" button**, the API fetching the gallery's list and files: every instance that opens
  the list would tell our server its address and that it runs SHADE, and the admin would depend on an outside
  service. A link and an upload cost two clicks and nothing else.
- **Keeping installed site templates on the instance**, to update a site when a site template changes. Once installed, the
  design is the site's own and changes with it; an update would overwrite a designer's work.

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| A path out of the unpack folder (`../`, an absolute path, a link) | Refused before anything is written (point 12) | To be built |
| A zip bomb, or a file far past the cap | 50 MB cap, a limit on how far it may unpack (point 12) | To be built |
| A zip that reads differently to two readers (a name twice, a local header unlike the central directory, zip64 tricks) | Refused by SHADE's reader (point 12) | To be built |
| An encrypted entry or an unknown method hiding what a file holds | Refused; only stored and deflate (point 12) | To be built |
| A site template's pieces meant for another version of a plugin | Skipped with the reason when the version is outside `uses`' range (point 6) | To be built |
| Links to replaced pages broken without anyone noticing | Listed in the confirm and after the install; a redirect offered for each dropped path (point 14.2) | To be built |
| A script or a hostile style in a tree, the theme or the site's styles | The same checks as a save (point 3); embeds left out | To be built |
| A script in an SVG | The `@shadestack/svg` allow-list (point 3) | To be built |
| A site template replacing a live site by mistake | An undo file first, a confirm that says what goes, and the live site kept until a publish (point 14) | To be built |
| A font or photo passed on without the right to | A licence and source for every one, or the site template is refused (point 5) | To be built |
| A gallery download swapped on the way | Served over HTTPS from our host, its hash shown beside it (points 10 and 16); the checks of point 3 hold whatever the file | To be built |
| Someone without design rights installing one | Installing is an admin's; the roles of website:0003 hold for every piece (point 3) | To be built |

## Revisit when
- Others want to share site templates in the gallery: then who reviews them, and whether a signature says who made one.
- A site template needs code (an island with its own script, a plugin of its own): it is then a plugin, not a site template.
- 50 MB is too small for real site templates, or a zip read in memory is too heavy for the API.
- A second plugin keeps a website, and its pieces belong in a site template too.
- People ask to install from the gallery without the download: then a button, saying what it tells our server.
