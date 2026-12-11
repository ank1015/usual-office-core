# The editor edits a session

Decisions 0042 and 0043 made a `Session` over any backend and the editor a component, but the
editor still ran on the path before them. That path had a page-global `configure`, an
`OpenWorkbook` acquired per page (`acquire`, `release`), localStorage for the author and kept
changes, a global map of asset stores, and about sixty IndexedDB functions the editor called by
name (`readFile`, `listFiles`, `watchSaves`, `addCanvas`, `foldTabCheckpoint`, …). A host could
give the editor any backend, but the editor read and wrote IndexedDB beside it. This decision
removes that path. The editor now edits one thing, the `Session` its host gives it.

- **The host opens the workbook; the editor edits it.** `WorkbookEditor` (and the four
  single-tab editors) take `session`, made by `openWorkbook({ backend, id, author, lazy: true })`,
  instead of `book`. The editor opens the engines of the tabs it shows (`session.open(tab)`),
  edits through `session.edit` or `session.record`, follows `followed`, `dropped`, `reversed` and
  `status`, and folds through `session.fold`. It never closes the session: the host does. Presence
  is the session's (`openWorkbook({ presence })`). The viewers take `session` too, read a tab
  through it, and read it again on `change`.

- **One session is the open workbook.** `Session` took on what `OpenWorkbook` did:
  - lazy engines per tab, counted by who has them open;
  - commit notes (Show Changes' history, the first content of tabs a change adds);
  - `record`, for an editor that applies its operations first;
  - batching (`batch: { wait, max }`);
  - kept changes, through an injected `KeptChanges` (`keep`): `memoryKeep()` by default, and
    `pageKeep()` from `@usual-office/session/indexeddb` for a page (localStorage, one tab
    recovering at a time);
  - `recover()`, which applies what a closed page kept;
  - `without(target, run)`, for a change that removes the last sheet tab.

  An engine opened only to be read (a link's value, a view, an export) and then opened by an
  editor with a wrapper is mounted again, wrapped, so the editor sees every change.

- **Each editor keeps its own undo.** Docs, sheets, canvas and slides keep their own undo, with
  typing grouped and the selection put back, as before. Their changes go to the session with
  `undoable: false`. `Session.undo` stays for headless hosts. A tab just added is taken back by
  the next undo while nothing else has changed (`undoAdded(session, tab)`). This is now kept per
  session, not per page. An own change an editor did not make (an extension's, or the host's
  `session.edit`) is shown as another's is.

- **What only some backends keep is a capability.** `Backend` and `WorkbookLog` gained optional
  methods, and the editor hides a feature its backend lacks:
  - `list()` may give each workbook's `tabs`, `openedAt` and `lastTab`; `opened?(id, tab)` marks
    one opened at a tab, for Home's order and the tab `#/book/<workbook>` opens (DOCS-BOOK-002);
  - `watch?(listener)` tells of workbooks made, renamed or removed; `size?(id)` gives File ›
    Info's size;
  - a log may keep `versions?`/`saveVersion?`; with none, Version History is hidden;
  - `foldCheckpoints?` takes the engines' binary checkpoints (`CheckpointContent`). Without it,
    the session folds their JSON;
  - `content()` may give a tab's Show Changes `history`.

  IndexedDB and memory backends have all of these.

- **Tab structure is the editor's, over the session.** `editor/src/workbook/` holds:
  - `tabOps.ts`: add, rename, move, group, colour, duplicate and remove tabs, as one change
    with the book's operations and the grids';
  - `files.ts`: `TabFile`, which replaced `FileRecord`, plus names and import notes;
  - `create.ts`: new workbooks, imports and the `.uoffice` file through a `Backend`;
  - `others.ts`: other workbooks, which a canvas library, an import and a rename from Home open
    beside the session (`useWorkbook`, `withWorkbook`, `withEngine`);
  - `versions.ts`.

  Import and Open take a `Destination` (`{ backend, into? }`). Home (`Workspace`) takes
  `backend` and `author`.

- **Links are read through the session.** A link resolves only within its own workbook, so the
  resolver reads its sources from the consumer's session (`sessionSources`). It reads again on
  the session's `change`. The worker that read IndexedDB is gone.

- **Pictures come from the sessions shown.** `image.ts` draws a picture from the asset store of
  any session an editor shows, or one opened beside it (`showAssets`). It lets the URLs go when
  none has them. The global `workbookAssets` is gone.

- **The app and the embed make their sessions.** The app opens one per route, after the host's
  `ready`, with `pageKeep()` and the device's author. It opens the workbook again when the session
  says `behind`. The embed's `memory` storage is now `memoryBackend()`, not a throwaway database,
  and `mount` opens and closes its session.

- **The boundary is checked.** `boundaries.json` forbids `@usual-office/session/indexeddb` in the
  editor's source. The exception is its browser tests' pages (`src/harness`), which open the
  app's database.

What it costs:

- **Workbooks no longer keep per-tab times.** A tab's "created" and "modified" are the workbook's
  (`WorkbookSummary`), and "modified" moves when the tab saves. Only the last tab shown is kept.
- **Copied canvas frames stay in the pages open when they are copied.** Other pages of the
  origin get them over a `BroadcastChannel`. A page opened later pastes them as HTML.
- **The IndexedDB store of tabs is gone.** A database from before is upgraded once; nothing
  migrates its old per-tab records.
