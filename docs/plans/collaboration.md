# Plan: from one browser to shared workbooks, accounts and agents

How the suite gets from today (files only in the browser, one person) to workbooks shared live
between people and agents, as decided in [0009](../decisions/0009-collaboration.md). Four
phases. Each ends with the app shipped and working as before for someone who never signs in.

## Today

- The engine changes a workbook only by operations (120 of them) and is read through about 50
  queries; their types are generated from the Rust code (`packages/core`).
- (Before phase 1.) The editor undid by keeping whole copies of the workbook, and saved the
  whole file after every change. The clock was read on the device at each change.
- Files, their names and Version History are in IndexedDB. There is no server, no account, and
  the engine runs only in the browser.

## Phase 1: changes, not copies (in the browser, no server) — done

The groundwork every later phase stands on. Nothing changes for the person using the app.
How the open points were settled: [0012](../decisions/0012-changes-and-reverses.md).

- [x] **The envelope.** Every change the editor makes is one envelope: its operations, an ID,
      the device and its count, the time it was made, who made it (on this device: "you"), and
      the engine's version (`Envelope`, `crates/core/src/envelope.rs`; made by
      `apps/web/src/sheet/changes.ts`). The engine applies an envelope with its time, never the
      device's clock (`applyEnvelope`), all or none, and seeds the random functions from its ID,
      so that copies agree on `RAND()` too. The per-minute `tick` still moves the clock for
      display.
- [x] **Applying gives back its reverse.** `applyEnvelope` (and `apply_with_reverse`) returns
      the operations that undo it, and which sheets, cells (a rectangle around them), layout and
      kinds of objects it changed. The reverse is one `restore` operation of only what the change
      altered, as it was, found by comparing what it may touch before and after; rows, columns
      and cells inserted or deleted are reversed by the opposite operation, then a `restore` of
      what it does not bring back. The editor reads the sheet list and the layout again only when
      they changed; the grid still reads the open sheet's cells after every change.
- [x] **Undo from reverses.** Undo and redo apply reverse operations as new envelopes; no
      copy of the workbook is kept for them. Restoring a version is an operation,
      `replaceWorkbook`, whose reverse is a `restore`.
- [x] **Saving changes.** IndexedDB version 5 keeps, per spreadsheet, its saved copy and the
      envelopes since (`changes`); a failed save's changes are saved with the next. The editor
      renews the copy every 500 changes or 2 MB of them, with each version kept, on opening a file
      with changes after its copy, and on leaving it. Version History is as it was: its versions
      are saved copies (those of version 4 are kept), the current one the copy and its changes.
- [x] **The engine outside the browser.** `packages/core` loads in Node from the same wasm
      (`loadCoreNode()` from `@usual-office/core/node`); its tests load it so, and one runs it in
      a Node program of its own.
- [x] **For agents later:** reads by address (`readRange(sheet, "A1:D20")`, by sheet ID or
      name: values, inputs, formats), a short summary of a sheet (`sheetSummary`), and JSON
      Schemas of every operation and of the envelope, generated from the Rust types (schemars)
      and exported from `packages/core/schema/`.
- [x] **Checked by:** two copies of a workbook given the same envelopes in the same order end
      the same, file and values, in a test over random changes; every kind of operation is
      applied and undone and redone on a workbook with something of everything, and the engine's
      own tests check every operation they apply is undone exactly (`tests/reverse.rs`, the
      `verify-reverse` feature); random changes are undone back to the start; the browser's undo
      tests; the storage upgrade test from versions 1 to 4.

## Phase 2: changes from many copies at once (engine and editor, still no server) — done

What makes changes made at the same time on different copies end the same everywhere. How the
open points were settled: [0015](../decisions/0015-tabs-and-the-device-copy.md).

- [x] **Moving a change past another.** One engine function moves an operation past a
      structural one: rows, columns or cells inserted, deleted or moved; a sheet removed, moved
      or duplicated; tables resized. Every operation names what it touches, so one function
      covers all 120. A change whose target is gone (a row someone deleted) is dropped. Built:
      `Workbook::transform(op, past)` (`transform` in `packages/core`), with its rules (ties,
      what shrinks and what is split) in [0011](../decisions/0011-moving-a-change-past-another.md).
      An undo's `restore` is moved too, so it ends the workbook as it would have had it come
      first; one past a replaced workbook (a version restored) is dropped, and operations on a
      sheet a restore or a version takes away are dropped.
- [x] **A device's copy.** The confirmed workbook (changes the order has placed) and the pending
      ones on top: received changes go on the confirmed copy, pending ones are moved past them
      and applied again (`apps/web/src/sync/device.ts`, speaking
      `packages/core/src/protocol.ts`). Undo moves its reverse past others' changes the same
      way, and so do the selection and an edit under way. A file on a server keeps its
      device's copy and its own changes not sent in IndexedDB, offline too.
- [x] **A stand-in server** in tests and between tabs (`sync/server.ts`): two tabs of the same
      file, on one device, edit it live through a `BroadcastChannel`; the tab holding a Web
      Lock holds the order, and another takes it over when it closes (`sync/tabs.ts`). This is
      the first time two people (two tabs) edit one file.
- [x] **Versions of the engine.** An envelope from a newer engine than a device knows is not
      applied; the device shows Excel's message bar and reloads to update. The server will
      refuse envelopes from engines older than it accepts (`update`; the stand-in does when
      told its oldest).
- [x] **Whole objects.** Charts, pivots, pictures and components are replaced whole: the later
      change wins. Changes to their single properties come later, if needed.
- [x] **Checked by:** a randomised test where 3 to 5 copies make random changes at once
      (structural ones, undo and redo among them), through the stand-in server, with delays,
      deliveries reordered between devices and some copies offline: every copy ends the same as
      the server, file and values (`sync/sync.test.ts`; `SYNC_SEEDS` and `SYNC_STEPS` run it
      longer). Browser tests with two tabs (`e2e/sheet-tabs.spec.ts`).

## Phase 3: the server, accounts, backup and live editing

How the open points were settled: [0013](../decisions/0013-rooms-and-sharing.md).

- [x] **The server.** A Cloudflare Worker, with one Durable Object per workbook (`WorkbookRoom`,
      `apps/server/src/rooms`): it runs the same engine (the wasm, in the Worker), puts envelopes
      in order (`protocol.ts`: placed only on the head, else `stale`), refuses what the engine
      refuses, keeps the list of changes and a copy every 200 changes or 1 MB in its SQLite
      storage, and sends changes to the devices connected over WebSockets (hibernating). It
      credits each change to who is connected, and says so (`joined`). Version History comes
      from its copies (`GET /api/files/:id/versions`); restoring one stays an operation.
- [x] **Accounts.** Sign in with an email and a one-time code (sent through Cloudflare). Accounts,
      files, who may open what, and links are in D1. Signed out, the app is unchanged. Built
      first: the Worker with its API, the D1 tables, signing in and out, and the account in the
      top bar ([0010](../decisions/0010-server.md); what to set up on Cloudflare:
      [docs/server.md](../server.md)).
- [x] **Backup.** On signing in, files in the browser go to the account (each device asks once
      which). From then on each is a copy of the server's, kept offline as now; changes made
      offline are sent when the device is back. Built: the question and the upload (the saved
      copy and its changes become the room's first copy), files marked as the server's, the
      account's files listed and opened on another device, and a WebSocket `Transport` that
      reconnects (`apps/web/src/sync/socketTransport.ts`, given by `transportFor(file)`), which
      the editor's sync client sends and receives through (`apps/web/src/sync/stored.ts`); a
      viewer's editor is read-only.
- [x] **Sharing.** The Share dialog (the tab row's Share, as Excel has it): invite by email (an
      account, or an address that has none yet), view or edit, remove; a link that views or
      edits, off until the owner turns it on, opened without an account under a typed name (a
      guest). The owner can stop either, and the room closes the connections it was for.
- [ ] **Live.** Others' cursors and selections, by name and color; comments credited to accounts
      or names; who changed a cell, in its history. Built: the history, from the room
      (`GET /api/files/:id/history`: what each change did, by whom, for a sheet or a range;
      [0016](../decisions/0016-change-history.md)).
- [x] **Limits.** Size of a file (10 MB) and of a change (1 MB), changes per second per
      connection, files per account (1000). Storage per account: still open.
- [ ] **Checked by:** browser tests with two browsers and the real Worker running locally
      (`wrangler dev`): live edits, an offline device catching up, a link without an account, a
      signed-out app with no network. Built: the rooms' tests in workerd (order, stale, refused,
      view only, update, waking from hibernation, limits), the files, sharing and links routes',
      and a browser test of backing up, opening on another browser and opening a link without
      an account, and one of the owner and a guest editing live, a row inserted while a cell is
      typed, and a viewer only seeing (`apps/server/e2e/live.spec.ts`). Left: an offline device
      catching up, in a browser.

## Phase 4: agents, through MCP

Built first ([0014](../decisions/0014-agents-signing-in.md)): signing agents in, agent links,
and the endpoint with its tools, on workbooks kept in memory until the rooms of Phase 3 take an
agent's changes (`apps/server/src/mcp/room.ts` says what they need: `snapshot()` and
`applyAsAgent(envelope)`).

- [x] **The MCP endpoint**, on the same Worker (MCP's streamable HTTP, the official SDK,
      stateless): `/mcp`. Built: `list_files`, `create_file`, `list_sheets`, `read_range`,
      `sheet_summary`, `find`, `set_values`, `insert_rows`, `delete_rows`, `apply_operations`
      (checked against the operation schema), `operation_schema` (`docs/server.md`). Its tools:
  - files and sheets: list, open, create;
  - read: a range by address (values, formulas, formats), a sheet's summary, find;
  - change: apply operations (described by the schema of phase 1), and set a block of values
    from rows, as a shortcut;
  - see: a range, a chart or a sheet as an image (Cloudflare's Browser Rendering running the
    app's own drawing). Not built yet.
- [x] **Signing an agent in.** The agent acts for a person and has no account. Either the person
      adds the endpoint to Claude (Claude's connectors, or `claude mcp add` in Claude Code), signs
      in with their code and allows it (OAuth, with Cloudflare's OAuth provider for Workers); it
      then reaches what the person can. Or the owner makes an agent link for one file in the Share
      dialog (view or edit), which works in any MCP client. Built: OAuth 2.1 with Cloudflare's
      provider, the app's sign-in and a consent page, Connected agents with Revoke in the account
      menu; agent links by API (`/api/agent-links`), for the Share dialog to use.
- **An agent as a collaborator.** It joins the workbook like a device: its changes go through
  the same order, are credited to it and the person ("Claude, for Sam"), and are seen live
  with its own cursor. The person can undo them, or stop its access. Built: each change one
  envelope credited to the agent for its person, with its own device and count; stopping it.
  Still to come: through the room's order (live, undoable by others), and its cursor.
- **Checked by:** tests that drive the endpoint as an MCP client: an agent and a person editing
  at once end the same; an agent without access is refused; refused changes say why. Built:
  the Worker's tests of OAuth, agent links and every tool (`apps/server/test`), and a browser
  test on `wrangler dev` driving `/mcp` with the SDK's client through sign-in, consent, work and
  Revoke (`apps/server/e2e/mcp.spec.ts`). Still to come: an agent and a person at once.

## Open questions

- Should an agent link be able to create files, or only open the one it was made for?
- How much storage an account has, and what happens when it is full.
