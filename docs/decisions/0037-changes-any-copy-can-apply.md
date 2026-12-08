# Changes any copy can apply

A workbook is edited as a list of changes. Applied in the same order, the same changes leave
every copy of the workbook the same: two tabs on one device today, a browser and the server's
copy later. The core engine stays local and open (decision 0001). The order, moving one change
past another (transform and rebase), rooms and presence stay in the closed repository. They are
built on what this decision adds to the engine. The specification is `spec/changes/changes.md`.

- **One envelope for every tab.** A change is `{ id, author, time, parts }`. Each part is one
  engine's operations: the workbook's structure (`book`), a document, the sheets, or a canvas or
  HTML tab. The parts of a change are applied in order, all or none, and the change's reverse is
  an envelope too.
- **The workbook's structure is an engine model.** Tabs, their order, names, groups, colours and
  hidden state, the workbook's name and its timezone are kept by a small Rust model with
  operations, as the engines keep their content. The rules (unique tab names, a sheet tab's name
  matching its grid sheet, groups kept together, one tab always shown) are checked once, in
  Rust, on the device and on the server alike.
- **Nothing a change does depends on the copy applying it.** Formulas get their time from the
  change: its instant and the workbook timezone's offset at that instant. Random numbers start
  from the change's ID. Which protected sheets and ranges are unlocked belongs to the person
  applying the change, not to the file.
- **A change names what it creates.** Every ID a change creates is either supplied in its
  operations or worked out from the change's ID, so two changes made at the same time on two
  copies never create the same one.
- **An operation names one thing.** An operation that sets a whole list (all bookmarks, all
  comments) is replaced by operations on one item, so two people's edits to different items both
  stay. A header, footer, chart or picture is still replaced whole: the later change wins.
- **Pictures are kept apart from the content.** Documents and sheets refer to an image by the
  SHA-256 of its bytes, as canvas tabs do. The bytes are kept once, outside the content. A
  workbook file (`.uoffice`) still carries them.

Considered and rejected:

- Transform and rebase in the open core, so two tabs on one device could edit at the same time
  without reloading. It would make the collaboration engine open source. Tabs on one device send
  each other changes instead of whole snapshots; when two tabs' changes cross, the later tab
  takes the order's copy again.
- Each tab's engine keeping its own clock and random state. Two copies would work out `TODAY()`
  and `RAND()` differently and never agree.
- Counters for new IDs (`e1`, `e2`). Two copies take the same next number.
- Image bytes inside the content. One picture can pass the server's row size, and every save
  would rewrite it.
