# Changes

A workbook is edited as a list of changes (decision 0037). Any copy that applies the same
changes in the same order ends the same. The engine says what a change is and applies it. Who
puts changes in order, and how a change is moved past another made at the same time, is outside
the open core.

## The envelope

### CHANGE-ENV-001: A change

A change is `{ id, author, time, parts }`:

- `id`: a string of 1 to 64 characters, unique to the change. Devices use a random UUID.
- `author`: `{ id, kind, name }`, `kind` `person` or `agent` (the canvas engine's author, now
  shared by every engine).
- `time`: `{ unixMs, utcOffsetMinutes }`: when the change was made, and the workbook timezone's
  offset from UTC at that instant (CHANGE-SAME-001). `unixMs` is a whole number of milliseconds
  at or after 0; the offset is a whole number of minutes from −840 to 840.
- `parts`: one or more, applied in order. A part is `{ kind, tab?, ops, ifRevision? }`: `kind`
  names the engine (1 to 64 characters), `ops` is an array of that engine's operations, and
  `ifRevision` the revisions the author read, by object, for an engine that refuses a stale
  change. `tab` names the tab for an engine that backs one tab, and is absent for the book and
  for an engine that backs every tab of its kind (decision 0041). The kinds a copy applies are
  the engines it holds; a part of a kind it holds no engine for is refused. The built-in ones:
  - `{ kind: 'book', ops }`: the workbook's structure (CHANGE-BOOK-002);
  - `{ kind: 'document', tab, ops }`: a document tab's operations;
  - `{ kind: 'sheets', ops }`: the workbook's grids (one spreadsheet engine for every sheet tab);
  - `{ kind: 'canvas', tab, ops, ifRevision? }`: a canvas or HTML tab's operations;
  - `{ kind: 'slides', tab, ops, ifRevision? }`: a slides tab's operations.

### CHANGE-ENV-002: All or none

A change's parts are applied in order. If any part is refused, every part applied before it is
reversed and the workbook is as it was, but for a canvas's history (CHANGE-ENV-003). The
refusal names the part and gives its engine's error.

### CHANGE-ENV-003: The reverse

Applying a change returns its reverse: a change whose parts are each part's reverse, in the
opposite order, with the same author and time and the ID `<id>:undo`. Applying the reverse
leaves the workbook exactly as it was before the change, except that the grids keep the
reverse's ID as their latest change (CHANGE-SAME-002). When a part is refused, the parts
before it are reversed under the grids' previous latest change, so they keep the one they had.
A canvas or HTML tab keeps its history across a reverse, as for any batch: its revisions keep
counting, its last update is the reverse's time and author, and a replaced element keeps a
version (CANVAS-AGENT-001, CANVAS-AGENT-003, CANVAS-MODEL-018). Every copy keeps the same.
Reversing the reverse gives the change's effect again.

The grids check a reverse as any change, by what it puts back and the author's access, never
by what a copy remembers: every copy accepts or refuses it alike. On a protected sheet its
author has not unlocked, each part it puts back is allowed as the operations that change it are
(SHEETS-PROTECT-001): inputs into cells that can receive input, formats with Format cells but
never Locked or Hidden, row heights with Format rows, and so on. A part they may not change is
allowed when it differs from the sheet's only in references: a formula's cell and range
references, sheet qualifiers, structured references, data links and the `#REF!` one became; and
a chart's, pivot table's or list validation's source, or a source lost with its sheet. That is
what renaming, moving or removing what the sheet refers to does there, which anyone may do.
Putting back the workbook's structure protection needs its password, as Protect Workbook does. So
an undo of such a change is accepted, and an undo that moves the sheet's locked cells (rows
inserted on it) is refused until its author unlocks the sheet.

### CHANGE-ENV-004: Text form

A change is written as JSON, its fields in camelCase. Every engine's operations keep their own
JSON form inside their part. The form is versioned with the engine (`engineVersion`): a copy
refuses a change whose engine is newer than its own.

## The workbook's structure

### CHANGE-BOOK-001: What it keeps

The book model keeps the workbook's `id`, `name`, `timezone` (an IANA name, for example
`Europe/Berlin`) and its tabs in order. A tab is
`{ id, kind, name, group?, color?, hidden?, part? }`. `kind` is open: the built-in kinds are
`document`, `sheet`, `canvas`, `html` and `slides`, and a host with an engine of its own adds
its kinds. A tab of an engine that backs every tab of its kind names the part of that engine it
shows (`part`): a sheet tab names its grid sheet. A group is `{ id, name }`.

### CHANGE-BOOK-002: Its operations

- `renameBook { name }`, `setTimezone { timezone }`.
- `addTab { tab, at }`: adds a tab at position `at` (0 to the number of tabs).
- `removeTab { id }`.
- `renameTab { id, name }`.
- `moveTab { id, to }`: moves a tab to position `to`.
- `setTabColor { id, color }` (`null` for none).
- `setTabHidden { id, hidden }`.
- `setTabGroup { id, group }` (`null` for none). The tab stays where it is: a change that puts it
  after the group's last tab moves it with `moveTab` too.
- `renameGroup { id, name }`.

Each operation's reverse is an operation of this list: `removeTab`'s is `addTab` with the tab
where it was. The rules (CHANGE-BOOK-003) are checked after a part's last operation, so a part
may move a group's tabs one at a time.

### CHANGE-BOOK-003: Its rules

The book model refuses an operation that would break one of these:

- Tab names are unique ignoring case. A sheet tab's name follows SHEETS-TABS-004.
- Group names are not empty and unique ignoring case. A group's tabs are next to each other.
  A group with no tabs is gone.
- The workbook keeps at least one tab, and at least one tab that is not hidden. A hidden tab is
  one that names a part, as a sheet tab does. Two tabs of a kind do not name the same part.

### CHANGE-BOOK-004: Tabs and their content in one change

The grids keep their sheets' names, order, colours and hidden state too, for formulas and
`.xlsx`. A change that adds, removes, renames, moves, colours or hides a sheet tab carries the
grid operation as well, in a `sheets` part of the same change. After the whole change, each
grid sheet has exactly one tab, and each sheet tab has its grid sheet's name, colour and hidden
state, the sheet tabs in the grid sheets' order; otherwise the change is refused. The same holds
for any engine that backs every tab of its kinds: its parts and their tabs. A document, canvas or HTML tab added by a change is created by that change with the
content its part gives; a removed tab's content is kept in the reverse.

## The same on every copy

### CHANGE-SAME-001: Time

A sheet's formulas are worked out at the time of the change that made them: `TODAY()`, `NOW()`,
a date typed without a year and the like use the change's `time`. The author's device works out
`utcOffsetMinutes` from the workbook's timezone, not its own. A new workbook's timezone is the
creating device's. Between changes, a device may work out volatile formulas again for its own
view (at midnight, for example); that changes no copy's content.

### CHANGE-SAME-002: Random numbers

`RAND()`, `RANDBETWEEN()` and `RANDARRAY()` start from the ID of the latest change applied to
the sheets, which the grids keep and save. Two copies that applied the same changes show the
same numbers, whatever was recalculated on either before.

### CHANGE-SAME-003: Access

Which protected sheets and ranges are unlocked (by their password) belongs to whoever applies
the change, not to the workbook. The grids keep no unlock state of their own: the holder of a
workbook keeps one access per author and gives it with each change. Saving and loading a
workbook never carries access. Another author's accepted change is applied with an access that
allows every operation: it was checked under its author's access when it was made, and a copy
that has unlocked less applies it all the same (CHANGE-LOG-003).

### CHANGE-SAME-004: Checked by

Random changes of every kind, made on one copy, are applied to a second copy from its saved
form. The two copies' saved forms are byte for byte the same after each change, and so are both
after applying every reverse.

### CHANGE-SAME-005: Manual calculation

In manual calculation a formula's answer waits for Calculate. The grids' saved form keeps what
each formula shows, and a copy opened from it shows the same, stale answers included, until a
change calculates. Calculate has no reverse, as in Excel: undoing a change that calculated
leaves the answers it worked out.

## IDs

### CHANGE-ID-001: What a change creates

Every ID a change creates (a tab, paragraph, comment, bookmark, sheet, chart, picture, frame,
element and the like) is either given in its operations or worked out from the change's ID.
Two changes made at the same time on two copies never create the same ID. An HTML element's
ID (`e…`) is worked out from the change's ID and is the same on every copy that applies it:
the elements a change creates in a frame take, in tree order, the ids `e<2³¹ + (h + k) mod 2³¹>`
for k = 0, 1, …, passing any an element of the frame has, where `h` (below 2³¹) is a hash of the
change's and the frame's IDs; a stream's elements take them so from the change that began it.
The frame's counter (CANVAS-EL-005) gives only ids below `e2147483648`, to batches with no
change, and a stored id from `e2147483648` up counts as issued whatever the counter.

## Operations on one thing

### CHANGE-OP-001: Bookmarks

`setBookmarks`, which set every bookmark of a document at once, is replaced by `addBookmark
{ bookmark, at? }`, `removeBookmark { id }`, `renameBookmark { id, name }` and the existing
`setBookmarkRange`. A file saved with the old operation in its history still loads.

### CHANGE-OP-002: Comments

Undoing a comment edit (add, reply, edit, delete, resolve) puts back only the threads it
changed: `restoreThread { thread, at, value }` puts one thread back at `at` among the threads,
or removes it when `value` is `null`. `restoreComments`, which set them all, still loads; a
reverse uses it only when an edit changed the order of the threads it kept.

### CHANGE-OP-003: Whole objects

A header or footer (`setDocPart`), a chart, a picture and a canvas component are replaced
whole: when two changes set the same one, the later in the order wins.

## Pictures

### CHANGE-ASSET-001: Kept apart

A picture in a document or a sheet is kept as `{ asset, format }`, `asset` the lowercase hex
SHA-256 of its bytes. So are a document picture's original (before it was cropped or turned)
and the parts an embedded object holds, with their content type in place of a format. The
bytes are kept once per workbook, outside the content, as hidden records beside it, as canvas
assets are (CHANGE-ASSET-003). Deleting a tab deletes the bytes that no other tab of the
workbook, none of its versions and no change still in its log names. The engine keeps the bytes it was given beside the content it opened; a document's
or workbook's JSON names them, and may be written with them too, under `assets`, each asset ID
with its bytes as base64, for a copy with nowhere else to find them. Bytes written so that are
not the asset their ID names are refused.

An operation that inserts a picture carries only its asset; the bytes are added first, checked
against the picture's format and at most 4 MB. An operation naming an asset whose bytes were
not added is refused, and so is one that carries the bytes themselves. A file may name an
asset whose bytes come after it: it opens, and the picture shows once they come.

### CHANGE-ASSET-002: Files

`.docx` and `.xlsx` export read the bytes from the store. A document without the bytes of a
picture it names is not exported; a workbook leaves such a picture out and says so. Import
adds each picture's bytes and refers to them. A workbook file (`.uoffice`, DOCS-BOOK-010)
carries every asset its tabs use, once, under `assets` as above. A document or sheet saved
before this change, with its bytes inline, loads with its pictures moved to the store.

### CHANGE-ASSET-003: Canvas assets

A canvas or HTML tab's asset (a picture, a font, a link's cached picture) has an ID of its own
in the canvas; its bytes are kept in the workbook's asset store by their asset ID, as a
picture's are. A change's `addAsset` and `refreshLink` operations carry `{ "asset": <asset ID> }`
in place of the bytes: the bytes are added to the page first, and an operation naming bytes
that were not added is refused. A canvas's content is written without its assets' bytes, with a
list giving each asset's ID in the canvas and its bytes' asset ID. The records an earlier
version kept for each canvas asset (`<tab>/canvas-asset/<id>`) are read for an asset the list
does not name, and deleted when the tab's content is next folded with a list.

## The log

A workbook is kept as its changes, in order (decision 0038). The app reaches them through a
backend: on the device, the local backend; in the hosted version, the closed repository's.

### CHANGE-LOG-001: Revisions

Each change a backend accepts gets the workbook's next revision: 1, 2, 3 and on. A workbook at
revision `r` is what applying changes 1 to `r`, in order, to the workbook at revision 0
makes. A workbook is created at revision 0 with its book and content (a new workbook's first
tab, or a file it was imported from). Two copies at the same revision are the same
(CHANGE-SAME-004).

### CHANGE-LOG-002: Commit

A tab commits a change with the revision it was made at. The local backend accepts it only if
that revision is the latest, and saves it before answering (IndexedDB's strict durability); it
answers with the change's revision. Otherwise it accepts nothing and answers with the changes
after the given revision. A backend may instead accept a change made at an earlier revision and
answer with the change as it put it in the order; the local backend never does.

A commit may carry what the app shows of it (its entries in a tab's history). That is not part
of the change, and no engine reads it. A change that adds a document, canvas or HTML tab
carries the new tab's first content beside it, kept with the change in the log
(CHANGE-BOOK-004); a canvas's with its asset list (CHANGE-ASSET-003).

Each edit of a document tab is one change with a `document` part: the operations the editor
applied. Each batch a canvas or HTML tab's session applies is one change with a `canvas` part,
applied under the change's ID, author and time; so is a link's update the tab makes by itself
while it is edited, with no undo step. One made in Viewing is shown and not saved
(LINK-RESOLVE-003, CHANGE-LOG-006).

### CHANGE-LOG-003: Behind

A tab whose commit is answered with others' changes takes back its own changes not yet
accepted (their reverses, newest first), applies the others' in order, then applies its own
again, unchanged, and commits them again. An own change that is refused there is dropped: the
tab's undo forgets what it could put back, and the tab says that a workbook change conflicted
with the edit. The others' changes are never refused: they were accepted on the same content,
under their authors' access (CHANGE-SAME-003).

A copy may be given a function that moves its own changes past the others' before they are
applied again (a closed repository's; the core has none). It is asked once per catch-up, with
the engines as both sides started from, the own changes not yet accepted (any already among the
others' left out) and the others' in order. It answers what each own change became. A moved
change is applied, and committed, in place of the own one. A change with nothing left is let go
without a message, and a refused one is dropped as above. When the function throws, the own
changes are applied unchanged. It reads each engine's state from the engine: the book's JSON,
and each tab's file with its assets' bytes (`toJsonWithAssets`), the grids' included.

A canvas part's `ifRevision` is checked where its change is made, not when an accepted change is
applied: a frame's revision counts every batch applied to it on that page, a taken-back one too.
The app's canvas changes carry none; a gesture's frames are checked as the session applies it
(CANVAS-AGENT-004), and an own change applied again over others' is not checked again.

### CHANGE-LOG-004: Following

Every open copy of a workbook on the device applies each accepted change once, in order, to its
book and to the engines it has open, and shows the result without reopening: two pages editing
different paragraphs of a document, or different frames of a canvas, keep both edits, and
Show Changes lists the other page's entries as they come. An engine opened
later starts from its content at some revision and is given its parts of the changes after it,
then the page's own changes not yet accepted. A copy that missed changes (its
page was asleep) reads the changes after its revision when it wakes. Changes that come
together (one commit, or what a device missed) are applied together, and the copy's own changes
not yet accepted are moved past all of them at once (CHANGE-LOG-003), not once for each. A copy
whose revision was folded away (CHANGE-LOG-006) opens the workbook again.

### CHANGE-LOG-005: Undo

Undo and redo commit a new change, with a new ID, whose parts are the reverse's
(CHANGE-ENV-003). Each tab undoes its own changes only. Undo after another tab's change applies
the reverse on top of it, and is dropped as in CHANGE-LOG-003 if refused. A canvas step of
several batches is undone as one change, with a part for each batch. When an own change is
applied again over others' with another reverse, the tab's undo forgets what it could put back.

### CHANGE-LOG-006: Folding

The store keeps each engine's content at a revision and the changes after it. It may fold
changes into the content at any time; opening applies the changes after the content's revision.
Content opened from a fold is the same as content opened from the changes it folded. Version
history (a tab's saved versions) keeps content as it was, as before.

The book is folded with each change the backend accepts. The grids are folded into their record
after an accepted change paints, or, for a workbook whose content takes over 100 ms to make,
after a pause of ten times that (between 1 and 5 seconds), and at once when the page is hidden
or the workbook closes. A fold keeps a grids version when the latest is five minutes old, and
Save a version folds first. Show Changes' entries for a sheet are kept with their change in the
log and folded into the grids' record with it.

A document, canvas or HTML tab's content is folded into its record after an accepted change
paints, and at once when the page is hidden or the tab closes; a document's with its Show
Changes entries (the latest 200), a canvas's with its asset list (CHANGE-ASSET-003). A tab
opened from a record behind the log is folded once. A tab changed with no editor open on the
page (a kept change, a library's update) is opened for the change and folded once it is
accepted. A link's update a tab shows in Viewing is not in the log: the page takes it back
before it applies anything of the log to the tab and applies it again after, dropping it if it
no longer applies; it is never folded, and leaving Viewing commits what is shown as one change,
with no undo step and no Show Changes entry.

A change stays in the log for 10 minutes after the content of every engine it touches has
folded it, for pages asleep. Only a run of the oldest changes is let go, so the log has no gap;
each engine's content is then at the last change let go.

### CHANGE-LOG-007: Saved

A tab shows "Saved to this device" when every change it made has been accepted, and "Saving…"
until then. A change is accepted before the page can lose it: a page closed before its commit is
answered either saved it or reopens without it, or kept it as in CHANGE-LOG-011.

### CHANGE-LOG-008: The book

The workbook's book model (CHANGE-BOOK-001) is one record of the workbook, changed only by
book parts. Renaming, moving, grouping, colouring, hiding, adding, duplicating and deleting
tabs, and renaming the workbook, are book parts, with the grids' operations in the same change
for sheet tabs (CHANGE-BOOK-004).

### CHANGE-LOG-009: Workbooks saved before

A workbook saved before the log opens at revision 0: its book is worked out from its tab
records (their names, order, groups, colours and hidden state) and its content is each tab's
as saved. Edits queued for its grids and not yet folded are applied first, once, and the queue
is not written again. Nothing it showed before changes.

A workbook whose documents, canvases and HTML tabs an earlier version saved whole, beside the
log, opens with their content current at its latest revision: what that version last wrote is
taken as it is, once. A book record made again from the tab records while changes are still in
the log starts at the last of them, with every engine's content current there.

### CHANGE-LOG-010: An answer lost

A tab whose commit was accepted, but whose answer it never got, finds its own change among the
others' when it commits again. It takes that change as accepted and does not apply it twice.

### CHANGE-LOG-011: Kept until accepted

Until it is accepted, each change a page makes is also kept in the browser's `localStorage`
(`usual-office-changes/1/<workbook>/<page>/<order>`), which is written before the edit returns.
Each page holds a Web Lock (`usual-office-page/<page>`) while it lives. A page that opens the
workbook commits, in order and as its own, the kept changes of pages no longer open: one
already accepted (CHANGE-LOG-010), or that no longer applies, is let go. It does so before it
shows a document, so the document opens with them. A change too large for
`localStorage` is kept only by the page.

### CHANGE-LOG-012: A failed commit

When the store fails to save a commit, the tab shows "Not saved" and the change waits. It is
committed again, before it, with the next change; the tab then shows "Saved to this device".
A workbook rename that failed is saved by the next change, or by entering the name again.

### CHANGE-LOG-013: Tab records

The local backend keeps each tab's record, which Home, links and lists read, as the book has
it: its name, order, group, colour and hidden state, written in the same transaction as each
accepted change. Opening a workbook writes them again from the book, for any a page of an
earlier version wrote since. Deleting a workbook deletes its records and log and leaves its
book record marked deleted, so that a record a closing page writes later is deleted again.
Reading a tab's content other than through its editor (exporting, copying, duplicating, a
link's source, a library) reads its record, or the grids' for a sheet tab, with the log's
changes after it applied.

## The backend

### CHANGE-BACKEND-001: What it does

A backend lists the workbooks, creates one at revision 0, and deletes one. It opens a
workbook: its book at a revision and the changes after it, and each engine's content, when
asked, at the revision it is at (a canvas's with its asset list, CHANGE-ASSET-003). It commits
changes (CHANGE-LOG-002), tells each open copy of the changes it accepts, says which of
given change IDs it has accepted (CHANGE-LOG-011), and keeps the workbook's assets
(CHANGE-BACKEND-002). Its types are exported from
`@usual-office/core/backend`. The app reaches the store only through it.

### CHANGE-BACKEND-002: Assets

A workbook's asset store puts bytes and answers their asset ID (CHANGE-ASSET-001), reads the
bytes of an ID, and says which IDs it has. Picture and canvas assets are both kept there, a
canvas's named by its asset list (CHANGE-ASSET-003). The store deletes what nothing of the
workbook names, as in CHANGE-ASSET-001.

### CHANGE-BACKEND-003: A log elsewhere

A host opens its workbooks through a backend (`@usual-office/session`). The open app keeps
them on the device (`indexedDbBackend`) and moves nothing. A hosted build starts the app over a
copy kept on the device of a log elsewhere (`withLocalCache(remote, indexedDbBackend(...))`),
and gives the function that moves own changes (CHANGE-LOG-003). The other log is an upstream: a
workbook's log that also gives its snapshot and can be seeded. With one, the device's log is a
copy of the upstream's:

- **Opening:** a workbook the device lacks is written from the upstream's snapshot (its latest
  revision, the book at a revision, each engine's content at its own, and the changes after
  the earliest). One the device has gets the changes after its revision. One the upstream
  lacks starts the upstream's log from the device's copy. When the upstream no longer has the
  changes the device needs, its snapshot replaces the device's copy.
- **Committing:** a commit goes to the upstream, and its answer is the commit's. What the
  upstream accepts is kept in the device's log under the upstream's revisions, and so are the
  others' changes it answers with.
- **Following:** every change the upstream accepts is kept in the device's log as it comes, and
  the device's pages are told as for a local commit. Changes the upstream tells together are
  kept in one write and told together. A gap is filled from the upstream first.
- **Assets:** the bytes a change or a snapshot names go to the upstream before the commit.
  Bytes the device lacks are read from the upstream in the background once what names them is
  kept, so nothing waits for them, a few at a time; content opened before they come reads
  those it names first. A canvas or HTML tab's editor opens before its videos' bytes come,
  with them loading (CANVAS-MODEL-002), and shows each once its bytes come.

Folding stays the device's: it folds its own copy, and the upstream keeps its own.
