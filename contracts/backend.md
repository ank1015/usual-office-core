# The backend protocol

What a workbook is kept through: the interfaces in `@usual-office/core/backend`
(`packages/core/src/backend.ts`), which a host implements to keep workbooks on its own server.
The requirements are spec/changes, "The backend" (`CHANGE-BACKEND-*`) and "The log"
(`CHANGE-LOG-*`). `testBackend` in `@usual-office/core/testing` checks an implementation against
them: `expect(await testBackend(() => myBackend())).toEqual([])`.

The values that cross are the schemas beside this file: a change is `change.schema.json`, a book
is `book.schema.json`, an engine's content is its `files/*.file.schema.json` as a JSON string,
and a binary checkpoint is `checkpoint.md`.

## A backend

```ts
interface Backend {
  list(): Promise<WorkbookSummary[]>; // { id, name, revision, createdAt, updatedAt }
  create(book: BookValue, contents: Content[]): Promise<WorkbookSummary>; // at revision 0
  delete(id: string): Promise<void>;
  open(id: string): WorkbookLog;
}
```

`Content` is one engine's content: `{ of, json, checkpoint?, assets? }`. `of` is a tab's ID, or
`sheets` for the grids every sheet tab shares, or `book` for the book. A canvas or HTML tab's
content leaves its assets' bytes out and lists each asset as `{ id, asset }`, where `asset` is
the asset's ID in the store.

## A workbook's log

A log is a list of accepted changes, each given the next revision. One open copy of the workbook
commits its own changes to the log and follows everyone else's.

| Call                                | What it does                                                                                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open()`                            | The latest `revision`, the book at `bookRevision`, and every change after it, as `Accepted { revision, change, created?, history? }`.                                                                          |
| `content(of)`                       | One engine's content and the revision it is at. The changes after that revision apply to it.                                                                                                                   |
| `commit(revision, changes, notes?)` | Commits changes that were made in order at `revision`. See the answers below.                                                                                                                                  |
| `changesAfter(revision)`            | The accepted changes after `revision`, or `undefined` if they were folded away.                                                                                                                                |
| `accepted?(ids)`                    | Which of these change IDs the log has accepted. A copy uses it for the changes it kept while its page was closed.                                                                                              |
| `follow(listener)`                  | Calls `listener` with the changes others accept, in order. Changes that come together come in one call. The log may also pass on this copy's own changes; a copy knows them by their IDs. Answers how to stop. |
| `assets`                            | The workbook's assets, by ID: `put(bytes)` answers the ID, `get(id)`, and `has(ids)`. An asset's ID is the SHA-256 of its bytes, in lowercase hex.                                                             |
| `fold?(revision, contents)`         | For a backend with no engines of its own: a copy hands over the engines' content at `revision`, so the log can fold the changes up to it into that content. A backend that folds by itself leaves this out.    |

A commit answers one of four things:

| Answer                                 | Meaning                                                                                                                                                                                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ accepted, changes? }`               | Accepted. `accepted` is the first change's revision; the others follow it. A backend that moved the changes past others' (operational transformation on the server) gives them back as it put them in the order. |
| `{ behind }`                           | Nothing was accepted: these are the changes after the revision the commit was made at. The copy applies them, moves its own changes past them (`move`), and commits again.                                       |
| `{ folded: true }`                     | Nothing was accepted, and the changes after that revision were folded away. The copy opens the workbook again.                                                                                                   |
| `{ refused: { part, code, message } }` | The change does not apply on top of the log. `part` is the index of the part that failed.                                                                                                                        |

## Moving own changes

`openWorkbook({ backend, id, author, move?, presence?, links? })` in `@usual-office/session`
opens a workbook on a backend. A copy that was behind gets the others' changes and applies its
own again on top. Without `move`, it applies them unchanged: last writer wins, part by part.
With `move`, the host decides how to move its own changes past the others':

```ts
type MoveOwn = (holder: ChangeHolder, own: Change[], past: Change[]) => Moved[];
```

## A device's copy of a log elsewhere

A backend on a server is a `RemoteBackend`: its `open` answers an `Upstream`, which is a log that
also gives the whole workbook at once (`snapshot()`) and can start from a workbook a device
already has (`seed(snapshot)`). `withLocalCache(remote, indexedDbBackend({ name }))` keeps a copy
of each log on the device. Edits are kept there first and committed to the remote log; changes
the remote accepts are followed into the copy. The embed takes such a backend as
`storage: { remote }`.
