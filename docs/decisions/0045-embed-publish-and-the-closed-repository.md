# Embed, publish, and the closed repository on top

The sixth and last phase of the roadmap in `docs/vision.md`. Decisions 0040 to 0044 made the
engines, the workbook, the session and the editor parts a host puts together. This phase lets a
page with no build step use them, makes the packages what npm would publish, writes down the
contracts a host relies on, and moves the closed repository onto them.

- **One package puts the editor on any page.** `@usual-office/embed` has three ways in, with
  the same options and the same handle (`contracts/embed.md`):
  - `UsualOffice.mount(element, options)` renders `WorkbookEditor` under an element of the
    page. The options give the file (bytes, a `Blob` or a URL) or a workbook by ID, where
    workbooks are kept (`memory`, `indexeddb`, or a host's `RemoteBackend` with a copy on the
    device), the author, the mode, the chrome and extensions, and `onChange`/`onSelection`.
  - `<usual-office-workbook>` does the same in its own Shadow DOM, from attributes, with `file`
    and `extensions` as properties and `ready`, `error`, `change` and `selection` as events.
  - `UsualOffice.frame(element, options)` runs it in an iframe of `frame.html`. The parent and
    the frame say hello, check the window and origin, and then talk only over a
    `MessagePort`; calls are numbered and answered.

  The handle (`EmbedEditor`) is asynchronous throughout (`ready`, `export`, `run`, `commands`,
  `selection`, `focus`, `on`, `destroy`), so code written for `mount` drives a frame unchanged.
  `memory` is a database of the page's own: kept alive by a heartbeat in `localStorage`, deleted
  when the page goes, and swept by a later page when it could not be. `importFile` and an
  `authorId` option were added to the editor and the session for it.

- **The embed serves itself, under a strict policy.** `dist/embed.js` is 4 KB. Every other file
  (one stylesheet, chunks, wasm, workers, fonts, `frame.html`) is found beside it, or at
  `assetsUrl`: the build writes a runtime base into every URL it makes. Nothing is inline, so a
  page needs only `script-src 'self' 'wasm-unsafe-eval'` and `style-src 'self'` for it. The
  element links the stylesheet into its shadow root and adds the fonts to `document.fonts`,
  since `@font-face` does not apply inside a shadow root, and the build copies `:root` rules to
  `:host` so the `--uo-*` variables reach the editor there. `examples/embed-script` is a site
  with a page for each way in, served under that policy by `scripts/serve-embed.ts`;
  `packages/embed/e2e/embed.spec.ts` edits a `.docx` on it with one script tag, and drives a
  frame from another origin, failing on any policy violation.

- **The editor works inside a shadow root.** A shadow root answers what a page's document
  does differently: the selection, the focused element, the element under a point, an event's
  target, scrolls and hovers inside it, ID lookups. `editor/src/shadow.ts` asks the root the
  editor is in (`selectionIn`, `caretAt`, `deepActiveElement`, `isEventIn`, `elementAt`,
  `byId`, `listenInShadow`…), and outside a shadow root each gives the document's answer.
  Portals and print roots go to the editor's root (`usePortalRoot()`), where its styles apply;
  the element prints only them. `packages/embed/e2e/element.spec.ts` edits a document, a sheet,
  a presentation and a canvas through the element, with menus, dialogs, shortcuts, Find and
  printing, and checks that a page's loud styles do not reach the editor.

- **The packages are packed as npm would publish them.** The four share version `0.1.0`. In the
  workspace their `exports` name the TypeScript sources; `publishConfig.exports` names `dist/`,
  which `scripts/build-packages.ts` builds for core, session and editor (JavaScript and
  declarations, the files modules import beside them, workers' URLs pointed at `.js`).
  `scripts/pack.ts` packs the four tarballs into `packed/`, and `scripts/check-packed.sh`, in
  `pnpm check:full`, installs them into a new project offline, converts Office files with the
  core in Node, and type-checks (with `skipLibCheck` off) and builds `examples/react-app` with
  Vite. Packing found what a workspace hides: file names differing only in case, which collide
  as `.js` (the lowercase modules were renamed after what they hold); binding types the
  editor's declarations name but the core did not export; and two JSON fields declared with
  type names the wasm declarations never defined.

- **The editor is published for Vite.** Its modules import stylesheets, word lists (`?raw`),
  pictures (`?no-inline`) and workers by URL, and a canvas tab needs `canvasRuntime()` from
  `@usual-office/editor/vite`; a host's Vite build handles them. The embed is the way in
  without a bundler. Making the editor bundler-neutral would mean replacing those imports, for
  no host that has asked.

- **The contracts are written down.** Beside the operations, files and checkpoint:
  `backend.md` (a log's calls, a commit's four answers, assets by SHA-256, moving own changes,
  a device's copy), `presence.schema.json` (what a copy publishes, with the `Selected` union),
  `extensions.md` (the extension API, the built-ins a host may replace, chrome, modes and the
  `--uo-*` variables) and `embed.md`. They name the code they describe and change with it.
  `docs/api.md` maps every package's entry points and marks which exports are the public API.

- **Examples for each way in.** `embed-script` (one script tag), `react-app` (a Vite app with
  its own bar), `custom-backend` (a server keeping workbooks, and a `RemoteBackend` over HTTP
  that passes `testBackend`), with `node-convert`, `custom-engine` and `custom-extension` from
  earlier phases.

- **The closed repository is a consumer.** On its branch `phase-6/core-on-top` it points its
  submodule at this core once, and builds its own app shell with `@usual-office/editor`:
  `configure` with `withLocalCache(roomBackend(), indexedDbBackend(…))` and its `move`, and
  `WorkbookEditor` in its own routes. Its HTML patching of the core's build, its inline
  IndexedDB prefetch and its guessed engine types are gone; its room folds with a bundle of the
  engines built by the core's `bundle!` macro and `@usual-office/core/server`. It imports only
  the packages' entry points, and its end-to-end suite passes. What it asked of the core is
  done here: the grids' `sheets()` is typed as the engine gives it (`hasValidations`…), a
  `move` that throws is told (`moveFailed` on the session and the open workbook) instead of
  passing silently, and the canvas runtime's module declaration is referenced where it is
  used, so a project compiling the editor's sources finds it.

Not done here, and why:

- **Nothing is published.** The packages stay `private`. Publishing makes the AGPL licence the
  terms of every embed, which the vision leaves to the maintainer to decide first; after that
  it is `npm publish` of each tarball.
- **The closed repository passes no `PresenceChannel`.** Its room sends only accepted changes;
  presence over it is its own work.
- **A canvas's frames do not run under a strict policy.** A frame's script is inline in its
  `srcdoc`, which `script-src 'self'` blocks, with or without a shadow root; so are the print
  `@page` sizes and a few inline styles. A page that shows canvases allows them, until the
  frames load their runtime from the embed's files.
- **Only Chromium is tested.** Firefox passes by hand but for the test harness; WebKit reads
  the selection, but Playwright's clicks on a custom element fail there.
- **A `move` cannot say it needs nothing loaded.** The session waits for `ready` whenever own
  changes meet others', so the closed repository's transform is downloaded even for a move
  that skips it (a cell value with no validations). A way for `move` to ask for `ready` only
  when it needs it would remove that.
- **An editor app hears `moveFailed` through the open workbook's listeners**, not through
  `configure`; a `moveFailed` option there would suit such apps better.
- **No `server.wasm` export.** The closed repository builds its own engine bundle, the
  documented way; its worker still bundles the built-in server's JavaScript.
