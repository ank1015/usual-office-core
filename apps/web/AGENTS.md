# apps/web: the app

React, on the engine (`@usual-office/core`). It runs entirely in the browser and works offline.

| File             | What it is                                                           |
| ---------------- | -------------------------------------------------------------------- |
| `src/main.tsx`   | Loads the engine, then renders.                                      |
| `src/route.ts`   | Where the app is, in the URL's hash (`#/`, `#/sheet/<id>`).          |
| `src/storage.ts` | Files in IndexedDB. The users' data: see below.                      |
| `src/workspace/` | The workspace: every file, and making new ones.                      |
| `src/account/`   | Signing in (optional), through the server's API (`apps/server`).     |
| `src/sync/`      | The server's files API, and the room's WebSocket (`transportFor`).   |
| `src/share/`     | Share button and dialog, backing up, opening a link, server files.   |
| `src/sheet/`     | The spreadsheet editor: `SheetEditor` loads and saves, `Grid` edits. |
| `src/sync/`      | A file shared live: between tabs, and a device's copy of a server's. |
| `e2e/`           | Browser tests, with Playwright, on the shipped build.                |
| `vite.config.ts` | The build, and the service worker that makes it work offline.        |

## Rules

- **The app changes a document only by applying operations** to the engine, in an envelope
  (`src/sheet/changes.ts`), then saves the envelope. It never builds or edits a document's
  JSON itself. Undo applies the reverse the engine gave back, as an envelope of its own.
- **The open tab is shown as its kind is** (`src/sheet/kinds.tsx`, decision 0020): its ribbon,
  body, status bar and what opens over it. What is the file's (its name, saving, sharing,
  versions, the tab bar, the panes) is `SheetEditor`'s, for every kind.
- **Everything a person can use has a role and a name** (a label, `aria-label`): that is how the
  tests, screen readers and agents driving a browser find it.
- **The keyboard goes to one input** in the sheet (the formula bar's), which keeps the focus.
  Never add an input that takes the focus only when editing starts: keys typed before it has the
  focus are lost, as fast typing (an agent's, a test's) shows. See `src/sheet/Grid.tsx`.
- **`src/storage.ts` is the users' data.** Its database is versioned (`DB_VERSION`, `upgrade`):
  a change to its shape is a new version that upgrades every earlier one, with a test of the
  upgrade, made only when a requirement needs it (`docs/decisions/0008-no-person-reviews.md`).
  A tab of the app's older version may still be open when a newer one upgrades the database:
  the upgrade must not hang because of it. Before there is a cloud copy, a mistake here loses
  people's files for good.
- **Saving**: each change is saved once applied, one save after another; the status says when
  all are saved ("All changes saved"). Tests wait for it before reloading. A spreadsheet is
  kept as a saved copy of its file and the envelopes after it (database version 5); opening
  applies them to the copy. `SheetEditor` renews the copy every `RENEW_CHANGES` changes or
  `RENEW_BYTES`, with each version kept, on opening a file with changes after its copy, and on
  leaving it. A change whose save failed is saved with the next.
- **A file open in several tabs** (`src/sync/tabs.ts`, decision 0015): the tab holding the
  file's Web Lock saves as above, its own changes and those of the other tabs, which it places
  on its workbook and sends on once saved. The other tabs are devices (`src/sync/device.ts`):
  their editor's changes go to it, and they save nothing of the workbook; their status says
  "All changes saved" once it has placed them. Others' changes reach the editor through
  `receive` (`src/sheet/editor.tsx`), never `apply`: it moves undo and redo, the selection and an
  edit under way past them first. A file on a server (`server` in storage) is a device of its
  room (`src/sync/stored.ts`), keeping its copy itself (`saveSynced`): its changes up to
  `server.holds` are the order's, the later ones its own still to send. Shared to view, its
  editor is read-only.
- **Tests of the sync** run in Node on the real engine (`src/sync/sync.test.ts`): a randomised
  run of copies through the stand-in server, `SYNC_SEEDS` and `SYNC_STEPS` for longer runs.

## Seeing it

- `pnpm dev` runs it with hot reload, at http://localhost:5173. The service worker is off there.
- `pnpm build` then `pnpm --filter @usual-office/web preview` runs the shipped build at
  http://localhost:4173, with the service worker: what offline behaviour needs.
- After a build, a browser that has the old service worker keeps the old version until it
  updates: reload twice, or clear the site's data.

## Recipes

**Add a browser test**: a `test()` in `e2e/`, finding things by role and name, waiting for
conditions (`expect(...).toHaveText`), never for time. Run it with `pnpm test:e2e`.

**Add a page**: a route in `src/route.ts` (with its case in `route.test.ts`), its component in
a folder of its own, and its case in `App.tsx`.
