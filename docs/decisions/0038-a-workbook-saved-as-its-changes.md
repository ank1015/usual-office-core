# A workbook saved as its changes

Decision 0037 made every edit a change any copy can apply. This decision makes the app keep a
workbook that way: each tab's edits are committed to one ordered list of the workbook's
changes, and every open copy follows that list. The app reaches the list through an interface,
so the hosted version can put a server behind it (a Durable Object per workbook) without
changing the app. The specification is `spec/changes/changes.md`, under "The log".

- **One log per workbook.** Every edit in any tab (a document, the grids, a canvas or HTML tab,
  the tabs themselves) is committed as one change to the workbook's log and numbered: its
  revision. A workbook at revision `r` is what changes 1 to `r` make. This replaces each tab
  kind's own way of saving: a document's whole content, the grids' queue of edits, a canvas's
  saves and the fields of each tab's record.
- **The order is the backend's.** The app works through a `Backend`: it lists, creates and
  deletes workbooks, opens one at a revision, commits a change on top of a revision, tells of
  the changes others commit and keeps the workbook's assets. The local backend keeps the log in
  IndexedDB and tells the device's other browser tabs by `BroadcastChannel`. The types are in
  `@usual-office/core/backend`, so the closed repository brings its own backend.
- **A change is accepted only on top.** The local backend accepts a change made at the latest
  revision and no other. A tab that was behind is given what it missed: it takes back its own
  changes not yet accepted, applies the others', applies its own again unchanged and commits
  them again. One that no longer applies is dropped, and the tab says so. Nothing is moved past
  anything (transform stays closed, decision 0037).
- **Tabs follow by changes.** A browser tab applies each change the others commit to its own
  engines, in order. Nothing reloads a whole document or workbook because another tab saved.
- **Content is kept at a revision, and the changes after it.** The store keeps each engine's
  content at some revision and the changes after it; from time to time it folds those changes
  into the content. Opening reads the content and applies the changes after it. Version history
  keeps content as it was, as it does now.
- **The tabs are the book model's.** Names, order, groups, colours and hidden state are kept in
  one record of the workbook, the book model's JSON (CHANGE-BOOK-001), and changed only by book
  parts. A workbook saved before this opens with its book worked out from its tab records.
- **Others' changes are applied as accepted.** A change is checked under its author's access
  (which protected ranges they unlocked) when it is made. A copy applies another author's
  accepted change with an access that allows everything, or a tab that unlocked less would
  refuse what the log already holds.
- **A change is kept until it is accepted.** Each page writes its changes not yet accepted to
  `localStorage` as it makes them, and the next page to open the workbook commits those a closed
  page left. A commit the store fails to save waits and goes with the next change.
- **Assets are a store of their own.** Picture and canvas bytes are put and read by their
  SHA-256 through the backend's asset store, never through a tab's content.
- **The engine can be built smaller.** The wasm crate's import and export of Word and Excel
  files can be left out by the `files` Cargo feature, for a copy that only applies changes.

Considered and rejected:

- Keeping each tab kind's saves and writing the log beside them. Two records of the same edit
  can disagree, and a server needs only the log.
- Tabs on one device sending each other whole content, as they do now. It is slow for a large
  workbook, it loses the other tab's edits in flight, and a server cannot work with it.
- A log per tab. One change can span tabs: adding a sheet tab changes the book and the grids
  (CHANGE-BOOK-004).
- Moving a change past the others in the local backend. That is transform, which stays closed.
- Running `wasm-opt` on the release engine. Its smallest output is 9% smaller but 1.7% smaller
  compressed, which is what is downloaded, and it adds over a minute to every release build.
