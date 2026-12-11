# Local document editing

Home creates a blank document or reads a Word file through `@usual-office/core`. It writes the native snapshot to IndexedDB and opens `#/doc/<id>`. Opening a file reads its snapshot into a new wasm `Document` handle. The browser frees the handle when the editor closes.

Typing, ribbon commands, comments and review actions produce `Op` values. The editor submits an ordered batch to Rust. Rust validates and applies the batch atomically and returns its reverse in undo order. Undo and redo apply those reverse operations through the same engine. The editor groups typing and retains up to 100 undo steps for the open session.

## The engine and app boundary

Opening the editor reads the resolved document and comments once. The wasm handle keeps that projection. Each successful operation batch returns its reverse and a change record computed against the previous resolved view. Body blocks, margin paragraphs, notes and comment threads use stable IDs. A change carries the new values at their final indices and, when order changes, one splice with the replacement IDs. Changes to page settings, bookmarks and styles carry the affected fields. Clearing an optional field removes it from the mirror. Rust resolves list labels, references, TOC entries and review marks before comparing views, so changes can reach beyond the operation's target. A batch that only inserts or deletes text and keeps every inline object changes no derived value except the TOC entry of a listed heading. Such a batch replaces the edited paragraphs' runs in their entries of the previous view, without resolving or comparing the whole document. A listed heading, an authored TOC, a caption or a text box in the paragraph takes the full comparison. Debug builds check every patched view against a fresh one.

The TypeScript wrapper patches the editor's mirror synchronously and shares unchanged objects with the previous revision. Consumers treat the mirror as read-only. Undo, redo and automatic link updates use the same batch path. A future network caller can submit an ordered batch through this interface. Independent callers can still request a fresh full view.

## Files and storage

Native JSON has a top-level `version` of 1, a `doc` object and an optional `comments` array. The document contains page settings, ordered body blocks, header and footer paragraphs and notes. Paragraph runs hold formatting, revision marks and inline objects. Comment threads anchor to paragraph IDs and UTF-16 offsets. Default-valued and empty fields may be omitted. `Document.fromJson` validates the file, and `toJson` writes it.

The IndexedDB database `usual-office-documents` is version 1. Its `documents` store keys each file by an ID. Each record holds its title, creation, last-edit and last-open times, native JSON and up to 100 local change descriptions. An edit is saved once its frame has painted (or after 100 ms in a hidden tab), with at most one content write in flight: edits made while it is written share the next snapshot and IndexedDB transaction, including all their history entries. Hiding the page, leaving the editor and explicit Save flush pending edits immediately. A page being hidden or closed may not run a read's callback, so it writes the whole record without reading it first: the record as the tab last read or wrote it, with the latest content and history, committed before the lifecycle event returns. Save notices from other tabs carry renames and deletes, which the tab applies to that record at once before reading it again. A closing write's notice says which name it wrote; a tab that renamed or deleted the file in the last ten seconds and sees an older name, or any closing write of a file it deleted, writes its change again, so a closing write that lands just after a rename or delete elsewhere does not undo it. Document IDs in home URLs belong to that browser.

Word import decodes the zipped Office Open XML parts into the document model and reports unsupported content. Word export runs in a worker. It opens the latest native checkpoint, replays any operations captured between that checkpoint and the download click, and transfers the Word bytes back to the browser. PDF export uses the browser's print dialog and the paginated print view.

## Running offline

Vite builds the app and bundles the WebAssembly engine. The production service worker precaches the shell, editor, fonts, icons and engine. Edits and saves use local memory and IndexedDB.

Calibri uses bundled Carlito where Calibri is unavailable. The Google Fonts catalogue is a
separate chunk that the editor imports when the picker opens or a document uses an unbundled
family. The Google Fonts module is the app's only third-party network integration. It requests
CSS from `fonts.googleapis.com` and WOFF2 files from `fonts.gstatic.com` without credentials,
a referrer, or document content. It saves both in a versioned Cache Storage cache and registers
the faces with the browser. Registration invalidates the editor's cached line measurements.
File › Options controls new requests, and cached families work with downloads turned off.
Word export carries the family names and lets Word substitute when a family is unavailable.

## Spreadsheet engine

Each content engine is its own wasm module: `Sheets` owns every grid in one workbook,
including the dependency graph for cross-sheet formulas, beside `Document`, `Canvas` and
`Deck`. The engines have independent native files and operation types, and each handle has the
shape `EngineHandle` gives (`kind`, `applyPart`, `toJson`, `checkpoint`, `linkValue`, `free`).

Import the spreadsheet API and its generated types from `@usual-office/core/sheets`. First
await `load()` from `@usual-office/core`, naming the engines needed: in a browser it fetches
them, in Node it reads their files, and given `wasm` bytes it instantiates those. Each engine
loads once. Asset bytes are kept in an `AssetStore`: give the workbook's store to each handle
opened for it, or a handle has one of its own.

```ts
import { AssetStore, load } from '@usual-office/core';
import { Sheets, type Op } from '@usual-office/core/sheets';

await load({ engines: ['sheets'] });
const assets = new AssetStore(); // one per open workbook, shared by its tabs
using book = Sheets.create({ assets });
const [sheet] = book.sheets();
if (sheet) {
  const op: Op = { type: 'setCell', sheet: sheet.id, row: 0, col: 0, input: '=6*7' };
  const { reverse } = book.apply(op);
  const view = book.readRange(sheet.id, 'A1'); // view.rows[0][0].display is "42"
  const snapshot = book.toJson(); // without asset bytes: they stay in `assets`
  const redo = book.apply(reverse).reverse;
  book.apply(redo);
  using reopened = Sheets.fromJson(snapshot, { assets });
}
```

`apply` also accepts an array as one atomic edit. Its result contains the reverse operations
and changed regions. `applySummarized(ops, undo)` adds the local Show Changes summary.
Both accept a caller-supplied formula clock as the last argument and default to the local
time. Keep one undo stack for all sheet tabs in the workbook and apply each reverse batch in its returned order. `cells(id)` lists occupied
cells and spill results. The editor can query layout, formatting, merges and objects separately.
Use `free()` when the editor closes, or scope the handle with `using`.

Spreadsheet snapshots carry the format tag `usual-office/workbook` and version 1.
Decision 0034 describes the planned browser records for sheet tabs.
