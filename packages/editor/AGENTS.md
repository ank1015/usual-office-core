# packages/editor

`@usual-office/editor` is the editors in React (docs/vision.md, layer 4; decisions 0043 and
0044). It depends on `@usual-office/core` and `@usual-office/session`, never on `apps/`
(boundaries.json).

- A host opens a `Session` (`openWorkbook` from `@usual-office/session`, `lazy: true`) and
  renders `<WorkbookEditor session>` (`src/WorkbookEditor.tsx`) or a per-kind editor
  (`src/docs.tsx`, `sheets.tsx`, `canvas.tsx`, `slides.tsx`). The editor edits that session
  and never closes it (decision 0046): open a tab's engine with `session.open`, edit with
  `session.edit` or `session.record`, read the backend only through `session.backend`, and hide
  a feature whose optional capability the backend lacks. Never import
  `@usual-office/session/indexeddb` (boundaries.json). Everything the editor needs of the
  page comes through its props and reaches its parts as the host (`src/host.tsx`):
  `useEditorHost()`, `useRoute()`, `useNavigate()`; `hostOf(element)` outside React.
- The read-only viewers (`DocumentView`, `SheetView`, `CanvasView`, `SlidesView`: `src/view/`)
  draw a stored tab with the renderer Print and PDF use, under `.uo-view`, with no editor.
- Several editors may be on one page, and they share nothing:
  - Keep what one editor shows or does in that editor: `useInstance`/`instanceOf`, a context
    under the editor, or its session objects. A module-level value is only for what every
    editor may share (content-keyed caches, loaded modules, `document.fonts`); say so beside it.
  - Keyboard and page listeners act only on events inside `host.root`, and DOM lookups start
    from it.
  - The editor may be in a shadow root (`<usual-office-workbook>`, `packages/embed`), where
    the page's answers stop at the shadow host. Read the page through `src/shadow.ts`:
    `selectionIn(node)` for the selection, `deepActiveElement()` for the focus, `eventTarget(e)`
    / `eventElement(e)` / `isEventIn(node, e)` for a page listener's event, `elementAt`,
    `caretAt` and `byId` for lookups, `listenInShadow` beside a page listener for `scroll`,
    `pointerover` and `focusin`, and draw floating parts in `usePortalRoot()`, not
    `document.body`.
  - Never read or write the page's URL or history. Go elsewhere with `navigate(route,
{ replace })`, read the place from `host.route`, and make links with `linkTo(host, address)`.
    A present window's player takes the `PlayerHistory` its host gives.
  - Never touch `localStorage` or `sessionStorage`. What is kept for the person (settings,
    recent lists, zoom, what Copy holds) goes through the host's preferences:
    `definePreference(key, parse)` or `recentList` (`src/preferences.ts`), read with
    `preferencesOf(editor)` outside React and `usePreference`/`usePreferences()` in it. Only
    `src/services/localPreferences.ts` touches storage, as a store a host may give
    (decision 0047). `boundaries.json` checks both.
  - The person's name is the session's author (`currentAuthor(editor)`, `useAuthorName()`,
    `setAuthor`): the editor never keeps it.
  - Open web links and print through `openLink(host, href)` and `print(host)`.
- `src/route.ts` is the link format stored in documents (`hrefOf`, `parseRoute`), not the
  page's address. The web app keeps its address in the hash (`apps/web/src/route.ts`).
- Styles: classes are the editor's own, under `.uo-editor` (and `.uo-workspace` for the file
  list). Custom properties are `--uo-*`, defaults on `:root` (`src/ui/tokens.css`) for a host to
  override; a canvas's own tokens keep their names. No selector may style the host's page
  (`body`, bare elements): scope it under the editor's root.
- Assets (fonts, sprites, icons) live in `assets/` and are imported (`src/ui/assets.ts`,
  `src/fonts.css`), so the host's bundler serves them. Sprites are imported `?no-inline`.
- A script a frame runs (the canvas frame runtime, the player's, an export's) is a file the
  `canvasRuntime()` plugin emits (`src/canvas/runtime/vitePlugin.ts`), put in the frame as
  `<script data-uo-runtime src>`, never inline: a `srcdoc` frame takes the page's Content
  Security Policy (`contracts/embed.md`).
- `chrome` hides parts through data attributes on the root (`src/styles.css`); `services`
  (`fonts`, `openLink`, `print`, `linkTo`, `preferences`) are optional. Fonts come only from the host's
  `FontProvider` (`googleFonts()`, `fontFiles()` or its own); code outside `src/fonts` asks
  `fonts/provided.ts`, never a provider by name.
- Extensions (`src/extensions/`): a host's `defineExtension`s add commands, ribbon groups (on a
  canvas's menubar: `ExtensionMenus.ts`), context menu items (`extensionEntries` in each kind's
  menu), keys, panels and events, through
  `extensionsOf(editor)`. A built-in feature a host may replace (`builtIns.ts`: comments, find,
  version history, links, Show Changes) shows each entry point only while it is installed:
  `<BuiltIn name>` around a control, `useBuiltIn(name)` in a component, `isBuiltIn()` in a
  command or a menu, and the command itself refuses so its shortcut does nothing. A new entry
  point to one of those features is gated the same way.
- Keyboard shortcuts are commands (`src/keymap/`, contract: `contracts/extensions.md`). Each kind
  lists its own while shown (`keymapOf(editor).provide(kind, …)`: the document's table
  `editor/shortcuts.ts`, the sheet's `Shortcut`s in `sheet/shortcuts.ts`, `slides/shortcuts.ts`,
  the canvas's actions) and still matches its keys itself, but asks `keymapBlocks(event, id)`
  (`matchShortcut`, `runShortcut` and `actions.match` do) before it runs one: a host's
  `keymap` may have given the command other keys or the keys to another. A new shortcut gets a
  command ID (a ribbon control's when it does the same: `home.bold`) and goes through that check.
  Draw keys from the keymap (`useKeymap()`, `shortcutOf`, `keysOf`), never from a table alone.
  Keys given to a command run on the editor's root before its parts (`Keymap.keyDown`).
- Selection and presence: each kind publishes its live selection into its editor's store
  (`src/selection.ts`, from `doc/`, `sheet/`, `canvas/` and `slides/presence.tsx`); given a
  `presence` channel, the editor sends it with the author and tab (`src/presence/connect.ts`)
  and each kind draws the peers on its shown tab (`usePeersOn`), changing nothing of the tab.
- Browser tests: `apps/web/e2e/two-editors*.spec.ts` mount two editors on one page
  (`apps/web/harness/two-editors.html`, `apps/web/harness/src/twoEditors.tsx`). The browser tests'
  pages are the app's (`apps/web/harness`) and use only the packages' public entries; only the
  canvas's own test page (`src/canvas/io/harness`), which drives its internals, stays here. Run them against a
  production build of the app.
- Published built (`scripts/build-packages.ts`, decision 0045): every module is compiled to
  `dist/` as JavaScript with declarations, and what modules import besides TypeScript
  (stylesheets, `?raw` word lists, `?no-inline` pictures, JSON, workers by `new URL`) is
  copied beside it for the host's Vite to handle. So file names in one folder must differ by
  more than case (`player.ts` beside `Player.tsx` collides as `.js`), and an exported function
  whose type names a core type needs that type exported by the core.
  `scripts/check-packed.sh` (in `pnpm check:full`) builds a project from the packed packages.
