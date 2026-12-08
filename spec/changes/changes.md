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
- `parts`: one or more, applied in order. A part is one of:
  - `{ kind: 'book', ops }`: the workbook's structure (CHANGE-BOOK-002);
  - `{ kind: 'document', tab, ops }`: a document tab's operations;
  - `{ kind: 'sheets', ops }`: the workbook's grids (one spreadsheet engine for every sheet tab);
  - `{ kind: 'canvas', tab, ops, ifRevision? }`: a canvas or HTML tab's operations.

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
`Europe/Berlin`) and its tabs in order. A tab is `{ id, kind, name, group?, color?, hidden? }`,
`kind` `document`, `sheet`, `canvas` or `html`. A sheet tab also names its grid sheet (`sheet`).
A group is `{ id, name }`.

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
- The workbook keeps at least one tab, and at least one tab that is not hidden. A hidden tab is a
  sheet tab.

### CHANGE-BOOK-004: Tabs and their content in one change

The grids keep their sheets' names, order, colours and hidden state too, for formulas and
`.xlsx`. A change that adds, removes, renames, moves, colours or hides a sheet tab carries the
grid operation as well, in a `sheets` part of the same change. After the whole change, each
grid sheet has exactly one tab, and each sheet tab has its grid sheet's name, colour and hidden
state, the sheet tabs in the grid sheets' order; otherwise the change is refused. A document, canvas or HTML tab added by a change is created by that change with the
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
workbook never carries access.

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
assets are. Deleting a tab deletes the bytes no other tab of the workbook names. The engine keeps the bytes it was given beside the content it opened; a document's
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
