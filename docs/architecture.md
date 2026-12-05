# Local document editing

Home creates a blank document or reads a Word file through `@usual-office/core`. It writes the native snapshot to IndexedDB and opens `#/doc/<id>`. Opening a file reads its snapshot into a new wasm `Document` handle. The browser frees the handle when the editor closes.

Typing, ribbon commands, comments and review actions produce `Op` values. The editor submits an ordered batch to Rust. Rust validates and applies the batch atomically and returns its reverse in undo order. Undo and redo apply those reverse operations through the same engine. The editor groups typing and retains up to 100 undo steps for the open session.

## Files and storage

Native JSON has a top-level `version` of 1, a `doc` object and an optional `comments` array. The document contains page settings, ordered body blocks, header and footer paragraphs and notes. Paragraph runs hold formatting, revision marks and inline objects. Comment threads anchor to paragraph IDs and UTF-16 offsets. Default-valued and empty fields may be omitted. `Document.fromJson` validates the file, and `toJson` writes it.

The IndexedDB database `usual-office-documents` is version 1. Its `documents` store keys each file by an ID. Each record holds its title, creation, last-edit and last-open times, native JSON and up to 100 local change descriptions. A save writes the snapshot and change descriptions in one transaction. Document IDs in home URLs belong to that browser.

Word import decodes the zipped Office Open XML parts into the document model and reports unsupported content. Word export serializes the document and its comments as a `.docx` with the local file title. PDF export uses the browser's print dialog and the paginated print view.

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
