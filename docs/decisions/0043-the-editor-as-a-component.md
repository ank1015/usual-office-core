# The editor as a component

The fourth phase of the roadmap in `docs/vision.md`. Decision 0042 moved opening and saving a
workbook into `@usual-office/session`. This phase moves the editors out of the app into
`@usual-office/editor`, a package that knows nothing about the page around it, so a host can
show one workbook, or several, in a page of its own.

- **One package holds the editors.** `packages/editor` holds what was `apps/web/src`'s `doc/`,
  `sheet/`, `canvas/`, `slides/`, `editor/`, `ui/`, `fonts/`, `proofing/`, `dataLinks/`, `file/`
  and `workspace/`, and its assets (`assets/`: fonts, ribbon sprites, the icon), imported so a
  host's bundler serves them. It depends on core and session; `boundaries.json` forbids it
  importing from `apps/`. Subpaths: `.` (`WorkbookEditor`, the host types, `googleFonts`,
  `hrefOf`/`parseRoute`), `/docs`, `/sheets`, `/canvas`, `/slides` (`DocumentEditor`,
  `SheetEditor`, `CanvasEditor`, `SlidesEditor`: a `WorkbookEditor` at one tab, without the
  tab bar), `/workspace` (`Workspace`, `FileList`), `/vite` (the canvas runtime plugin),
  `/style.css` and `/fonts.css`.
- **The host is a prop, not a global.** `WorkbookEditor` takes `book`, `tab`, `mode`, `chrome`,
  `services`, `className`, a `ref`, and the events `onTabChange(address, { replace })`,
  `onOpenWorkbook` and `onClose`. Its parts reach it as the host (`host.tsx`: `useEditorHost`,
  `useRoute`, `useNavigate`, and `hostOf(element)` outside React). The editors no longer read or
  write the page's URL or history: they go elsewhere with `navigate`, a step no one goes back to
  with `{ replace: true }`, and make links with `linkTo`. `route.ts` is the link format stored
  in documents; the web app keeps its address in the hash (`apps/web/src/route.ts`).
- **Two editors share nothing.** Every editor keeps its own state: what were module singletons
  (the document view, find, focus, the ribbon's commands and tab, dialog and pane hosts, toasts,
  the PDF job, the sheet's stores, the canvas's outlines and sidebar tabs, the slides' painter)
  are values of the editor's instance (`instanceOf`, `useEditorInstance`), its session objects,
  or classes made per editor. A call outside React passes its editor; without one it falls back
  to `currentEditor()`, the one the person last used. What stays per page says why beside it:
  content-keyed caches, loaded modules and wasm, font metrics, the person's preferences, the
  clipboards, and `document.fonts`. Keyboard and pointer listeners act only on events inside
  their editor's root (`isEventFor`), and DOM lookups start from it.
- **Services the host supplies.** `services` holds `fonts`, `openLink`, `print` and `linkTo`;
  each is optional, with the browser's behaviour as the default, and kept stable behind the
  host's latest value. A font provider is made by `googleFonts()`, the one there is: Google
  Fonts download nothing unless a shown editor's host offers them, and File > Options and the
  font lists offer them only there. A family already in the font cache still loads from it.
- **`mode` and `chrome`.** `mode` (`edit`, `suggest`, `comment`, `view`) bounds the modes a
  person may choose in each kind of tab: a document allows Reviewing and Viewing when
  suggesting and Viewing otherwise; a sheet and a presentation allow Viewing unless editing; a
  canvas allows comments when suggesting or commenting. `chrome` hides the header, the ribbon
  (or its body), the tab bar, the File menu and the status bar, by data attributes on the root.
- **Styles are the editor's.** Every custom property is `--uo-*`, with defaults on `:root` a
  host overrides; a canvas's own tokens keep their names. Resets, type and shared classes apply
  under `.uo-editor` and `.uo-workspace`; a kind's accent follows the editor's root
  (`data-editor`), not `<body>`.
- **The handle.** `focus()`, `address()`, `selection()` (the tab and the text selected in the
  editor) and `export('uoffice' | 'docx' | 'xlsx')`, which writes the workbook as last saved.
- **The app is routing.** `apps/web/src` is the hash address, the workspace, a
  `WorkbookEditor` offering Google Fonts, and the start over IndexedDB: under 150 lines.

Not done here, and why:

- **The editors do not run on `Session` yet.** `WorkbookEditor` takes a `book` and opens it
  through `OpenWorkbook` and the configured backend (`configure`), keeping the editors' own undo
  stacks and grouping. Moving them onto `openWorkbook`'s `Session`, and a `session` prop, needs
  each engine's editing to go through `Session.edit`; that is its own change.
- **No `upload` service.** An image kept by URL instead of by asset is a change to each engine's
  picture model, not to the editor; it comes with the engines that need it.
- **No other font providers.** `FontProvider` is a handle made by `googleFonts()`; the loader's
  origin checks and cache are Google's. A host's own catalogue comes with extensions.
- **Commenting without viewing in documents.** A document has no mode for comments alone, so
  `comment` views it.
- **Commands, `on('selection')`, viewers and extensions** are phase 5.

The tests: `apps/web/e2e/two-editors.spec.ts` and `two-editors-tabs.spec.ts` mount two
workbooks' editors on one page (`apps/web/harness/two-editors.html`) and check that documents,
sheets, canvases and presentations keep their own text, cells, selection, shortcuts, undo, tabs,
dialogs and panes, and that the page's address does not move. `apps/web/e2e/embed.spec.ts`
(`harness/embed.html`) checks `chrome`, offered Google Fonts and `mode`.

The closed repository must import the editors from `@usual-office/editor` (the app's
`apps/web/src/` paths are gone), pass `googleFonts()` where it wants Google Fonts, and handle
`onTabChange`'s `replace`.
