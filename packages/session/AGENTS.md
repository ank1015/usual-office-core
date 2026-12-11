# packages/session

`@usual-office/session` opens, follows and saves workbooks outside any UI (docs/vision.md, layer 3;
decision 0042). It depends on `@usual-office/core` only.

- `openWorkbook({ backend, id, author, move, presence, links })` (`src/session.ts`) gives a
  `Session` over any `Backend` from `core/backend`: the book and engines in a core `Workbook`, a
  `WorkbookCopy` (`src/copy.ts`) committing own changes in order, own undo and redo, events,
  link values and presence. It runs in Node; keep browser APIs out of it.
- Backends: `memoryBackend()` (`src/memory.ts`, a `RemoteBackend` for tests and servers),
  `indexedDbBackend({ name })` (`src/indexeddb/`, a `CachingBackend`), and
  `withLocalCache(remote, local)` (`src/cache.ts`, the `/cache` entry). Every backend passes `testBackend` from
  `core/testing`, which also checks the optional capabilities a backend has.
- The root (`src/index.ts`) exports only what a host uses: `openWorkbook` and the session's
  types, `memoryKeep` and `KeptChanges`, `MoveOwn`, and the backend interfaces from core. Keep
  `WorkbookCopy` and the helpers a session uses inside (decision 0048); what an editor needs of
  a workbook's structure or a change belongs in `core/book`.
- Optional capabilities (core `backend.ts`): both backends keep a content's `history` with it,
  keep `versions` (`saveVersion`, a fold's `version: true`), list `tabs` and `openedAt`
  (`opened`), and have `watch` and `size`. Only the IndexedDB log has `foldCheckpoints`: it keeps
  binary checkpoints (manifest and chunks) and gives one from `content` with `json` '' and the
  asset IDs it names (`named`); its JSON is written only to seed an upstream, or for an
  upstream's checkpoint whose assets are not known. The memory backend folds JSON.
- Own changes kept until accepted (CHANGE-LOG-011): `KeptChanges` (`src/kept.ts`,
  `memoryKeep()` for tests); the browser's is `pageKeep()` (`src/indexeddb/pageKeep.ts`), in
  `localStorage` under the page's Web Lock. The host gives it to `openWorkbook({ keep })`.
- `src/indexeddb/` is the only code that touches IndexedDB; the app may not (boundaries.json).
  The database name is the host's (`indexedDbBackend({ name, indexedDB })`). The module keeps
  no state: each backend's `Database` (`src/indexeddb/db.ts`) holds its connection, its upgrade
  state (`upgradeBlocked`, `onUpgradeBlocked`), its logs' followers and list watchers, and the
  channels to other pages, named after it; `close()` lets them go. Pass it to what reads or
  writes the database. Keep the storage versioned, with a tested upgrade from every shipped
  version (`src/indexeddb/db.ts`, v3; the upgrade from v2 is tested in `test/indexeddb.test.ts`).
  No asset bytes are kept in memory outside a session's `AssetStore`: a log reads and writes them
  in IndexedDB.
