# packages/session

`@usual-office/session` opens, follows and saves workbooks outside any UI (docs/vision.md, layer 3;
decision 0042). It depends on `@usual-office/core` only.

- `openWorkbook({ backend, id, author, move, presence, links })` (`src/session.ts`) gives a
  `Session` over any `Backend` from `core/backend`: the book and engines in a core `Workbook`, a
  `WorkbookCopy` (`src/copy.ts`) committing own changes in order, own undo and redo, events,
  link values and presence. It runs in Node; keep browser APIs out of it.
- Backends: `memoryBackend()` (`src/memory.ts`, a `RemoteBackend` for tests and servers),
  `indexedDbBackend({ name })` (`src/indexeddb/`, a `CachingBackend`), and
  `withLocalCache(remote, local)` (`src/cache.ts`). Every backend passes `testBackend` from
  `core/testing`.
- `src/workbook.ts` (`OpenWorkbook`), `src/shown.ts`, `src/addedTab.ts`, `src/history.ts` and
  `src/options.ts` (`configure`) are the open workbook `@usual-office/editor` edits through,
  over the configured backend, until the editors run on `openWorkbook` (decision 0043).
- `src/indexeddb/` is the only code that touches IndexedDB; the app may not (boundaries.json).
  The database name is the host's (`indexedDbBackend({ name })`); keep the storage versioned,
  with a tested upgrade from every shipped version.
