# A session over any backend

The third phase of the roadmap in `docs/vision.md`. Decision 0041 made the workbook a container
of any engines. This phase moves opening, following and saving a workbook out of the app into
`@usual-office/session`, so a host can open a workbook over a backend of its own, in a browser
or in Node, with no UI.

- **One package holds the open workbook.** `packages/session` depends on `@usual-office/core`
  alone. It holds `WorkbookCopy` (from core), the app's store (`OpenWorkbook`, the shown
  revision, added tabs, assets, kept history), and the IndexedDB storage. Subpaths:
  `@usual-office/session`, `/indexeddb` and `/memory`; `withLocalCache` is exported from the
  root rather than a `/cache` subpath, since it is a few lines over the contract.
- **One backend contract, with a log elsewhere inside it.** `core/backend` defines `Backend`
  (`list`, `create`, `delete`, `open(id)`), whose `open` gives a `WorkbookLog` (the old
  `WorkbookSession`: the name `Session` is the open workbook's now). The old `Upstream` of
  `plugins.ts` is no longer a separate shape: an `Upstream` is a `WorkbookLog` that also gives a
  snapshot and can be seeded, opened from a `RemoteBackend`. Its asset store is the log's, so
  `put(bytes)` answers the ID as every asset store does. A `CachingBackend` keeps a device's copy
  of a remote log (`cache(id, upstream)`); `withLocalCache(remote, local)` is a `Backend` that
  lists, creates and deletes on the device and opens each workbook as the device's copy of the
  remote one. The rules of CHANGE-BACKEND-003 (opening from a snapshot, seeding, committing
  through, following, assets) stay where they were, in the device's log.
- **The database is named by the host.** `indexedDbBackend({ name, indexedDB })` opens the
  database `name` (the open app keeps `usual-office-documents`, so nothing stored moves); the
  channels between a page's tabs are named after it. A page holds one: opening a second name
  throws. The app's sources may not name `indexedDB` or the IDB types: `boundaries.json` gives a
  package `forbidden` names and the boundary check enforces them, tests aside. The canvas frame
  clipboard keeps its clip through `keptValues(name)` from `/indexeddb`.
- **`openWorkbook` is the generic session.** `openWorkbook({ backend, id, author, move,
presence, links, engines })` opens the book, every tab's engine at its content's revision (the
  built-in engines by tab kind, or the host's `engines`), and brings each to the log's latest
  revision. The `Session` gives `workbook` (core's `Workbook`), `edit(change)`, `undo()` and
  `redo()` of this copy's own changes (reverses kept true when its changes are applied again over
  others', dropped when refused), `on('change' | 'status' | 'presence')`, `linkValue` and
  `watchLink` (this workbook's engines, or the host's `links` resolver for another workbook),
  `presence.set` and `presence.peers` over the host's `PresenceChannel`, and `close()`, which
  commits what is left, folds the engines' content into the log and frees them. Asset bytes go
  to the log before the change that names them and are fetched before others' changes are told.
- **The app is not on the generic session yet.** The editors apply their own operations and
  keep their own undo stacks, grouping and selection; `OpenWorkbook` keeps serving them through
  the configured backend (`configure({ backend, move, ready })`) until phase 4 moves the editors
  into their own package and onto `Session`. The link resolver worker stays in the app for the
  same reason; `Session.linkValue` is the resolver a host without the app uses.
- **No global plugins.** `plugins.ts` and `globalThis.usualOfficePlugins` are gone. The app
  starts through `start(root, { backend, move, ready })` (`apps/web/src/start.tsx`); the open
  build's `main.tsx` gives it `indexedDbBackend`, and a hosted build gives it
  `withLocalCache(remote, indexedDbBackend(...))` and its move.
- **Any backend can be checked.** `testBackend(factory)` in `core/testing` runs the contract's
  rules (create, list, delete, open, content, commit and behind, changes after, follow, accepted,
  assets, fold, and an upstream's snapshot and seed) through any backend and answers what fails;
  the memory and IndexedDB backends pass it.

The closed repository implements the old `Upstream`: it must give a `RemoteBackend` whose logs
add `id`, `open`, `content` and `[Symbol.asyncDispose]`, answer `put(bytes)` with the ID, and
start the app through `start` instead of the global. It also still imports `core/worker`
(`core/server` since phase 2).
