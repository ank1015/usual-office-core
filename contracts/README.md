# Contracts

The public contracts of the engines and the workbook, versioned with the packages (see
[the vision](../docs/vision.md#public-contracts)). The schemas are JSON Schema, draft 2020-12.
Their `$ref`s between files are relative, so the folder is read as a whole.

| File                                                 | What it describes                                                                             | Kept by             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------- |
| `ops/{docs,sheets,canvas,slides}.op.schema.json`     | Each engine's operations                                                                      | Generated from Rust |
| `files/{docs,sheets,canvas,slides}.file.schema.json` | Each engine's native JSON file, as `JsonSnapshot::to_json` writes it and `from_json` reads it | Generated from Rust |
| `change.schema.json`                                 | The change envelope `{ id, author, time, parts }`; built-in parts' `ops` refer to `ops/`      | By hand             |
| `book.schema.json`                                   | The workbook's structure (the book) and its operations (`$defs/BookOp`)                       | By hand             |
| `uoffice.schema.json`                                | The `.uoffice` workbook file; each tab's content refers to `files/`                           | By hand             |
| `checkpoint.md`                                      | The binary checkpoint format (`UOCK`), byte by byte, and each engine's chunks                 | By hand             |
| `backend.md`                                         | The backend protocol: a workbook's log, commits and their answers, assets by SHA-256          | By hand, tested     |
| `presence.schema.json`                               | The presence state a copy publishes through the host's `PresenceChannel`                      | By hand, tested     |
| `extensions.md`                                      | The extension API, the built-ins a host may replace, chrome, modes and the `--uo-*` variables | By hand, tested     |
| `embed.md`                                           | The embed's options and handle, the element, the frame's messages and the files it serves     | By hand, tested     |

## Generated from Rust

`ops/` and `files/` are generated from the engines' Rust types by each engine's `schema` feature
(`usual_<engine>::schema::op()` and `schema::file()`), never edited by hand. The feature is on
only in the engine's own tests: no build that ships has `schemars`. Each engine's `schema` test
fails when a kept file no longer matches the types. After changing an operation or a type of the
native file, write the files again and format them:

```sh
UPDATE_SCHEMA=1 cargo test -p usual-docs --test schema   # or usual-sheets, usual-canvas, usual-slides
pnpm fix
```

Where a file is written by hand-written serialization (borrowed views, custom writers) the
schema is derived from the type that reads it, or from a schema-only type of the same shape in
the engine's `src/schema.rs`. A slides part's `PresentationML` and `DrawingML` elements are
strings of compact XML; the schema says they are strings, not what the XML holds.

## By hand

`change.schema.json`, `book.schema.json` and `uoffice.schema.json` describe the workbook layer as
phase 2 shapes it (a part is `{ kind, tab?, ops, ifRevision? }` with an open `kind`, and a tab
names the part of a shared engine it shows as `part`). They are kept by hand until the book's
Rust types settle; change them in the same pull request as the types or the `.uoffice` reader
and writer they describe. `checkpoint.md` is kept the same way, with `crates/base/src/bin.rs` and
each engine's `src/checkpoint.rs`. `backend.md`, `presence.schema.json`, `extensions.md` and
`embed.md` describe TypeScript interfaces: change them with the code they name
(`packages/core/src/backend.ts`, `packages/editor/src/selection.ts` and `presence/`,
`packages/editor/src/extensions/extension.ts` and `ui/tokens.css`, `packages/embed/src/`).

The tests in `test/` fail when one of these four and its code drift apart. They read the code
with the TypeScript compiler (`typescript/unstable/sync`), and each doc's tables, code spans and
code blocks. Each interface, member, option, attribute, message and variable a doc names must be
in the code, and each one the code has must be in the doc (`openWorkbook`'s options, which
`backend.md` names only in part, are checked one way). A member marked `?` in `backend.md`
must be optional in the code. `presence.schema.json` is compared with the editor's
`PresenceState` and `Selected`, property by property and both ways, and what an editor publishes
and reads is checked against it. A failure names the member and the side it is missing from.
`pnpm check` runs them with the other TypeScript tests; `pnpm vitest run contracts/test` runs
them alone.

## Versions

The four packages (`@usual-office/core`, `session`, `editor` and `embed`) share one version, and
these contracts are versioned with them. Before 1.0 a minor version may change a contract; a
change to one is noted in the decision that makes it.

The schemas cannot say everything a reader checks: rules that span items (unique IDs and names,
references between parts) and lengths counted in UTF-16 units are the engines'. A schema's
descriptions name the rules it leaves out.
