# Sheets: engine ↔ app boundary

On the large workbook (`SHEETPERF`'s: 5 sheets, 100,000 × 20 cells on the first, a 10,000-cell
chain, 500 formulas, 77 MB as a file), committing one typed value crossed **276 MB** out of the
engine and spent **2.7 s** in engine calls; it now crosses **19 KB** in **12 ms**. Its save wrote the
77 MB snapshot once per edit; edits now stay on their own (≈ 840 bytes each, staged at once) and the
snapshot is written once per pause, for all the edits made by then. The release wasm is
**298 KB smaller**.

## How it was measured

- `spec/acceptance/sheets-boundary-perf.spec.ts` (skipped unless `PERF=1`), on a build made by
  `packages/core/test/build-sheets-boundary-perf.sh`: release wasm with the `boundary-perf` feature
  (serde timed inside wasm) and the core's opt-in profiler (`packages/core/src/boundaryPerf.ts`,
  folded away in ordinary builds), which counts every call into the wasm workbook and the free
  functions, the bytes of its arguments and results, and its time. Writes to IndexedDB and
  localStorage are counted by the size of their values. The fixture is built in code
  (`spec/acceptance/sheet-perf-fixture.ts`, the engine's `sheets_perf` workload) and stored
  directly as a grid record.
- **Before** = `main` at 98698ac (with perf-engine) plus only the profiler (20f71dd) and the
  IndexedDB record-size fix (4751e7d, without which the large workbook could not be saved at all:
  see below). **After** = this branch at 4a26df9.
- Runs alternated before, after, after, before on the shared, loaded machine (Chromium, port 4465);
  each value is the median over all samples of both runs of a build (2 opens, 10 commits per cell,
  20 keystrokes, 6 bursts, 20 scroll steps, 10 page downs).
- Node: `packages/core/test/sheets-boundary-bench.ts` (release wasm).

## Before → after (large workbook, Chromium)

| Action | Calls | Bytes in | Bytes out | Engine ms | Serde ms | Written |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Keystroke in a value cell (after the first) | 114 → 54 | 592 → 424 | 1,184 → 1,027 | 0.15 → 0.2 | 0 → 0.1 | 0 |
| First keystroke (starts the edit) | 229 → 109 | 1,242 → 906 | 2,372 → 2,058 | 0.45 → 0.35 | 0.2 → 0.05 | 0 |
| Commit a value (B40), to the next paint | 284 → 163 | 1,819 → 1,476 | 276,263,000 → 19,134 | 2,714.6 → 11.8 | 1,449.3 → 0.55 | 838 → 838 (staged edit) |
| Commit the chain head (A2: 10,000 values change) | 270 → 163 | 1,751 → 1,470 | 276,263,000 → 974,532 | 2,729.0 → 28.2 | 1,439.7 → 6.85 | 831 → 831 |
| Its save, to "Saved to this device" | 122 → 63 | 645 → 477 | 1,505 → 77,101,000 ¹ | 0.4 → 287.9 ¹ | 0.15 → 0.2 | 77,100,300 → 77,100,300 |
| Burst of 5 commits typed at once, through their saves | 4,436 → 1,988 | 231,325,000 → 17,039 | 1,657,610,000 → 77,219,500 | 17,944 → 347 | 8,871 → 3.2 | 308,418,000 → 77,108,200 |
| Scroll step (wheel, 3 rows) | 78 → 55 | 578 → 513 | 1,083 → 1,029 | 0.3 → 0.1 | 0.1 → 0 | 0 |
| Page down | 162 → 117 | 1,098 → 974 | 2,481 → 2,379 | 0.25 → 0.3 | 0.1 → 0.1 | 0 |
| Open (warm app, workspace → B1 painted) | 327 → 217 | 77.1 MB → 77.1 MB | 199.2 MB → 202.2 MB | 2,968 → 2,227 | 1,431 → 1.3 | — |
| Open: route change to first grid paint, ms | | | | **4,525 → 4,070** | | |

¹ Before, the snapshot (`toJson`, 77 MB, ~280 ms) was made in the frame after the commit and so
counted under the commit; now it is made after the pause and counts under the save.

Per op, what is stored and what a collaborator would need: the staged edit (operations and history
entries) is 838 bytes for a one-cell commit, before and after; the operation itself is one
`setCell` of about 70 bytes of JSON. Nothing in an edit's path sends the sheet or a view of it any
more: the commit's 19 KB is the changed area's cells plus the formulas' cells whose results changed
(none for B40; the 10,000 chain cells for A2), and the rest is small reads the grid makes.

Wasm (release, `scripts/build-wasm.sh`, name section removed): **8,679,325 → 8,381,278 bytes**
(−298,047, −3.4%); gzip −9: 2,258,402 → 2,244,828.

Node (release wasm, `sheets-boundary-bench.ts`, medians; before this branch only `cells` existed):

| Read | ms |
| --- | ---: |
| Open sheet, whole, as values made one by one (`cells`) | 2,301.7 |
| Open sheet, whole, as JSON (`openCells`) | 2,483.0 ² |
| Commit a value, then the open sheet (`openCells`) | 10.3 |
| Commit a value, then the open sheet (`cells`, as before) | 2,340.7 |
| Commit the chain head, then the open sheet (`openCells`) | 29.8 |
| Commit the chain head, then the open sheet (`cells`, as before) | 2,268.5 |
| Snapshot (`toJson`) | 299.3 |

² In Node the JSON read is no faster than making the values one by one (it also reads a small
sheet first, to force a whole read); in Chromium the whole read went from 2,418 ms (`cells`) to
1,696 ms (`openCells`) at open.

## What changed

1. **The open sheet's changed cells, not the sheet** (664672e). After every change the editor read
   every cell of the open sheet (`cells`: 2,000,000 views, 199 MB, ~2.4 s). The wasm workbook now
   follows the sheet the editor has open (`openCells`): each applied change notes the areas it
   changed there (from the engine's exhaustive `Changed`), and the next read sends only the cells
   of those areas plus the formulas' cells (and spilled values) that show something new, and the
   places that stopped showing a spilled value. A change that moves everything (`all`), touches
   protection (which hides formulas), or comes by a path that does not say what changed (`apply`,
   `applyAt`, protection access, reload) makes the next read a whole one. `packages/core` patches
   its list (`sheetCells.ts`) and returns the same array when nothing on the sheet changed, so
   memoized consumers see identity. Thin new engine functions only: `cells_in(sheet, area)` and
   `computed_cells(sheet)` in `crates/sheets/src/cell_reads.rs`, and `formula_cells` in the formula
   engine. A whole read crosses as one JSON string. Checked by `open-cells.test.ts`: two workbooks
   take the same seeded random edits (values, formulas with spills and cross-sheet references,
   clears, formats incl. whole columns and hidden, row/column inserts and deletes, hide/show,
   protection, calculation mode, merges, renames, undo, clock ticks, reloads, sheet switches); one
   reads through `openCells`, the other whole, and they must match after every read (8 seeds × 300
   steps).
2. **Operations cross as JSON** (37f1be5). serde_wasm_bindgen made a second deserializer for every
   operation type (Op's internally tagged enums buffer through serde's Content), beside the
   serde_json one the file needs. The core now writes the operations as one JSON string, which the
   wasm reads with serde_json: −326 KB of wasm. The values read as before: `undefined` properties
   are written as `null` (serde_wasm_bindgen read both as unit, which, for example, clears a number
   format), and lone surrogates as U+FFFD (as any string crossing on its own); refusals keep their
   code and message, without serde_json's "at line … column …". `ops-json.test.ts` checks each.
3. **A large workbook's snapshot after a pause** (5698512). Each edit is staged at once in
   IndexedDB (strict durability, plus a synchronous localStorage copy), as before. When making the
   snapshot takes over 100 ms, the whole workbook is written after a pause of ten times that (1–5 s)
   rather than after every paint, for all the edits made by then. Explicit flushes (closing, leaving
   the editor, keeping a version, checkpoints) still write at once, and a reader folds staged edits
   in, as after a crash. Smaller workbooks save exactly as before.
4. **Cell addresses kept** (410b2a7): `toA1` of a place on a sheet is kept in the core (up to
   100,000 entries); 60 of a keystroke's 114 calls were these.
5. **IndexedDB record budget** (4751e7d). Chromium refuses a record over 133,169,152 bytes; the
   grid record holds the workbook and its kept versions, so saving the 77 MB workbook with one kept
   version failed ("Not saved") on every edit. A version is now kept only while the record stays
   under 120 MiB. (Part of "before" in the table, so the saves could be measured.)

## Review notes

- **Save ordering.** Staging still starts inside `edit()` for every edit, before any snapshot
  write, so close-after-edit is as durable as before. A scheduled large save that finds edits made
  during its write reschedules instead of writing again at once; any explicit `flush()` cancels the
  timer and writes everything, and an explicit flush that waits behind a scheduled write writes the
  rest itself. Status stays "Saving…" until the snapshot is written.
- **Multi-tab.** `refresh` from another tab is ignored while edits are pending, as before; the
  window is longer (≤ 5 s) on large workbooks. `saveSheetEdits` still compares the base and replays
  queued edits on conflict.
- **Undo** goes through `applySummarized` like any edit, so its `Changed` drives the open-cells
  patch (the random test undoes often).
- **Identity.** `cells(sheet)` for the followed sheet returns the core's kept array; no caller
  mutates it (checked: no in-place sort/splice/push on cell lists from the engine).
- **Error texts** for operations the TypeScript types rule out differ slightly (serde_json's "null"
  for serde_wasm_bindgen's "unit value"; no "Error: " inside a nested message); codes are unchanged.
  `NaN` in a number field now reads as null (refused for a number, None for an optional one);
  before, it was accepted and written to the file as null, which the file could not read back.
- The engine's wasm bench (`crates/sheets/examples/sheets_perf/wasm.mjs`) now passes JSON.

## Left

- **Opening** still reads the open sheet whole once (`openCells`, ~1.7 s of the 2.2 s; then
  `fromJson` ~0.5 s). Painting the first window before reading the rest needs the components that
  take `view.cells` whole (index, used range, find, fill…) to read lazily: app-agent territory.
- `cellChanges` builds a view of every formula cell after each change (~10 ms for 10,500 formulas)
  to find the ones whose results changed; the engine could report changed values directly.
- A keystroke still makes ~50 `formatNumber` calls (cell decorations re-rendering), a scroll step
  ~50: render work, app-agent territory.
- Isolated edits on a large workbook still write the 77 MB snapshot once each pause; an op log with
  periodic compaction would cut that further but changes the storage format.
- Protected-session edits store whole before/after snapshots in their staged entry.
