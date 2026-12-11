# The API the vision named

By decision 0047 the packages were in place, but some of what [the vision](../vision.md) promised
callers was missing or spelled differently. This decision closes those gaps, package by package,
and says which ones were dropped.

## Core

- **One entry per engine.** The root (`@usual-office/core`) gives what every engine shares:
  `load`, `ENGINES`, `AssetStore`, `CoreError`, checkpoints and the `EngineHandle` types. The
  document engine moved to `@usual-office/core/docs`, and the link types plus `resolveLink`
  (a link's value, or `missingFile`, `wrongKind` or `missingAddress`) to
  `@usual-office/core/links`. The `./node` entry is gone, because the root already loads in
  Node.
- **`EngineHandle.view()`.** Every engine gives a plain snapshot of what it holds: a `Doc` for
  documents, `{ sheets, names }` for sheets, `{ pages, frames }` for canvases and
  `{ summary, outline }` for decks.
- **Whole workbooks in and out of Office files.** `/io` gives `fromXlsx` (a `Workbook` with one
  tab per sheet) and `toXlsx(wb)` (`{ bytes, leftOut }`). It also gives `fromDocx`/`toDocx` and
  `fromPptx`/`toPptx`. A headless agent opens an `.xlsx`, applies a change and writes it back
  (`examples/node-convert`).
- **What the session did to workbooks is the core's.** `bookOpsBetween`, `bookOpsForGrids`,
  `gridSheets`, `loggedOps` and `addedAssets` moved from the session to `/book`.

## Session

- **A lean root.** `@usual-office/session` gives the session, the backends' types,
  `memoryKeep` and `MoveOwn`. The local cache is `@usual-office/session/cache`
  (`withLocalCache`). `shown.ts` and the history entries moved to the editor, the only package
  that used them.
- `offline` was already a status.

## Editor

- **`useEditor()`** gives a component the handle of the editor it is shown in, which is the
  same object as `ref`. An extension's panel uses it.
- **`theme`** takes values for the `--uo-*` tokens (`{ accent: '#5b2a86' }`). Each kind sets its
  own accent, reading `--uo-theme-accent` (and `-hover`, `-pressed` and so on) first, so a
  theme's accent wins over every kind's. A host styling the editor with CSS sets those.
- **`SlideShow`** (`/slides`) plays a slides tab full screen from `from`. It calls `onEnd` when
  the show ends and leaves the editor in Normal view. What to show next is the host's choice.
- **`NewFileMenu` and `ImportButton`** (`/workspace`) are the home page's two buttons on their
  own. `createBlank(backend, kind)` makes a blank document, spreadsheet, presentation or
  canvas.
- **Font providers are an interface.** A `FontProvider` has a `name`, `downloads`, a
  `catalogue()`, a family's `faces()`, and optionally the faces it already `held`.
  - `googleFonts()` is one provider.
  - `fontFiles(families, { name })` serves a host's own files from its own origin.
  - The font list, the canvas typography list and File › Options name the provider.
  - "Download … when used" is offered only for a provider that downloads from elsewhere.
- **Keyboard shortcuts are commands.**
  - `keymap` (`{ keys, command, kinds? }`) gives a command other keys, takes its keys away
    (`keys: []`) or frees keys for the browser (`command: null`). An extension declares `keys`
    for its own commands.
  - Chords name physical keys, and `Mod` is ⌘ on a Mac and Ctrl elsewhere.
  - `commands.list()` gives each command's keys, and lists shortcuts that no ribbon control has.
  - Each kind keeps its Office defaults and checks `keymapBlocks` before it runs one. Moved keys
    run by sending a press of the command's default chord where the keyboard is.
- **Extensions on canvas tabs.** A canvas has a menubar, not a ribbon. An extension's ribbon
  group that allows `canvas` goes at the end of the menu with its tab's name, under the group's
  name. A tab name the menubar lacks becomes its own menu before Help. A group without `kinds`
  shows on every kind.
- **Command IDs stay `home.bold`.** A command's ID is its ribbon control's ID. A shortcut
  without a control is named by its Office ribbon tab, or its group in Keyboard Shortcuts, plus
  its label. The vision's `format.bold` would need a hand-kept table of about 1000 controls, and
  `home.*` is already the same across documents, sheets and slides. Canvases keep their action
  IDs (`arrange.alignLeft`).

## Embed

- **Canvas frames run under a strict Content Security Policy.** A frame's `srcdoc` takes the
  page's policy, so where `script-src` was `'self'` the frame's inline runtime was refused.
  - `canvasRuntime()` now emits the frame runtime, the player's and an export's as files of the
    build. Each frame loads its runtime with `<script data-uo-runtime src>`, which still runs
    first.
  - A design's styles are inline, so a canvas needs `style-src 'unsafe-inline'`. Its scripts
    stay `'self'`.
  - The embed's canvas test runs under that policy and fails on any violation.
- **`frame` with a remote backend.** A backend does not cross into an iframe, so the page keeps
  its `RemoteBackend` and serves it over a second `MessagePort` (`serveBackend`).
  - The frame's editor calls it across the port (`backendOverPort`), with bytes, checkpoints and
    errors cloned. Like `mount`, it keeps a copy of each workbook in its own origin.
  - The backend conformance suite passes through the port.
  - Two frames edit one workbook in a page's `memoryBackend()` and follow each other.
- **`comment` mode in documents.** It used to mean view only. A document now has a Commenting
  mode beside Viewing: the text is read-only, and the editor applies only comment operations, so
  people add, reply to, resolve and delete comments. A host that replaces the built-in comments
  gets Viewing.
- **Firefox and WebKit.** `check:full` runs the embed's own suite and the app's embed tests in
  Firefox and WebKit as well as Chromium. `scripts/setup.sh` installs all three browsers. One
  fix came of it: an icon no longer takes a press from its control, because in a shadow root
  WebKit gave the press to the page.

## Dropped or left

- **`upload` is dropped.** The backend's asset store is already where pictures go. A host that
  keeps them elsewhere gives a backend whose `assets` does so.
- **No dark theme.** About 890 colours in the editor's CSS are written out rather than tokens.
  `theme` reaches only the `--uo-*` tokens, and not the print views or the prototype player,
  which are drawn outside the editor's element.
- **The built-ins are not rebuilt on `defineExtension`.** Find, comments, links, version
  history and Show Changes are named extensions that a host can remove or replace (decision
  0044). Their code still reads `useBuiltIn` and `isBuiltIn` in 93 places in the kinds, rather
  than going through the extension API. Moving them is a refactor of each kind, with no change
  a host would see.
- **Shortcut limits.**
  - On a Mac, a sheet still bolds on Ctrl+B after a host frees Mod+B, because sheets match Ctrl
    as well as ⌘.
  - Cut, Copy and Paste can't be moved: the clipboard needs a real key press.
  - The bare keys in slides (arrows, Delete, Tab, Escape) are not commands.
  - The shortcut text in sheets' context menus is written out.
  - On a canvas, keys pressed while focus is on the page's body don't reach the editor.
