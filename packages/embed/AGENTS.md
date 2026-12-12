# packages/embed

`@usual-office/embed` puts the editor on any page without a build step (docs/vision.md, layer 5;
decision 0045). Its options, handle, element and frame messages are a contract:
`contracts/embed.md`. Change them together.

- `src/mount.tsx` is the one way the editor is put on a page: `mount(element, options)`. The
  element (`src/element.ts`) mounts into its shadow root; the frame (`src/frame.ts`) makes an
  iframe of `frame.html`, whose page (`src/frameMain.ts`) mounts and answers calls over a
  `MessagePort`. Keep the handle (`EmbedEditor`) asynchronous, so the three stay one API.
- `src/embed.ts` is the script a page loads (`dist/embed.js`). It finds the other files beside
  itself or at `assetsUrl` (`src/assets.ts`), through the runtime base `vite.config.ts` writes
  into every URL the build makes (`renderBuiltUrl`). Keep `import.meta.url` read from a
  variable: Vite takes a literal `new URL('./', import.meta.url)` for a file to bundle.
- Strict Content Security Policy is a requirement: no inline script, no inline `<style>`, no
  `eval`, workers and wasm from the files' origin. `e2e/embed.spec.ts` serves the example site
  (`examples/embed-script`, `scripts/serve-embed.ts`) under such a policy and fails on any
  violation. A canvas's frames are `srcdoc` and take the page's policy: their scripts are files
  the build emits (`canvasRuntime()`, `packages/editor/src/canvas/runtime/vitePlugin.ts`),
  never inline, and a design's styles need `style-src 'unsafe-inline'` (`?policy=canvas` in
  `serve-embed.ts`; `e2e/element.spec.ts`'s canvas test).
- In a shadow root, `@font-face` rules do not apply: `addFonts` adds the editor's fonts to
  `document.fonts`. The build copies `:root` rules to `:host`, so the `--uo-*` variables reach
  the editor inside the element. The editor's own Shadow DOM work (focus, selection, events,
  portals) is the editor's; `e2e/element.spec.ts` tests it through the element.
- `src/storage.ts` picks the page's backend once, with its first editor: `memory` is
  `memoryBackend()`, held by the page alone; `indexeddb` and `{ remote }` keep a copy on the
  device, with `pageKeep()`. `src/mount.tsx` opens a session for each editor and closes it
  when the editor goes. It gives every editor of the page one preferences store, so Copy in one
  pastes in another: in memory with `memory` storage, else `localPreferences()`. The author is
  the host's `author`, else one kept on the device named `You`.
- `frame` with `storage: { remote }` keeps the page's backend in the page and serves it to the
  frame over a second port (`src/remotePort.ts`: `serveBackend` in the page, `backendOverPort`
  in the frame). Its messages are in `contracts/embed.md`; `test/remotePort.test.ts` runs the
  backend conformance suite through the port, and `apps/web/e2e/embed-frames.spec.ts` has two
  frames edit one workbook in a page's `memoryBackend()` (`apps/web/harness/src/frames.ts`).
- The embed's browser tests run in Chromium, Firefox and WebKit (`playwright.config.ts`'s
  `embed`, `embed-<browser>` and `app-embed-<browser>` projects: `e2e/` here and
  `apps/web/e2e/embed*.spec.ts`). A test that reads the clipboard does so where the browser
  lets a test (`clipboard()` in `e2e/element.spec.ts`).
- Never touch IndexedDB directly here (boundaries.json); use `@usual-office/session`.
