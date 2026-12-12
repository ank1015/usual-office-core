# Old code removed

After decision 0048 some code was left over from before the refactor, and some sat in the wrong
package. This decision removes it or moves it.

- **The open-workbook stack was already gone.** Decision 0046 deleted `OpenWorkbook`, `acquire`
  and the global asset stores. What still has those names is live: `openWorkbook` makes a
  `Session`, `indexeddb/local.ts` is the IndexedDB backend's log, and the editor uses `shown.ts`
  and the history entries.
- **The boundary profiler is deleted.** Nothing turned it on any more: the perf spec and the
  build script its notes name were already gone. Deleted with it:
  - `core/src/boundaryPerf.ts`, and the `UOC_BOUNDARY_PERF` branches in the documents, sheets
    and canvas engines;
  - the `UOC_BOUNDARY_PERF` define in the app's and the embed's Vite configs;
  - the Rust `boundary-perf` feature and its `timed!` macro.

  The slides timings (`slides/perf.ts`) stay. They are User Timing measures that SLIDES-RENDER-005
  specifies and `app-performance.spec.ts` reads.

- **Leftovers from earlier phases:**
  - `SnapshotContent.packed` is deleted. It was an alias for `checkpoint`. Colab's hosted app
    read it from the room's snapshots, and now names it `checkpoint` itself.
  - `WorkerSnapshot` moved from `@usual-office/core/docs` to the editor's `writeWordFile.ts`.
    Only the editor's export worker takes it.
  - The two tests named after an old phase are named after what they test:
    `core/test/boundary-caches.test.ts` and `editor/src/boundaryCaches.test.ts`.
  - `Document.openEditorView` is deleted. It ignored its argument and returned `editorView()`.
- **The browser tests' pages are the app's.** The editor's host pages (embed, keymap, presence,
  two editors, viewers, and the shared `session.tsx`) and the embed's frames page moved to
  `apps/web/harness/src`. They import only the packages' public entries. The viewers page now
  reads the session's tabs, not the editor's internal `tabFiles`. `boundaries.json` no longer
  exempts an editor `harness` folder.
  - The canvas's own test page (`editor/src/canvas/io/harness`) stays in the editor, because it
    drives the canvas's internals.
- **What stays, on purpose:**
  - `core/src/editorView.ts` stays in the core. `apply()` patches the live view from the
    changes the engine returns in the same call. In the editor, that would take a second call
    across the boundary per edit, or exposing `applyChanges`. The view is the document and its
    comments, which any reader may keep; it is not editor UI.
  - `toJson()` beside `toJsonWithAssets()` is one pair on every engine, and on the workbook's
    engine interface. A copy that has nowhere else to find its assets carries their bytes.
- **A bug found on the way.** A canvas tab left while its canvas was still opening, then shown
  again, said "This tab is open in another canvas here." The first book finished opening after
  the second had asked for the canvas. Each mount of a tab now waits until the last mount's book
  has closed, or failed to open, before it opens its own (`CanvasTab`).
