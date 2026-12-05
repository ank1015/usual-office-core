# Usual Office

An office suite that runs entirely in the browser, offline: Sheets first, then Docs, then
Slides. Files live in the browser. Later: a cloud copy of each person's files, live
collaboration, and AI agents working in documents as collaborators.

This file is for anyone who works here, people and agents alike: read it first. Each folder
with code has an `AGENTS.md` of its own, with its rules and recipes: read it when you work there.
When this file and a folder's disagree, the folder's is the more specific, and wins.

## Where things are

| Folder           | What it is                                                                           |
| ---------------- | ------------------------------------------------------------------------------------ |
| `crates/core`    | The engine, in Rust: documents, the operations that change them, their files.        |
| `crates/wasm`    | The engine for the browser: `crates/core` behind wasm-bindgen. Nothing else.         |
| `packages/core`  | The engine in TypeScript: loads the wasm, typed, with readable errors.               |
| `apps/web`       | The app, in React: the workspace and the editors. Stores files in IndexedDB.         |
| `apps/server`    | The server: a Cloudflare Worker serving the app and its API, accounts in D1.         |
| `spec`           | What the product does: requirements, mocks, acceptance tests. Read `spec/README.md`. |
| `scripts`        | Setup, the checks, the wasm build.                                                   |
| `docs/decisions` | Why things are as they are. Read before changing something that looks odd.           |

How a change flows: the app turns what a person does into operations (`Op`), puts them in an
envelope (who, where, when: `apps/web/src/sheet/changes.ts`), and the engine applies it
(`Workbook.applyEnvelope`), at the envelope's time, all or none. The engine gives back the
operations that reverse it, which undo applies as a change of its own, and what it changed.
The app saves the envelope to IndexedDB, after the file's saved copy, which it renews now and
then (`toJson`). When a file is open in more than one tab (later: on a server), one tab holds
the order of its changes and the others send theirs to it: others' changes reach the editor
through `receive`, which first moves undo, redo and the selection past them
(`apps/web/src/sync/`, decision 0015). `boundaries.json` says what each part may depend on,
and `pnpm check` enforces it.

## Commands

| Command            | What it does                                                         | Takes   |
| ------------------ | -------------------------------------------------------------------- | ------- |
| `scripts/setup.sh` | Makes a clean machine ready: toolchains, dependencies, the browser.  | minutes |
| `pnpm dev`         | Runs the app at http://localhost:5173.                               | seconds |
| `pnpm check`       | The fast checks: format, lint, types, boundaries, Rust and TS tests. | ~10 s   |
| `pnpm check:full`  | Those, then the shipped build tested in a browser. What CI runs.     | ~5 min  |
| `pnpm fix`         | Formats everything and fixes what lint can fix.                      | seconds |
| `pnpm test:e2e`    | Only the browser tests, on a fresh build.                            | ~30 s   |
| `pnpm build`       | Builds the app as it ships, into `apps/web/dist`.                    | seconds |

Narrower, while working: `cargo test -p usual-core <name>`, `pnpm vitest run <file>`,
`pnpm playwright test <file>`. A failing check prints only its own output, and says which it was.

## How to work here

1. **See it before you change it.** Reproduce a bug as a failing test first, or run the app and
   watch it happen. A fix without a test that failed before it is not done.
2. **Run `pnpm check` often, and `pnpm check:full` before a pull request.**
3. **Copy what is here, not your habits.** Find the nearest example and follow it. Good ones:
   an operation is `SetCell` in `crates/core/src/op.rs`; engine tests are
   `crates/core/tests/workbook.rs`; a browser test is `apps/web/e2e/sheet.spec.ts`.
4. **When the task does not say how something should behave, ask.** Do not fill the gap with a
   default of your own. If you must decide, say so in the pull request (see "Decisions made").
5. **One concern per pull request.** Something else you noticed is a separate one.
6. **The repository is the memory.** If you learned something the next person would need, put it
   in the right `AGENTS.md` or a decision, in the same pull request.

## The spec

`spec/` says what the product does; the code makes it so. Work is a spec change: requirements,
a mock and acceptance tests that fail, on a branch. Implementing it means making those tests
pass, the UI look like the mock, and nothing beyond what the requirements ask. **The
implementation never changes `spec/`.** `spec/README.md` says how the spec is written.

## Rules

Most rules are checks: Prettier, oxlint, `tsc` (strict), rustfmt, clippy (pedantic, warnings
fail), `boundaries.json`. These are the ones no tool checks, with why:

- **A document changes only by an operation applied by the engine.** Never by editing its file
  or its state another way. Why: people, agents and tests then do the same thing; and when
  editing goes live and multiplayer, operations are what is sent and merged.
- **In the editor, every change goes through `apply`** (`apps/web/src/sheet/editor.tsx`), as
  operations: never `workbook.apply` from a feature. Why: `apply` makes a change one envelope,
  one undoable, saved step, and it is the one place changes are logged, and later sent and
  merged. Undo applies the reverse the engine gave, as a new envelope; no copy of the workbook
  is kept for it.
- **The engine is pure Rust**: no browser, no clock, no randomness. IDs come from the caller,
  and the time from the envelope. Why: the same envelopes always give the same document, so
  tests are exact, every copy ends the same, and the engine runs anywhere (it runs in Node
  already: `@usual-office/core/node`).
- **Types are written once, in Rust.** TypeScript gets them generated (tsify); never write a
  TypeScript type by hand for something Rust defines.
- **Files are the users' data.** The engine's file format and the browser storage's shape are
  versioned. Every version ever shipped must still open. See `crates/core/AGENTS.md` and
  `docs/decisions/0004-users-data.md`.
- **Tests find things as people do**: by role and label (`getByRole('gridcell', { name: 'B3' })`),
  not by CSS class or test ID. If a test cannot find something that way, the app needs a label.
- **No flaky tests, no retries, no sleeps.** Wait for a condition. A test that passes only
  sometimes is a bug.
- **A comment says why**, or what a reader could not tell from the code.
- **Do not rule out what is coming** (`docs/decisions/0003-what-the-base-must-not-rule-out.md`):
  edits from many people merging, documents with code of their own in them, elements with a
  stable identity.

## What only the spec may ask for

No person reviews a pull request (`docs/decisions/0008-no-person-reviews.md`). So:

- **The file format, the browser storage and deployment change only when a requirement of the
  spec change needs it**, and a change to the format or to storage comes with its upgrade,
  tested: every earlier version still opens.
- **The rules and the checks are not changed by an implementation**: `AGENTS.md` and the
  folders', `scripts/`, the lint and type configuration, CI, `boundaries.json`,
  `docs/decisions/`. Whoever writes the spec changes them, on `main`.
- **A new dependency** is added to `boundaries.json` and said, with why, in the pull request.

Never weaken a check to make it pass: no deleting or skipping tests, no disabling a lint rule, no
widening a type to `any`, no catching an error to drop it. If a check is wrong, say why in the
pull request, and leave it as it is.

## Making a pull request

- A branch per change, named `<kind>/<short-name>`: `feat/`, `fix/`, `chore/`, `docs/`.
- Commit messages: a short line saying what the change does, then why, if it is not obvious.
- Fill in every section of the template (`.github/pull_request_template.md`). The most
  important is "Decisions made": what the task left open and you settled.
- One spec change per pull request, and nothing it does not ask for. How large that is, is
  the spec's to keep in check: the spec writer cuts work into small spec changes.
- `pnpm check:full` passes before you open it. CI runs it again; it deploys only `main`
  (decision 0017: no previews for now).

## Decisions

`docs/decisions/` has one short file per decision: what was chosen, why, and what was not.
Something that looks wrong may be deliberate: look there first. A new decision is a new file.
