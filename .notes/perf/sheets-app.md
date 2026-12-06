# Sheets app: re-renders and responsiveness (branch sheets/perf-app)

Baseline: the branch point b8a9092 (main). After: this branch's app changes, before `git merge main`.
Both builds are unminified (`npx vite build --minify false`), so that React component names are
readable, and use the same release wasm in `packages/core/wasm`.

## Method

- Spec: `spec/acceptance/sheets-app-perf.spec.ts` (skipped unless `PERF=1`), workloads from
  `spec/acceptance/sheet-perf-fixture.ts` (built in the page, same shapes as the engine's
  `sheets_perf`):
  - small: 20 × 10 cells;
  - large: 5 sheets, Sheet1 100,000 × 20 (2 M cells), a 10,000-long `=A{r}+1` chain, 500 rows of
    SUM/AVERAGE/VLOOKUP/XLOOKUP/IF, date and currency columns, 50 data-bar rules, 200 notes,
    2 merges, 2 charts, 3 tables with filters, a pivot.
- Run: `vite preview --port 4466` of each build in turn, then
  `PERF=1 PERF_RUN=<label> PREVIEW_PORT=4466 pnpm playwright test spec/acceptance/sheets-app-perf.spec.ts --workers=1`.
  Before and after alternated back to back, 3 rounds each (labels `beforeR4..6`, `afterR4..6`);
  the table is the median of the rounds' medians (`python3 .notes/perf/table.py before after R4 R5 R6`).
  A first batch (R1..3, before ChartSvg / columnCells / GridBorders memo) agreed.
- Timing: a capture listener takes the event's `timeStamp`; the end is the frame painted after it
  (rAF, then a MessageChannel post). Viewport 1600 × 1000. The machine is shared and loaded:
  timings at one frame (~16.7 ms) are vsync-quantized, so the small workbook's ±3 ms are noise.
- React work: the DevTools global hook's `onCommitFiberRoot`, counting commits and fibers that did
  work (`PerformedWork`), by component name.
  - perKey: one key typed in a cell being edited; perCommit: Enter, then one key starting the next
    edit; perMove: ArrowDown; startAndCancel: type a key, Escape.
- Scroll: 240 frames of `scrollTop += 400` (down) and 120 of `scrollLeft += 200` (across) on the
  large sheet; frames over 16.8 / 25 / 50 ms. Drag select: pointer down on B3, then 50 steps of
  `scrollTop += 400` and a pointer move to the bottom (ends at 1036 rows); per-step frame time.

## Results after merging main (b91596c: perf-engine and perf-boundary)

Before: main b91596c as is. After: this branch merged with it. Same method, 3 alternating rounds
(labels `beforeR7..9` / `afterR7..9`). The boundary now patches the open sheet's cells after an
edit, so the commit cost left was the app's: the old cell index (~580 ms on 2 M cells) and the
renders.

| large workbook | main | this branch |
|---|---:|---:|
| open, ms | 3484 | 2947 |
| JS heap after open, MB | 350 | 254 |
| key to paint, median / p95, ms | 15.4 / 16.4 | 16.1 / 16.8 |
| Enter (commit) to paint, median / p95, ms | 583 / 651 | 53 / 65 |
| arrow to paint, median, ms | 27.0 | 15.8 |
| scroll down: frames > 16.8 / > 25 / > 50 ms (of 240) | 68 / 67 / 2 | 54 / 50 / 0 |
| scroll across: frames > 16.8 / > 25 / > 50 ms (of 120) | 3 / 0 / 0 | 2 / 1 / 0 |
| drag-select 1,000 rows: step median / p95, ms | 44.9 / 50.4 | 28.2 / 30.6 |
| open a ribbon menu, ms | 18.7 | 19.5 |
| switch ribbon tab, ms | 17.5 | 16.7 |
| open Format Cells, ms | 43.7 | 32.2 |
| React: renders per key (commits) | 3460 (1) | 90 (1) |
| React: renders per Enter + key (commits) | 14379 (5) | 2856 (5) |
| React: renders per arrow (commits) | 5000 (3.8) | 306 (3) |

Small workbook against main: every timing within a frame of main's (all are one frame); React
renders per key 3448 → 84, per Enter + key 18319 → 2861, per arrow 3988 → 292.

Opening a sheet still reads all its cells once (the boundary's `openCells`). Painting the first
screen before that would need a windowed cell read from the engine, `readView` reading it, and the
~30 places that take `view.cells` whole to read lazily (the grid's index, row heights from wrapped
text and the used extent first). The read and `readView` belong to the boundary and model wiring,
so it was not done here.

## Results before the merge (branch point b8a9092; medians of 3 alternating rounds)

### Large workbook

| metric | before | after |
|---|---:|---:|
| open, ms | 4401 | 3639 |
| JS heap after open, MB | 344 | 248 |
| key to paint, median / p95, ms | 28.3 / 29.1 | 15.4 / 16.4 |
| Enter (commit) to paint, median / p95, ms | 3595 / 3811 | 2651 / 2812 |
| arrow to paint, median, ms | 31.2 | 13.8 |
| scroll down: frame p50 / p95, ms | 33.3 / 33.4 | 16.8 / 33.4 |
| scroll down: frames > 16.8 / > 25 / > 50 ms (of 240) | 140 / 135 / 3 | 121 / 116 / 2 |
| scroll across: frame p50 / p95, ms | 16.7 / 33.4 | 16.7 / 16.8 |
| scroll across: frames > 16.8 / > 25 / > 50 ms (of 120) | 21 / 19 / 0 | 5 / 0 / 0 |
| drag-select 1,000 rows: step median / p95, ms | 48.5 / 57.6 | 30.5 / 40.9 |
| open a ribbon menu (Borders), ms | 18.4 | 19.2 |
| switch ribbon tab, ms | 16.3 | 16.2 |
| open Format Cells (Ctrl+1), ms | 48.7 | 36.9 |
| React: renders per key (commits) | 3460 (1) | 90 (1) |
| React: renders per Enter + key (commits) | 18381 (8) | 2884 (7-8) |
| React: renders per arrow (commits) | 4000 (3) | 306 (3) |
| React: renders, start an edit and cancel (commits) | 10379 (3) | 304 (3) |

### Small workbook

All timings are already at one frame; medians of all 6 rounds.

| metric | before | after |
|---|---:|---:|
| open, ms | 83 | 84 |
| JS heap after open, MB | 13 | 12 |
| key to paint, median / p95, ms | 14.9 / 16.2 | 13.9 / 15.9 |
| Enter to paint, median / p95, ms | 17.0 / 18.9 | 17.2 / 18.1 |
| arrow to paint, median, ms | 15.2 | 15.6 |
| open a ribbon menu, ms | 18.6 | 19.1 |
| switch ribbon tab, ms | 16.1 | 16.5 |
| open Format Cells, ms | 31.2 | 26.3 |
| React: renders per key | 3448 | 84 |
| React: renders per Enter + key | 18319 | 2861 |
| React: renders per arrow | 3988 | 292 |
| React: renders, start an edit and cancel | 10343 | 286 |

What now renders per key: the edited cell's row (one `GridRow`), `CellEditor`, the formula bar
field, the name box and `Grid`'s own overlay components (each returns little). The ribbon, status
bar, sheet tabs, header and charts do not. Per arrow: the old and new active rows, the Home tab
(it shows the active cell's format), the status bar and the formula bar.

## What changed (apps/web/src/sheet)

- `editor.tsx`: the `Editor` object is memoized on the state it holds; handlers read through
  `useLatest` (new `useLatest.ts`: a ref updated in an insertion effect, read by a stable getter).
  Before, every render made a new editor, so every `useEditor()` consumer re-rendered.
- `SheetSession.tsx`: the `FileInfo` is memoized and the frame is published only when the editor,
  the info or the name failure change (was: a new frame, so a full `DocumentScreen` render, on
  every session render).
- `SheetEditor.tsx`: memo; the ribbon, menus, panels, overlays and hosts are constant elements; the
  grid element and the version context value are memoized.
- `GridWindow.tsx`: each row is a memoized `GridRow` with a comparator (row, top, height, columns,
  shared pane data, its own selection segments, active column on that row, edit text and fill handle
  on their rows). Typing redraws one row; moving redraws two; scrolling mounts only new rows.
  Merges in view are memoized on the window.
- `table/TableCells.tsx`: the table look is memoized on the tables, filter and rows; it takes
  whether the cell is active instead of reading the selection, and its controls read the latest
  editor when pressed.
- `ribbon/WorkbookRibbon.tsx`: hidden ribbon tabs get a stable stand-in editor (a Proxy reading
  the latest editor) so they do not redraw on each change; they get the real one when shown or
  while the command search is open (`commands.ts` `useSearching`, set by `SearchBox`). Format
  Painter's selection watch moved out of Home into `PaintFormat`, drawn with the ribbon, so it works
  whichever tab is shown (as before).
- `bottom/StatusBar.tsx`: memo; subscribes to the edit's mode only, not each key.
- `ribbon/SearchBox.tsx`, `ribbon/Tooltips.tsx`, `ribbon/Icon.tsx`, `Face`/`Chevron` in
  `ribbon/controls.tsx`, `chart/ChartLayer.tsx` (`ChartLayers`), `chart/ChartSvg.tsx`,
  `GridBorders.tsx`: memo (custom comparators where props are rebuilt each render).
- `gridSelection.ts` `indexCells`: cached per cells array (WeakMap) and built as one run per row
  instead of a 2 M-entry string-keyed map plus row and column maps; column lists are made per
  column when asked. Unordered input is put in order first. Adds `columnCells` and `eachInRows`.
- `bottom/SelectionSummary.tsx`: sums only the selected rows' cells via `eachInRows`, in the same
  order as the full pass.
- `formula/useCellEditing.tsx`: autocomplete reads the column's cells, not the whole sheet, per key.
- `Grid.tsx`: `formats.at` bound once per formats.
- `cellStyle.ts` `textWidth`: the canvas font is set only when it changes (reset when a web font
  loads).

## Where the rest of the time goes

- Large commit (Enter): about 2.3 s per commit is the boundary's `readView` (`workbook.cells()`
  decoding 2 M cells) plus the save (`toJson`/IndexedDB); outside this branch's scope.
- Scrolling down the large sheet: the remaining over-budget frames are mostly the browser's own
  style, layout and paint of each newly mounted screenful of rows (~3.7 s of 6.2 s in the profile
  is native), plus number fitting (`fitNumber` → `measureText`) for new cells. Recycling row DOM
  across rows would change which element holds focus when a row scrolls out, so it was not done.
- A width cache keyed by text was tried and dropped: the large sheet's numbers are nearly all
  distinct, so it cost more than it saved.
