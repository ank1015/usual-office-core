# The binary checkpoint format (`UOCK`)

A checkpoint is an engine's content written as a **manifest** and a set of **chunks**, each a
byte string named by a **key**. Content that changes in one place rewrites one chunk: a typed
letter rewrites one group of 64 paragraphs, one block of 64 rows, one frame or one slide. A
**delta** is a manifest, the chunks written since the last checkpoint and the keys deleted since
then. A **packed** checkpoint is a delta in one byte string, to cross the wasm boundary or to be
kept as one value.

This document describes format version 1, as `crates/base/src/bin.rs` and each engine's
`src/checkpoint.rs` write and read it. Where a part of a checkpoint is JSON, its shape is the
engine's native file's, described by `contracts/files/<engine>.file.schema.json`.

## Primitives

Every number is little-endian. Every value is written with no padding and no alignment.

| Name       | Bytes                                                                             |
| ---------- | --------------------------------------------------------------------------------- |
| `u8`       | 1 byte.                                                                           |
| `bool`     | 1 byte, `0` or `1`. Any other byte is refused.                                    |
| `u16`      | 2 bytes.                                                                          |
| `u32`      | 4 bytes (fixed).                                                                  |
| `u64`      | 8 bytes (fixed).                                                                  |
| `f64`      | 8 bytes, IEEE 754 binary64.                                                       |
| `varu32`   | Unsigned LEB128 of a `u32`: 1 to 5 bytes.                                         |
| `varu64`   | Unsigned LEB128 of a `u64`: 1 to 10 bytes.                                        |
| `vari32`   | ZigZag of an `i32` (`(v << 1) ^ (v >> 31)`), as a `varu32`.                       |
| `vari64`   | ZigZag of an `i64` (`(v << 1) ^ (v >> 63)`), as a `varu64`.                       |
| `len`      | A count or a byte length: a `varu64`.                                             |
| `bytes`    | A `len`, then that many bytes.                                                    |
| `str`      | A `bytes` holding UTF-8, with no terminator. Invalid UTF-8 is refused.            |
| `opt<T>`   | A `u8` tag: `0` for none, `1` followed by a `T`. Any other tag is refused.        |
| `vec<T>`   | A `len`, then that many `T`.                                                      |
| `map<K,V>` | A `len`, then that many pairs of a `K` and a `V`, written in ascending key order. |
| `u32s`     | A `len` `n`, then `n` × `u32`.                                                    |
| `u64s`     | A `len` `n`, then `n` × `u64`.                                                    |

LEB128 puts 7 bits in each byte, lowest first; the top bit (`0x80`) is set on every byte but the
last. Writers use the shortest form. Readers accept longer forms within the byte counts above,
and refuse a `varu32` whose fifth byte is above `0x0F` and a `varu64` whose tenth byte is above
`0x01` (the value would overflow). A `varu32` and a `varu64` of the same value have the same
bytes, so a count written as a `varu32` is read as a `len`.

Two forms carry JSON (serde's compact output: no whitespace, numbers that read back as the same
`f64`):

| Name       | Bytes                                                                      |
| ---------- | -------------------------------------------------------------------------- |
| `json<T>`  | A `str` holding the JSON of a `T`.                                         |
| `jopt<T>`  | `0` for none, or `1` and a `json<T>`.                                      |
| `jlist<T>` | `0` for an empty list, or `1` and a `json<T[]>` (a JSON array, not empty). |

`jopt` and `jlist` are not `opt<json<T>>`: their tag is the same byte, but `jlist`'s `0` means an
empty list, and a writer never writes `1` with `[]`.

## Header

Every manifest, every chunk and every packed checkpoint starts with the same 7 bytes:

| Offset | Bytes | Value                                   |
| ------ | ----- | --------------------------------------- |
| 0      | 4     | The magic `UOCK` (`55 4F 43 4B`).       |
| 4      | 2     | The format version, a `u16`: `1`.       |
| 6      | 1     | The kind of what follows (table below). |

A reader checks all three and refuses a mismatch: another magic, another version or a kind other
than the one it expects there. After the body, a reader refuses trailing bytes: the body ends
exactly at the end of the byte string.

| Kind   | Name                      | Written by                              |
| ------ | ------------------------- | --------------------------------------- |
| `0x01` | `PACKED_CHECKPOINT`       | `pack_checkpoint`, `encode_checkpoint`  |
| `0x02` | `PACKED_CHECKPOINT_BATCH` | `pack_checkpoint_batch`                 |
| `0x10` | `SHEETS_MANIFEST`         | the sheets                              |
| `0x11` | `SHEETS_POOL`             | the sheets: a sheet's strings           |
| `0x12` | `SHEETS_ROW_BLOCK`        | the sheets: 64 rows of a sheet          |
| `0x20` | `DOC_MANIFEST`            | a document                              |
| `0x21` | `DOC_BLOCK_GROUP`         | a document: 64 body blocks              |
| `0x30` | `CANVAS_MANIFEST`         | a canvas or HTML tab                    |
| `0x31` | `CANVAS_FRAME`            | a canvas: one frame                     |
| `0x40` | `SLIDES_MANIFEST`         | a deck                                  |
| `0x41` | `SLIDES_SLIDE`            | a deck: one slide                       |
| `0x50` | `BOOK_MANIFEST`           | the workbook's structure (`usual-book`) |

There is no checksum and no compression. A checkpoint compresses well and is compressed, if at
all, by whatever stores or sends it.

## A delta

A delta (`CheckpointDelta`) has three parts:

- `manifest`: the engine's manifest, always whole.
- `dirty`: `(key, bytes)` pairs, each a whole chunk. A full checkpoint (`checkpoint_full`) has
  every chunk the manifest names; an incremental one (`checkpoint_dirty`) has the chunks written
  since the last incremental one, or since the engine was opened.
- `deleted`: the keys of chunks the content no longer has. Always empty in a full checkpoint. A
  key is never both in `dirty` and in `deleted`.

To apply a delta to a stored checkpoint, replace the manifest, put each dirty chunk under its key
(replacing any chunk there) and remove each deleted key. Order does not matter, since no key is in
both. The app's local store does this in one IndexedDB transaction (`foldTabCheckpoint` in
`packages/session/src/indexeddb/local.ts`).

A reader reads only the chunks the manifest names. A store may hold chunks no manifest names (for
example after a delta was lost); they are ignored, and a manifest naming a chunk that is missing
is refused. A chunk key is unique within one engine's checkpoint, not across engines: a store
holding several engines keeps each engine's keys apart (the app's local store names a chunk
`<owner>/<key>`, the owner being the tab, or the workbook's sheets).

## Packed forms

A packed checkpoint (`0x01`) is one delta:

```text
header(0x01)
bytes            manifest
len              n, the number of dirty chunks
n × { str key, bytes chunk }
len              m, the number of deleted keys
m × str          key
```

A packed batch (`0x02`) is several deltas, each named by a target (a tab's ID, or a part's kind,
as the caller chooses):

```text
header(0x02)
len              t, the number of deltas
t × {
  str            target
  bytes          manifest
  len            n
  n × { str key, bytes chunk }
  len            m
  m × str        key
}
```

`encode_checkpoint` packs an engine's full checkpoint, and `decode_checkpoint` opens an engine from
one (it skips the deleted keys, which a full checkpoint does not have). Dirty chunks are written in
the order each engine lists them (below); a reader does not depend on it. If one key appears twice,
`decode_checkpoint` keeps the last.

In TypeScript, `packages/core/src/checkpoint.ts` reads both packed forms (`unpackCheckpoint`,
`unpackCheckpointBatch`). It checks the magic, the version and the kind, reads lengths as
JavaScript numbers (exact up to 2^53), and decodes keys with `TextDecoder`, so unlike Rust it
neither refuses invalid UTF-8 nor trailing bytes. Unpacked deltas cross the wasm boundary as a
`WasmCheckpointDelta` (the manifest, the keys, the chunks' bytes joined in one buffer and their
lengths as `u32`s), which `consumeCheckpointDelta` turns into a `CheckpointDelta`: that is a
transfer layout, not a stored one.

### Example

The sheets fixture `crates/sheets/tests/fixtures/grid.json` has `Rent` in A1 and `1200` in B1. Its
packed checkpoint ends with the sheet's two chunks and no deleted key:

```text
02                                   two dirty chunks
0E "s:sheet-1:pool"                  key (14 bytes)
0E                                   chunk (14 bytes):
   55 4F 43 4B 01 00 11                header: version 1, SHEETS_POOL
   01                                  one entry
   00 04 "Rent"                        not a formula, "Rent"
0D "s:sheet-1:b:0"                   key (13 bytes)
24                                   chunk (36 bytes):
   55 4F 43 4B 01 00 12                header: version 1, SHEETS_ROW_BLOCK
   01 00                               max_col 1
   00                                  no formulas
   02 00000000 01000000                two positions: row 0 col 0, row 0 col 1
   02 00000000 0000FA7F                two values: string 0 of the pool ("Rent"),
      00000000 00C09240                  and the number 1200.0
00                                   no deleted keys
```

## Documents (`usual-docs`)

The body's blocks are cut into groups of 64 (`GROUP_SIZE`): group `g` holds blocks `64g` to
`64g + 63`, the last group fewer. Everything else is in the manifest.

| Chunk key | Kind   | Holds                                    |
| --------- | ------ | ---------------------------------------- |
| `d:g:<g>` | `0x21` | Block group `g`, `g` from 0, in decimal. |

### Manifest (`0x20`)

```text
header(0x20)
map<str, json<NamedStyle>>   styles, by name
opt<json<NamedStyle>>        styleDefaults
opt<NoteOptions>             footnoteOptions
opt<NoteOptions>             endnoteOptions
vec<Bookmark>                bookmarks
json<DocPage>                page
jlist<Paragraph>             header
jlist<Paragraph>             footer
jlist<DocNote>               notes
jlist<CommentThread>         comments (the document's threads, beside `doc` in the file)
jlist<ListNumbering>         the numbering table (below)
len                          the number of block groups
```

`NoteOptions` is four values: `u8` format (`0` decimal, `1` lowerLetter, `2` lowerRoman,
`3` symbol), `u16` start, `u8` restart (`0` continuous, `1` eachSect, `2` eachPage) and `u8`
placement (`0` pageBottom, `1` beneathText, `2` docEnd, `3` sectEnd).

`Bookmark` is `str` id, `str` name, `str` from.paragraph, `varu32` from.at, `str` to.paragraph,
`varu32` to.at and `bool` deleted.

### Block group (`0x21`)

```text
header(0x21)
u8                 0: no paragraph in the group has a numbering; 1: some do
if 1:
  vec<opt<varu32>>   one entry per paragraph, in the order below: its numbering's index in the
                     manifest's table, or none
json<DocBlock[]>   the group's blocks, as in the file's doc.blocks, without `numbering`
```

A paragraph's `numbering` (a whole `ListNumbering` in the native file) is taken out of the block
JSON and given by its index in the manifest's numbering table, so that one list's definition is
written once. With tag `1`, the entries are in this order: for each block of the group, a
paragraph is one entry, then (recursively) the paragraphs of the story of each shape among its
runs (`runs[].object.story.paragraphs`); a table is, for each row and each cell in order, the
cell's paragraphs as a paragraph is, then the tables of the cell's `tablesBefore`, in ascending
key order, as a table is. Tables of contents and linked blocks have no entry. The number of
entries is exactly the number of paragraphs visited.

The table is the manifest's whole table. An incremental checkpoint only ever appends to it, so a
group written earlier keeps valid indices; a full checkpoint builds it again from nothing.

### Deltas

An edit of one body paragraph's text or properties rewrites that paragraph's group; an edit of
the page, the notes' options or the bookmarks rewrites only the manifest; any other edit rewrites
every group. When the body shrinks to fewer groups, the keys of the groups past the end are
deleted.

## Sheets (`usual-sheets`)

One engine holds every sheet tab of a workbook. A sheet's cells are cut into blocks of 64 rows
(`BLOCK_ROWS`): block `b` holds rows `64b` to `64b + 63`, so `b` is 0 to 16383. Its text,
formulas and inputs that are not plain numbers or booleans are kept once each in the sheet's
string pool. Everything else is in the manifest.

| Chunk key            | Kind   | Holds                                     |
| -------------------- | ------ | ----------------------------------------- |
| `s:<sheet id>:pool`  | `0x11` | The sheet's string pool. Absent if empty. |
| `s:<sheet id>:b:<b>` | `0x12` | Row block `b` of the sheet, in decimal.   |

### Manifest (`0x10`)

```text
header(0x10)
bool                      structureProtected
jopt<PasswordHash>        structurePassword
opt<vec<str>>             theme: twelve colours, or none for the default theme
opt<CellFormat>           xlsxDefaultFont
vec<CellFormat>           the style table: a sheet's format regions name a style by its index
jlist<DefinedName>        definedNames
jlist<DataLink>           dataLinks
u8                        calculationMode: 0 automatic, 1 manual, 2 automaticExceptForDataTables
opt<str>                  lastChange
len                       the number of sheets (at least 1), then for each sheet, in tab order:
  str                       id
  str                       name
  opt<str>                  color
  bool                      hidden
  jopt<Protection>          protection; none when it is the default
  bool                      gridlines
  u16                       zoom
  AxisState                 rows
  AxisState                 columns
  vec<{Range, varu32}>      formats: each region's range and style index
  vec<{Range, Border}>      horizontal borders
  vec<{Range, Border}>      vertical borders
  vec<Range>                merges
  map<CellRef, Value>       cached: the answers kept for formulas (see below)
  jopt<PageLayout>          pageLayout; none when it is the default
  jlist<OutlineGroup>       outlines
  jlist<Region<DataValidation>>  validation
  Objects
  bool                      whether the sheet has a pool chunk
  vec<varu32>               the sheet's row block numbers, ascending
```

`Range` is four `varu32`: startRow, startCol, endRow, endCol. `CellRef` is two `varu32`: row, col.

`AxisState` is `varu32` frozen; `vec` of runs, each `varu32` start, `varu32` end, `opt<varu32>`
pixels, `bool` hidden, `opt<bool>` automatic; and `vec` of collapsed spans, each `varu32` start,
`varu32` end.

`Border` is `opt<u16>` weight (eighths of a point), `u8` style and `str` color. Styles: `0`
hairline, `1` solid, `2` solidMedium, `3` solidThick, `4` dashed, `5` dotted, `6` double, `7`
mediumDashed, `8` dashDot, `9` mediumDashDot, `10` dashDotDot, `11` mediumDashDotDot, `12`
slantDashDot.

`Value` is a `u8` tag and its value: `0` empty; `1` a number, `f64`; `2` text, `str`; `3` a
boolean, `bool`; `4` an error, `u8`: `0` `#NULL!`, `1` `#DIV/0!`, `2` `#VALUE!`, `3` `#REF!`, `4`
`#NAME?`, `5` `#N/A`, `6` `#NUM!`, `7` `#SPILL!`, `8` `#CALC!`. In manual calculation the cached
map holds every formula's shown answer, so a copy opened from the checkpoint shows the same
(CHANGE-SAME-005); otherwise it holds the answers kept from an imported file.

`Objects` is:

```text
map<CellRef, str>                     links: each cell's URL
map<CellRef, {str, opt<str>}>         notes: each cell's text and author
u8                                    mask of the parts that follow
jlist<CommentThread>                  comments, if bit 0 (0x01)
jlist<ConditionalRule>                conditionalRules, if bit 1 (0x02)
jopt<Filter>                          filter, if bit 2 (0x04)
jlist<Table>                          tables, if bit 3 (0x08)
jlist<Chart>                          charts, if bit 4 (0x10)
jopt<InsertObjects>                   insert (drawings, pivot tables, slicers, timelines), if bit 5 (0x20)
```

A part whose bit is clear is empty and has no bytes.

#### `CellFormat`

A `varu32` mask, then each field whose bit is set, in bit order. No other bit is set.

| Bit | Field (JSON name)     | Bytes                                                                                                                 |
| --- | --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 0   | `numberFormat`        | `u8` kind, `opt<str>` pattern                                                                                         |
| 1   | `fontFamily`          | `str`                                                                                                                 |
| 2   | `fontFamilyClass`     | `u8`                                                                                                                  |
| 3   | `fontSize`            | `f64`                                                                                                                 |
| 4   | `fontOutline`         | `bool`                                                                                                                |
| 5   | `fontShadow`          | `bool`                                                                                                                |
| 6   | `bold`                | `bool`                                                                                                                |
| 7   | `italic`              | `bool`                                                                                                                |
| 8   | `strikethrough`       | `bool`                                                                                                                |
| 9   | `underline`           | `bool`                                                                                                                |
| 10  | `doubleUnderline`     | `bool`                                                                                                                |
| 11  | `baseline`            | `u8`: `0` superscript, `1` subscript                                                                                  |
| 12  | `indent`              | `u16`                                                                                                                 |
| 13  | `checkbox`            | `bool`                                                                                                                |
| 14  | `locked`              | `bool`                                                                                                                |
| 15  | `hidden`              | `bool`                                                                                                                |
| 16  | `textColor`           | `str`                                                                                                                 |
| 17  | `fillColor`           | `str`                                                                                                                 |
| 18  | `fillPattern`         | `u8` style, `str` color                                                                                               |
| 19  | `fillGradient`        | `u8` kind (`0` linear, `1` path), `f64` degree, left, right, top, bottom, `vec` of stops: `f64` position, `str` color |
| 20  | `accountingUnderline` | `bool`                                                                                                                |
| 21  | `horizontalAlign`     | `u8`: `0` left, `1` center, `2` right, `3` fill, `4` justify, `5` distributed                                         |
| 22  | `verticalAlign`       | `u8`: `0` top, `1` middle, `2` bottom, `3` justify, `4` distributed                                                   |
| 23  | `wrap`                | `u8`: `0` overflow, `1` wrap, `2` clip, `3` shrink                                                                    |
| 24  | `rotation`            | `u8` `0` and an `f64` of degrees, or `u8` `1` for `"vertical"`                                                        |
| 25  | `diagonalUp`          | `Border`                                                                                                              |
| 26  | `diagonalDown`        | `Border`                                                                                                              |

Number format kinds: `0` automatic, `1` number, `2` percent, `3` scientific, `4` accounting, `5`
financial, `6` currency, `7` currencyRounded, `8` date, `9` time, `10` dateTime, `11` duration,
`12` text, `13` custom. Fill patterns: `0` darkGray, `1` mediumGray, `2` lightGray, `3` gray125, `4`
gray0625, `5` darkHorizontal, `6` darkVertical, `7` darkDown, `8` darkUp, `9` darkGrid, `10`
darkTrellis, `11` lightHorizontal, `12` lightVertical, `13` lightDown, `14` lightUp, `15`
lightGrid, `16` lightTrellis.

### String pool (`0x11`)

```text
header(0x11)
len                  n
n × { bool, str }    whether the entry is a formula, and its text
```

An entry is a formula exactly when its text starts with `=`. Entries are numbered from 0 in order.
A pool only grows while the engine is open: it may hold entries no cell names any more.

### Row block (`0x12`)

```text
header(0x12)
u16       max_col: the greatest column of a cell in the block
varu32    formula_count: how many of its cells are formulas
u32s      positions, n of them, strictly ascending
u64s      values, n of them, one per position
```

A position is `(row − 64b) << 14 | col`: the row within the block in the high bits and the column
(0 to 16383) in the low 14. A value is an IEEE 754 bit pattern, NaN-boxed:

| Value bits                                        | Cell                                       |
| ------------------------------------------------- | ------------------------------------------ |
| `bits & 0x7FF8000000000000 != 0x7FF8000000000000` | A number: the `f64` of these bits, finite. |
| `0x7FF9000000000000` or `0x7FF9000000000001`      | The boolean `FALSE` or `TRUE`.             |
| `0x7FFA0000_xxxxxxxx`                             | Pool entry `x`, not a formula.             |
| `0x7FFB0000_xxxxxxxx`                             | Pool entry `x`, a formula.                 |

Any other pattern, a non-finite number, or a pool index past the pool's end is refused. A cell's
input, as the file's `cells[].input` has it, is the pool entry's text; `TRUE` or `FALSE`; or the
number written as Rust formats an `f64`: an integer below 10^15 in magnitude without a fraction or
exponent, any other number as its shortest decimal that reads back the same, never with an
exponent. A number is kept inline only when its input is written exactly that way (`12`, `-3`,
`0.5`); `1.50`, `+3` or `1e3` go to the pool. A reader trusts `max_col` and `formula_count`; a
writer must give them right.

### Deltas

A dirty block or pool is written whole. When a block empties, or a sheet is removed, its keys (the
pool's too, for a removed sheet) are deleted. The manifest is always written whole: every format,
border and object change rewrites it.

## Canvases (`usual-canvas`)

One engine per canvas or HTML tab. Each frame's HTML is a chunk of its own; everything else is in
the manifest. Asset bytes are never in a checkpoint: an asset names them by their SHA-256, and
they are taken from the workbook's asset store (decision 0037).

| Chunk key        | Kind   | Holds                                       |
| ---------------- | ------ | ------------------------------------------- |
| `c:f:<frame id>` | `0x31` | The frame's HTML, element IDs and versions. |

### Manifest (`0x30`)

```text
header(0x30)
u8                     kind: 0 canvas, 1 html
varu64                 revision
vec<Page>              pages, in order
vec<Guide>             guides
vec<Asset>             assets, in order
jlist<ComponentDef>    components
jopt<Publication>      publication
jlist<Token>           tokens
jlist<Theme>           themes
jlist<Thread>          comments
jlist<Link>            links
vec<Anchor>            anchors
vec<str>               removedAnchors, ascending
jlist<StorybookSource> the storybook's sources
len                    the number of frames, then for each frame, by ascending ID:
  str                    id
  str                    page
  str                    name
  f64                    x
  f64                    y
  f64                    width
  f64                    height
  f64                    rotation
  bool                   hidden
  bool                   locked
  bool                   standalone
  varu64                 revision
  varu64                 createdAt
  Author                 createdBy
  varu64                 updatedAt
  Author                 updatedBy
  opt<Approval>          approval
```

`Page` is `str` id, `str` name, `opt<str>` background, `opt<str>` flowStart and `vec<str>` its
frames' IDs from bottom to top (the order of the file's `frames` on that page).

`Guide` is `str` id, `str` page, `u8` axis (`0` vertical, `1` horizontal) and `f64` at.

`Asset` is `str` id, `str` name, `str` mime, `opt<FontFace>` font, `opt<varu32>` width,
`opt<varu32>` height (pixels, worked out from the bytes) and `opt<str>` the bytes' SHA-256 as 64
lowercase hex digits; none for a video still loading, which has no bytes yet. `FontFace` is `str`
family, `str` weight, `u8` style (`0` normal, `1` italic) and `opt<str>` variationSettings.

`Anchor` is `str` id, `str` name, `str` frame and `str` element.

`Author` is `str` id, `u8` kind (`0` person, `1` agent) and `str` name.

`Approval` is `u8` status (`0` ready_for_dev, `1` needs_review), `Author` by, `opt<Author>` via,
`varu64` at and `varu64` revision.

### Frame (`0x31`)

```text
header(0x31)
str           html: the frame's HTML source, as the file's frames[].html
IdRuns        elementIds
varu32        nextElementId
varu64        nextVersion
vec<Version>  versions
```

`IdRuns` is a `len` and that many pairs of `varu32` start and `varu32` count: the runs of the
file's `elementIds` (CANVAS-EL-005). `Version` is `str` id, `varu64` savedAt, `Author` savedBy,
`u8` reason (`0` replace, `1` stream, `2` restore, `3` saved), `opt<str>` label, `f64` width,
`f64` height, `str` html and `IdRuns` elementIds.

### Deltas

An edit of one frame rewrites its chunk. Removing a frame deletes its key. Every other change
(pages, positions, assets, tokens, comments) is in the manifest.

## Decks (`usual-slides`)

One engine per slides tab. Each slide is a chunk; masters, layouts, themes and the rest are in the
manifest. No part of a deck's checkpoint is JSON: each modelled PresentationML part is the same
compact XML string the native file holds (`xml_serde::root`, written by
`usual_drawingml::xml::write_internal`). As in a canvas, asset bytes are named by their SHA-256
and taken from the workbook's asset store.

| Chunk key        | Kind   | Holds      |
| ---------------- | ------ | ---------- |
| `p:s:<slide id>` | `0x41` | One slide. |

### Manifest (`0x40`)

```text
header(0x40)
varu64              revision
vari64              size.width
vari64              size.height
opt<str>            size.kind
vari64              notesSize.width
vari64              notesSize.height
vec<Theme>          themes
vec<Master>         masters, each with its layouts
vec<Section>        sections
Kept                sectionsKept
vec<CustomShow>     shows
opt<NotesMaster>    notesMaster
opt<NotesMaster>    handoutMaster
opt<Part>           commentAuthors
opt<Part>           authors
opt<Part>           showSettings
opt<Part>           tableStyles
opt<Part>           properties
Part                presentation
vec<KeptPart>       kept
vec<ChartPart>      charts
Package             package
vec<Asset>          assets
vec<str>            the slides' IDs, in order
```

The records, field by field, with the file's names:

| Record        | Bytes                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Rels`        | `vec` of `str` id, `str` kind (the type URI), `str` target, `bool` external, `str` written                                                                                            |
| `Part`        | `str` path, `str` xml, `Rels` rels                                                                                                                                                    |
| `Theme`       | `str` id, `str` path, `str` xml, `Rels` rels                                                                                                                                          |
| `Master`      | `str` id, `str` path, `str` entry, `str` theme, `varu64` revision, `opt<Author>` updatedBy, `opt<vari64>` updatedAt, `str` xml, `Rels` rels, `vec<Layout>` layouts                    |
| `Layout`      | `str` id, `str` path, `str` entry, `varu64` revision, `opt<Author>` updatedBy, `opt<vari64>` updatedAt, `str` xml, `Rels` rels                                                        |
| `NotesMaster` | `str` id, `str` path, `str` entry, `opt<str>` theme, `str` xml, `Rels` rels                                                                                                           |
| `Section`     | `str` id, `str` name, `len` start, `opt<str>` guid, `Kept` kept                                                                                                                       |
| `CustomShow`  | `str` id, `str` name, `varu32` number, `vec<str>` slides, `Kept` kept                                                                                                                 |
| `KeptPart`    | `str` path, `str` type, `str` asset, `Rels` rels                                                                                                                                      |
| `ChartPart`   | `str` path, `str` xml, `Rels` rels, `opt` link: `str` tab, `str` range                                                                                                                |
| `Package`     | `vec` defaults: `str`, `str`; `vec` overrides: `str`, `str`; `Rels` rels; `vec<str>` order                                                                                            |
| `Asset`       | `str` id, `str` path, `str` type (content type), `str` sha256                                                                                                                         |
| `Author`      | `str` id, `u8` kind (`0` person, `1` agent), `str` name                                                                                                                               |
| `Kept`        | `u8` `0` for nothing kept, or `1`, then `vec` of attributes (`str` name, `str` value) and `vec` of children (`u16` slot, `str` raw XML, `vec` of namespaces: `str` prefix, `str` URI) |

An `entry` is the part's `p:sldId`, `p:sldMasterId` or `p:sldLayoutId` element, as compact XML.
`Kept` holds what PowerPoint wrote that the deck does not model, to write it back; the native file
writes the same as `{ attrs, children }`.

### Slide (`0x41`)

```text
header(0x41)
varu64          revision
str             id
str             path
str             entry
str             layout
opt<Author>     updatedBy
opt<vari64>     updatedAt
str             xml (p:sld)
Rels            rels
opt<Part>       notes (p:notes)
opt<Part>       comments (p:cmLst)
opt<Part>       threads (p188:cmLst)
```

### Deltas

A slide that changed is rewritten; a removed slide's key is deleted. Every other change, the
slides' order included, is in the manifest.

## The workbook's structure (`0x50`)

`usual-book` writes the book model as a header and one `str`: the book's JSON
(`contracts/book.schema.json`). It has no chunks. This record belongs to the workbook layer, which
phase 2 reshapes (`docs/vision.md`).

## Versions

The version is the same in every header, and one number covers the packed forms, every manifest
and every chunk: a change to any layout above is a new version. A reader refuses a version it does
not know; it does not guess. As for every stored format (AGENTS.md), a new version comes with a
requirement and a tested upgrade from every version shipped, or a rule that a checkpoint of an
older version is rebuilt from the content it was made from (the native file or the change log).

## Reading a checkpoint in another language

1. Unpack the delta (or read the manifest and chunks from the store) and check each header.
2. Read the manifest of the kind you expect, field by field as above, and check it ends exactly.
3. Read each chunk the manifest names, by its key, and check it ends exactly.
4. For JSON fields, parse the JSON; its shapes are the native file's
   (`contracts/files/<engine>.file.schema.json`).

The engines check the bytes of a checkpoint, but not all of the rules they check in a native
file (unique IDs, references that resolve, each model's rules): a checkpoint is what an engine
wrote. A reader in another language needs none of those rules to read content; one that writes
checkpoints for the engines to open must keep them, since an engine may not notice a broken
one.
