# Data links

A file can show data that lives in another file: text from a document, and later a cell, a range or
a table from a workbook. Every file kind uses the same link, so a builder learns one way to get data
from any other file. The specification is `spec/links/links.md`.

- **A link points at an anchor, not a position.** Making a link creates a stable anchor in the
  source (a hidden bookmark around text, a hidden name around cells) and records its ID, so the link
  follows the data through edits. A typed address (`[Budget]Summary!B4:D20`) is also accepted and
  behaves as Excel's external references do.
- **One reference shape:** `{ file, part?, at, shown }`. `file` is the file's ID, `part` a sheet,
  document or other part where the kind has parts, `at` the anchor or the kind's own address, and
  `shown` the text form as last displayed. Since workbooks (decision 0033), `file` is the workbook
  and `part` the document, and links resolve only within one workbook.
- **Three kinds of value:** `text`, `value` (one number, string, boolean or date) and `table`.
  A source produces one of them, and a consumer shows it in a fitting form: inline, as a block, or
  in a cell.
- **The consumer keeps the last value.** A file opens, prints and exports with the values it last
  saw, offline and without access to the source. A link that cannot be resolved keeps that value
  and says why: missing file, missing address, no access, wrong kind, or a cycle.
- **Links are read-only.** Data flows from the source to the consumer only. There is no query
  language. Changing the data means editing the source.
- **Updates are live where they are seen.** Links on the visible pages of an open file watch their
  sources and update when a source is saved. Other links update when they come into view or when
  someone chooses Update. Word's Links dialog names are used for managing them.
- **Resolving is part of the open core.** The engine computes a value from a file and an anchor.
  The app's local resolver (`get`, `watch`, `list`, `anchor`) serves the files in this browser. A
  resolver for shared files in the cloud is closed, behind the same interface.

Considered and rejected: copying values with no link (they go stale silently), linking by position
(it breaks on the first inserted row or paragraph), and live queries (they need a language, a
security model and a server; they can come later on top of the same reference).
