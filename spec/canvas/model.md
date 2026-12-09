# Canvas: the model

What a canvas tab keeps besides the inside of its frames: the canvas itself, its pages, its
frames as boxes on a page, ruler guides, assets, fonts and frame versions, and the native file
that holds them. The inside of a frame (its HTML, element ids and element operations) is
CANVAS-EL's. Everything here goes through `@usual-office/core/canvas` with `canvas.apply(op |
op[], context)` and the contract, ids, codes and units of `spec/canvas/README.md`.

This file adds these refusal codes:

| Code             | Meaning                                                                         |
| ---------------- | ------------------------------------------------------------------------------- |
| `duplicate_name` | A page name is already used in this canvas, ignoring case                       |
| `page_not_empty` | A page that still holds frames cannot be deleted                                |
| `last_page`      | The last page of a canvas cannot be deleted                                     |
| `asset_in_use`   | An asset that a frame, a version or another section refers to cannot be removed |
| `duplicate_font` | A font face with the same family, weight and style is already in the canvas     |
| `invalid_file`   | `Canvas.fromJson` was given something that is not a version 1 canvas file       |

Stored data: the native canvas file (CANVAS-MODEL-002).

### CANVAS-MODEL-001: The canvas

A canvas holds, in this order: its pages, its frames, its ruler guides and its assets, then the
sections other files own (CANVAS-MODEL-002). It has no name of its own: its name is its workbook
tab's (CANVAS-IO).

- `Canvas.create()` makes a canvas with one page, id `p1`, named "Page 1", with no background
  and no flow start, and nothing else.
- Limits for a whole canvas: at most 100 pages, 5,000 frames, 500 ruler guides and 2,000
  assets of at most 500 MiB together. A batch that would pass one is refused with `too_large`,
  and its message names the limit.
- Every id a caller supplies (pages, frames, guides, assets, and the ids other files list) is
  unique across all of them in the canvas, as the README says; a clash is `duplicate_id`.

**Acceptance:**

- `Canvas.create()` then `canvas.pages()` gives one page `{ id: 'p1', name: 'Page 1', … }` and
  `canvas.frames()` gives `[]`.
- Adding a 101st page, a 5,001st frame, a 501st guide or a 2,001st asset is refused with
  `too_large` and the canvas is unchanged.
- Adding a frame whose id is an existing page's id is refused with `duplicate_id`.

### CANVAS-MODEL-002: The native file

`canvas.toJson(options?)` writes, and `Canvas.fromJson(json, assetData?)` reads, one JSON object:

```
{
  format: 'usual-office/canvas', version: 1,
  revision,                 // the canvas revision (CANVAS-AGENT-003)
  pages:       [Page],      // in page order (CANVAS-MODEL-003)
  frames:      [Frame],     // in page order, and within a page back to front (CANVAS-MODEL-007, -013)
  guides:      [Guide],     // CANVAS-MODEL-015
  assets:      [Asset],     // CANVAS-MODEL-016
  components:  [Component], // CANVAS-COMP-033
  publication: Publication | null, // CANVAS-COMP-028
  tokens:      [Token],     // CANVAS-TOKEN-015
  themes:      [Theme],     // CANVAS-TOKEN-015
  comments:    [Thread],    // CANVAS-COMMENT-006
  links:       [Link],      // CANVAS-LINK-001
  anchors:     [Anchor],    // CANVAS-LINK-006
  storybook:   { sources: [StorybookSource] }, // CANVAS-IO-018
}
```

- A page is `{ id, name, background?, flowStart? }`. A guide is `{ id, page, axis, at }`. An asset
  is `{ id, name, mime, font?, data? }` (CANVAS-MODEL-016).
- A frame is `{ id, page, name, x, y, width, height, rotation?, hidden?, locked?, standalone?,
html, elementIds, nextElementId, revision, createdAt, createdBy, updatedAt, updatedBy,
approval?, versions?, nextVersion? }`. `html` is the stored source, byte for byte.
  `elementIds` and `nextElementId` are CANVAS-EL-005's, `approval` CANVAS-AGENT-025's, and
  `versions` (each `{ id, savedAt, savedBy, reason, label?, width, height, html, elementIds }`)
  and `nextVersion` CANVAS-MODEL-018's.
- A field at its default is left out: `rotation` 0, `hidden`, `locked` and `standalone` false,
  `versions` empty, `approval` null, and an empty section other files own. The reader takes the field written
  out at its default too.
- Interactions are attributes in frame HTML, so prototypes add no section of their own beyond
  each page's `flowStart` (CANVAS-PROTO).
- `toJson()` writes each asset's bytes as base64 in its `data`. `toJson({ assetData: false })`
  leaves `data` out. `fromJson(json, assetData)` then takes the bytes from `assetData`, a
  `Map<asset id, Uint8Array>`, for every asset without `data`.
- `fromJson` refuses with `invalid_file` a value whose `format` or `version` is not these, and
  a file that breaks any rule of this spec: an unknown page named by a frame or guide, a
  duplicate id, a field out of its range, a limit passed, a missing asset's bytes. The message
  names the first problem found. Nothing is opened.
- Writing then reading gives the same canvas, and writing it again gives the same JSON. The
  reader keeps frame sources byte for byte, element ids, revisions, authors and times.
- `fromJson(json, assetData, { loading: true })` opens a video whose bytes are in neither the
  file nor `assetData` as loading: a picture's or font's are still needed. `loadingAssets()`
  lists such assets, and their read says `loading` with `size` 0. `assetBytes`, `toJson()` with
  the bytes, and `removeAsset` of one are refused with `conflict`; `toJson({ assetData: false })`
  is as before. `fillAsset(id, bytes)` gives one its bytes, checked as `addAsset`'s are: not an
  edit, so no change is made and nothing is undone. It is refused with `not_found` for an
  unknown asset and `conflict` for one not loading.

**Acceptance:**

- A canvas with two pages, three frames (one rotated, one hidden, one locked), two guides, an
  image asset and a font asset round-trips through `toJson` and `fromJson` with equal reads and
  an equal second `toJson`.
- A frame source with odd whitespace, upper-case tags and unquoted attributes comes back byte
  for byte.
- `toJson({ assetData: false })` has no `data`; reading it with the right map works, and
  without the map is refused with `invalid_file` naming the asset.
- `{ format: 'usual-office/canvas', version: 2 }` and `{ format: 'usual-office/workbook',
version: 1 }` are refused with `invalid_file`.
- Without its video's bytes, a file opens only with `loading`, and lists the video loading.
  Once `fillAsset` gives it the bytes the file was written from, `toJson()` is the first
  canvas's. Without a picture's bytes it is refused even with `loading`.
- A file whose frame names a page that is not there is refused with `invalid_file` naming the
  frame.
- A rotation of 0 and `hidden: false` are left out of the written frame.

### CANVAS-MODEL-003: Pages

A page has an `id`, a `name`, an optional `background` (CANVAS-MODEL-005) and an optional
`flowStart` (CANVAS-MODEL-006). Pages are in an order.

A page name has its leading and trailing white space removed and is then 1 to 100 characters.
Page names are unique in the canvas, ignoring case. An empty or longer name is refused with
`invalid_value`, a used name with `duplicate_name`.

- `{ type: 'addPage', id, name?, index? }` adds a page at `index` among the pages (0 is first;
  the default and the largest allowed is after the last). Without a name it is "Page N", with the
  smallest N ≥ 1 that no page has, ignoring case.
- `{ type: 'renamePage', page, name }`. Giving the page its own name, in any case, is allowed.
- `{ type: 'movePage', page, to }` puts it at place `to`, the others keeping their order. A place
  past the last is refused with `invalid_value`.
- `{ type: 'deletePage', page }` removes the page and its ruler guides. A page that holds a frame
  is refused with `page_not_empty`, and the last page with `last_page`. Deleting a page's
  frames earlier in the same batch makes it empty.

**Acceptance:**

- Adding three pages without names to a new canvas names them "Page 2", "Page 3", "Page 4";
  after deleting "Page 3", the next is "Page 3".
- Renaming a page " Home " stores "Home"; then adding a page named "HOME" is refused with
  `duplicate_name`; renaming "Home" to "HOME" is allowed.
- A 101-character name is refused with `invalid_value`.
- `[{ type: 'deleteFrame', frame: 'f1' }, { type: 'deletePage', page: 'p2' }]` succeeds when
  `f1` is the only frame on `p2`; `deletePage` alone is refused with `page_not_empty`.
- Deleting the only page is refused with `last_page`.
- Applying the reverse of a `deletePage` brings the page back at its place with its guides.

### CANVAS-MODEL-004: Duplicating a page

`{ type: 'duplicatePage', page, id, frames, guides, name? }` adds a copy right after the page.

- `frames` maps every frame id of the page to the id of its copy, and `guides` every guide id of
  the page to its copy's id. A map that leaves one out or names another is refused with
  `invalid_value`. A new id in use is refused with `duplicate_id`.
- The copy's name is `name`, or "<name> copy", then "<name> copy 2", "… copy 3", with the smallest
  number that makes it unique. When it would pass 100 characters, `<name>` is cut from its end
  until it fits. (doop: `shared/pages.ts` `copyPageName`.)
- Each frame copy has its frame's fields, source, element ids and counter, stack place,
  `hidden`, `locked` and `standalone`. It is a new frame (revision 1, created by the batch's
  author at its `at`, CANVAS-AGENT-001) and a draft (CANVAS-AGENT-025). Versions and comments are
  not copied.
- The copy keeps the background. Its flow start is the copy of the page's flow start.
  Interaction targets inside the copied frames that name frames of the page are rewritten to
  the copies (CANVAS-PROTO). Guide copies keep their axis and position.
- The guide limit counts the copies (`too_large`).

**Acceptance:**

- Duplicating "Home" twice gives "Home copy" and "Home copy 2", each right after its source.
- A 100-character page name duplicates to a name of exactly 100 characters ending in " copy".
- Every copied frame reads the same source and element ids as its original, revision 1, no
  versions.
- A page whose flow start is `f1` duplicated with `{ f1: 'g1' }` has flow start `g1`.
- A map missing one frame is refused with `invalid_value`; the canvas is unchanged.

### CANVAS-MODEL-005: Page background

`{ type: 'setPageBackground', page, color }` sets the colour shown behind the page's frames,
`#rrggbb` (either case, read back in lowercase), or `null` for none. `#rrggbbaa` and any other
shape are refused with `invalid_value`. A page without one shows the stage's own ground
(CANVAS-STAGE).

A page's `tone` is `light` when the background's relative luminance (WCAG 2) is above 0.179, and
`dark` otherwise; a page without a background is `light`. The stage uses it for the ink of
shapes drawn on the bare page (CANVAS-STAGE). (doop: `shared/pageBackground.ts`.)

**Acceptance:**

- `#1E1E1E` is read back as `#1e1e1e`, tone `dark`; `#ffffff` is tone `light`; `null` clears it.
- `#fff`, `red` and `#11223344` are refused with `invalid_value`.

### CANVAS-MODEL-006: Flow start

A page's `flowStart` is the id of the frame a prototype of this page starts on, or none. It is set
by `setFlowStart` (CANVAS-PROTO-009), and must name a frame on that page.

Deleting the flow-start frame or moving it to another page clears the flow start in the same
batch; the reverse batch sets it again. Where a flow starts without one, and what a flow does,
are CANVAS-PROTO's.

**Acceptance:**

- Setting a frame of another page is refused with `invalid_value`.
- Deleting the flow-start frame clears it; undoing the deletion restores both.

### CANVAS-MODEL-007: Frames

A frame is an HTML document shown as a box on a page.

| Field                    | Rule                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `id`                     | the caller's, per the README                                                              |
| `page`                   | a page of the canvas                                                                      |
| `name`                   | leading and trailing white space removed, then 1–100 characters; need not be unique       |
| `x`, `y`                 | the top-left of the unrotated box, −1,000,000 to 1,000,000                                |
| `width`, `height`        | 1 to 30,000 and 1 to 100,000                                                              |
| `rotation`               | degrees clockwise about the box's centre, kept in (−180, 180]                             |
| `hidden`                 | the stage does not show it (CANVAS-STAGE); exports name it explicitly to include it       |
| `locked`                 | CANVAS-MODEL-010                                                                          |
| `standalone`             | a lone element on the page: shown with no name label and no backdrop, listed as one layer |
| `html`                   | the source, within CANVAS-EL-035's limits                                                 |
| `revision`               | CANVAS-AGENT-003                                                                          |
| `createdAt`, `createdBy` | CANVAS-AGENT-001                                                                          |
| `updatedAt`, `updatedBy` | CANVAS-AGENT-001                                                                          |
| `approval`               | CANVAS-AGENT-025                                                                          |

Positions, sizes and rotation are stored rounded to 0.01. Rotation is brought into (−180, 180]
(so 270 is −90 and −180 is 180), and −0 is 0. A value outside its range, not finite, or of the
wrong type is refused with `invalid_value`; a source over a limit with `too_large`
(CANVAS-EL-035). Every write of `html` is checked as CANVAS-EL-011, CANVAS-EL-035 and
CANVAS-AGENT-021 check writes. Images, pasted SVGs and shapes drawn on the bare page are standalone frames
(CANVAS-STAGE, CANVAS-IO).

**Acceptance:**

- A frame added with `x: 10.004`, `rotation: 270` reads `x: 10`, `rotation: -90`; `rotation:
-180` reads 180.
- `width: 0`, `height: 100001`, `x: NaN` and `name: ''` are refused with `invalid_value`.
- A 3,000,001-byte source is refused with `too_large`.

### CANVAS-MODEL-008: Adding a frame

`{ type: 'addFrame', id, page, name?, x?, y?, width?, height?, rotation?, hidden?, locked?,
standalone?, html?, index? }` adds a frame.

- `name` defaults to "Frame N", with the smallest N ≥ 1 that no frame of the canvas is named,
  ignoring case.
- `width` and `height` default to 640 and 480. `html` defaults to the empty string. `rotation`
  defaults to 0, and the flags to false.
- Without `x` and `y`, the frame goes right of the page's frames: `x` is the largest `x + width`
  of the page's frames plus 80, and `y` is 120. On an empty page it is at 120, 120. Hidden
  frames count. Several `addFrame`s in one batch are placed in turn. (doop:
  `src/lib/framePlacement.ts`.) Given only one of `x` and `y`, the other takes this rule's value.
- `index` is its place in the page's stack (CANVAS-MODEL-013), by default in front.
- The source is parsed and its element ids assigned as CANVAS-EL says.

**Acceptance:**

- Two `addFrame`s with ids only, on an empty page in one batch, are "Frame 1" at (120, 120) and
  "Frame 2" at (840, 120), 640 × 480, the second in front.
- With frames at x 0 (width 100) and x 500 (width 50), a new frame without a position is at
  (630, 120).
- `index: 0` puts it at the back.

### CANVAS-MODEL-009: Changing a frame

`{ type: 'updateFrame', frame, name?, x?, y?, width?, height?, rotation?, hidden?, locked?,
standalone? }` sets the fields given and leaves the others. `rotation: null` is 0. Changing the
size does not scale or change the source. Each field follows CANVAS-MODEL-007.

The frame's place in the stack, its page and its source change only through
CANVAS-MODEL-013, CANVAS-MODEL-014 and CANVAS-EL.

**Acceptance:**

- `{ type: 'updateFrame', frame: 'f1', x: 40 }` changes only `x`, and raises the revision and
  sets `updatedAt` and `updatedBy` as CANVAS-AGENT-001 and -003 say.
- Its reverse sets `x` back and nothing else.
- An `updateFrame` that sets every field to its current value changes nothing, and the frame's
  revision stays.

### CANVAS-MODEL-010: Locks

A locked frame keeps everything as it is. Every operation that would change its fields (other
than `hidden` and `locked`), its source, its elements, its page or its place in the stack, or
would delete it, is refused with `locked`, whoever the author. A frame's `hidden` and `locked`
can always change: `{ type: 'updateFrame', frame, locked: false }` unlocks it, and may set
`hidden` too, but any other field in the same operation is refused.

An operation that moves other frames in the stack leaves a locked frame's order among the frames
that stay unchanged. Consequential rewrites (CANVAS-AGENT-001: a token or theme rename, a
component's propagation, a library pull, a link refresh) still reach a locked frame's source, and
comments and anchors may be added to it. Locks on elements inside a frame are CANVAS-EL-012's.

**Acceptance:**

- On a locked frame, `updateFrame` with `x`, `deleteFrame`, `moveFramesToPage`, `restackFrames`
  and an element operation (CANVAS-EL) are each refused with `locked`; the canvas is unchanged.
- `updateFrame { locked: false }`, then `{ x: 5 }` in the same batch, succeeds.
- `updateFrame { hidden: true }` on a locked frame succeeds.

### CANVAS-MODEL-011: Deleting and restoring a frame

`{ type: 'deleteFrame', frame }` removes the frame with its source, element ids and versions.
What happens to comments on it is CANVAS-COMMENT's, to interactions that target it
CANVAS-PROTO's, and to links CANVAS-LINK's.

`{ type: 'restoreFrame', frame, index }` adds a frame from a whole frame record, as the native
file writes it (CANVAS-MODEL-002), at stack place `index` of its page. It keeps the record's
source, element ids and counter, versions, times and authors; its revision is one more than the
record's, and its approval is the record's. This is the reverse of `deleteFrame`, and callers may
use it to move a frame between canvases with its history.

**Acceptance:**

- Deleting a frame with 3 versions and applying the reverse gives the same frame record at the
  same stack place, with the 3 versions, and a revision 1 higher than the deleted record's.
- `restoreFrame` with an id in use is refused with `duplicate_id`; with an unknown page, with
  `not_found`.

### CANVAS-MODEL-012: Duplicating frames

`{ type: 'duplicateFrames', frames: [{ frame, id, x?, y?, name?, page? }] }` copies frames.

- A copy has its frame's size, rotation, `hidden`, `standalone`, source, and element ids and
  counter. It is unlocked. Its name is `name`, or "<name> copy" (cut as page names are, to 100
  characters). Its position is `x`, `y`, or its frame's plus 40 each. Its page is `page`, or its
  frame's.
- The copies go in front of their page's frames, in their frames' stack order.
- Interaction targets in the copies that name frames copied in the same operation are rewritten
  to the copies (CANVAS-PROTO-010). The copies are new drafts; versions and comments are not
  copied.
- A locked frame can be copied (the copy changes nothing in it).

**Acceptance:**

- Duplicating "Card" at (0, 0) gives "Card copy" at (40, 40) in front, with equal source and
  element ids, unlocked, revision 1.
- Duplicating `a` (behind) and `b` (in front) together puts the copies in front, `a`'s copy
  behind `b`'s.
- A `navigate:` interaction in `a` to `b`, duplicated together, points from `a`'s copy to `b`'s
  copy.

### CANVAS-MODEL-013: Stacking order

Each page's frames are in a stack, back to front. A frame's `index` is its place, 0 at the back.

- `{ type: 'restackFrames', frames, move }` with `move` one of:
  - `front`: the frames go to the front as one run, in their current order;
  - `back`: the same at the back;
  - `forward`: taking the frames from the front, each moves one place forward, past the next
    frame in front of it that is not being moved; one already in front of all such frames stays;
  - `backward`: the mirror of `forward`.
- `{ type: 'placeFrames', frames, index }` puts the frames as one run, in their current order, so
  that the first is at `index` of the stack without them (0 to the number of other frames).
- All `frames` must be on one page (`invalid_value`). A locked frame among them is refused with
  `locked`.

The stage keeps each frame's iframe where it is in the DOM and stacks with CSS, so restacking
never reloads a frame (CANVAS-STAGE).

**Acceptance:**

- Stack `a b c d` (back to front): `forward [a, c]` gives `b a d c`; `backward [b, d]` gives
  `b a d c` from `a b c d`; `front [a, b]` gives `c d a b`; `placeFrames [d] 1` gives `a d b c`.
- With `c` locked, `front [a]` gives `b c d a`; `front [c]` is refused with `locked`.
- Frames from two pages are refused with `invalid_value`.

### CANVAS-MODEL-014: Moving frames to another page

`{ type: 'moveFramesToPage', frames, page, x?, y? }` moves the frames to `page`, in front, in their
current stack order. They keep their positions unless `x` and `y` are given, which put the top-left
of the frames' combined box there, keeping their places relative to each other. Frames already on
`page` are refused with `invalid_value`. A frame that was its old page's flow start clears it
(CANVAS-MODEL-006).

**Acceptance:**

- Moving `a` and `b` (in that stack order) to a page with `c` gives `c a b`.
- With `x: 0, y: 0`, frames at (100, 50) and (300, 80) land at (0, 0) and (200, 30).
- The reverse puts them back on the old page at their old places and restores the flow start.

### CANVAS-MODEL-015: Ruler guides

A guide is `{ id, page, axis, at }`: `axis` is `vertical` (a line at x = `at`) or `horizontal`
(at y = `at`). `at` is −1,000,000 to 1,000,000, stored rounded to 0.01.

- `{ type: 'addGuide', id, page, axis, at }`
- `{ type: 'moveGuide', guide, at }`
- `{ type: 'removeGuide', guide }`
- `canvas.guides(page?)` lists `{ id, page, axis, at }` in the order added, of one page or all.

Guides change no frame and no revision. A page's guides go with it when it is deleted and are
copied when it is duplicated (CANVAS-MODEL-003, -004). (doop: `shared/guides.ts`.)

**Acceptance:**

- Adding a guide at 12.345 reads 12.35; at 1,000,001 is refused with `invalid_value`; `axis: 'v'`
  is refused with `invalid_value`.
- The reverse of `removeGuide` brings back the guide with its own id.

### CANVAS-MODEL-016: Assets

An asset is a file kept in the canvas: a picture, a video or a font. Frames refer to it as
`asset:<id>` (CANVAS-EL-009 lists where); the render form maps those to URLs the caller gives,
and exports inline the bytes (CANVAS-IO).

- `{ type: 'addAsset', id, name, mime, bytes, font? }`. `name` is 1–255 characters (a file name).
  `bytes` is a `Uint8Array`, or `{ asset }`: the bytes the page was given under that asset ID,
  as a change in the workbook's log carries them (CHANGE-ASSET-003); refused with `not_found`
  when the page was not given them. A `refreshLink`'s picture bytes may be named so too.
- `mime` is one of `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`,
  `image/svg+xml`, `video/mp4`, `video/webm`, `font/woff2`, `font/woff`, `font/ttf`, `font/otf`.
  The bytes must match it: the file signature for every type but SVG (`\x89PNG`,
  `\xFF\xD8\xFF`, `GIF87a` or `GIF89a`, `RIFF…WEBP`, an `ftyp` box naming `avif` or `avis`,
  an `ftyp` box at byte 4 for `video/mp4`, the EBML header `\x1A\x45\xDF\xA3` with the doc
  type `webm` in its first 64 bytes for `video/webm`, `wOF2`, `wOFF`, `\0\1\0\0` or `true`,
  `OTTO`), and for SVG UTF-8 text whose first element, after an optional BOM, XML declaration,
  comments and doctype, is `<svg`. A font collection (`ttcf`) is refused. Otherwise
  `invalid_value`.
- A picture is at most 20 MiB, a video 100 MiB and a font file 10 MiB (`too_large`).
- A font asset has `font: { family, weight, style, variationSettings? }`, read from the file
  where `addAsset` leaves it out (CANVAS-MODEL-017); a picture or video has none.
- A video is shown by `<video src="asset:<id>">` or `<source src="asset:<id>">` inside a
  `<video>`, with a picture asset as its `poster`; these are mapped to URLs as every reference
  is (CANVAS-EL-009).
- `{ type: 'renameAsset', asset, name }`.
- `{ type: 'removeAsset', asset }` is refused with `asset_in_use` while a frame's source, a kept
  frame version or another section (components, the publication, tokens, a link's cached picture)
  refers to it; the message names one of them. Its reverse adds it back with its bytes.
- `canvas.assets()` lists `{ id, name, mime, size, width?, height?, font? }` in the order added.
  `width` and `height` are a PNG, JPEG, GIF or WebP picture's pixel size, read from its header
  (a video has none).
- `canvas.assetBytes(id)` is its bytes.
- In the file an asset is `{ id, name, mime, font?, data? }`, `data` its bytes as base64
  (CANVAS-MODEL-002).
- `canvas.assetUses(id)` is `{ frames: [frame id], versions: [{ frame, version }], other:
[{ section, id }] }`.

**Acceptance:**

- A PNG added as `image/jpeg` is refused with `invalid_value`; a 20 MiB + 1 byte PNG with
  `too_large`.
- An MP4 added as `video/mp4` is kept and `canvas.assets()` lists it without `width` or
  `height`; the same bytes as `video/webm` are refused with `invalid_value`.
- `canvas.assets()` gives a 300 × 200 PNG's `width: 300, height: 200`.
- Removing an asset a frame shows is refused with `asset_in_use` naming the frame; after the
  frame is deleted it succeeds, and its reverse restores equal bytes.
- An asset a kept version still uses cannot be removed.

### CANVAS-MODEL-017: Fonts

A canvas's own fonts are font assets. `font` is `{ family, weight, style }`: `family` 1–100
characters; `weight` a whole number 1–1000 as a string (`'400'`), or a variable range of two
(`'100 900'`, the first smaller); `style` `normal` or `italic`. Two faces with the same family
(ignoring case), weight and style are refused with `duplicate_font`; the editor replaces a face by
removing the old one and adding the new in one batch. `variationSettings`, optional, is the
face's `font-variation-settings` descriptor (`"opsz" 36`): 1–16 axes, each a quoted four-character
tag and a number, comma-separated, at most 400 characters; otherwise `invalid_value`. It is never
read from the file.

`addAsset`'s `font` may leave out any of `family`, `weight` and `style`, or be left out: the
engine reads what is missing from the file (the name table's typographic family, else its
family, Windows English names first; the `fvar` `wght` axis for a range, rounded, else the OS/2
weight class, 400 when that is 0; italic when OS/2 `fsSelection` has italic or oblique or `head`
`macStyle` has italic), opening WOFF's zlib tables as needed. A WOFF2 file is not read (its
tables are Brotli-compressed): its face is given whole (the app reads it first where the browser
opens Brotli, else asks, CANVAS-IO-013). A part neither given nor read refuses
the operation with `invalid_value` naming it. The reverse and the file hold the whole face.
(doop: `server/fontFile.ts`, which runs in the browser.)

- `canvas.fonts()` is `[{ family, faces: [{ asset, weight, style, mime, variationSettings? }] }]`, families in
  alphabetical order ignoring case, faces by weight then style.
- `canvas.fontFamilies({ frame? })` is `[{ family, frames: [frame id], canvasFont }]`: the font
  families that frames' CSS names (in `font-family`, the `font` shorthand and custom properties
  whose name starts with `--font`, in style attributes and `<style>` elements; and, for a family the
  canvas has a face of, the value of any other custom property, as in `--sans: Brand, serif`), quotes removed and
  character references decoded; CSS generic families, CSS-wide keywords and `var()` are left
  out. `canvasFont` says whether the canvas has a face of that family. It reads the stored
  source, without layout. (doop: `shared/fonts.ts` `usesFamily`.)
- Font faces are composed, never stored. The render form (CANVAS-EL-009) has one
  `style data-uo-fonts` block, right after the token block, with an `@font-face` rule for each
  face of each canvas family the frame names, its `src` `url(asset:<id>)` mapped as other assets
  are and its `font-variation-settings` when it has them, followed by the `fontFaces` the caller gives `renderFrame`. A family that is not the
  canvas's is drawn by the browser: an installed font, or a Google Fonts family whose faces the
  app's Google Fonts module supplies as those `fontFaces` when File › Options › Download Google
  Fonts when used is on (DOCS-FONT-008). The source and agent forms have no font block, and a
  write that holds one has it removed with the issue `supplied_block` (CANVAS-EL-011).
- Removing a font face is allowed while frames name its family; they then fall back.

**Acceptance:**

- Adding a second "Inter" 400 normal face is refused with `duplicate_font`; "inter" 400 italic is
  allowed.
- `weight: '900 100'` and `weight: '1001'` are refused with `invalid_value`.
- A variable TrueType font with a `wght` axis 300–800, added with no `font`, gets its family
  from the name table and `weight: '300 800'`; a WOFF2 file with no `font` is refused with
  `invalid_value`.
- A frame with `<p style="font: 600 14px/1.2 'Brand Sans', sans-serif">` and
  `<style>h1{font-family:Inter,var(--x)}</style>` gives families "Brand Sans" and "Inter", not
  `sans-serif` or `var(--x)`.
- The render form of that frame, with a "Brand Sans" face in the canvas, has an `@font-face` for
  it; its agent form has none.

### CANVAS-MODEL-018: Frame versions: saving

A frame keeps up to 50 earlier states of itself, newest last in the file. A version is `{ id,
savedAt, savedBy, reason, label?, width, height, html, elementIds }`: `id` is `v1`, `v2`, … from a
counter in the frame (`nextVersion`), never reused; `savedAt` and `savedBy` are the batch's;
`reason` is `replace`, `stream`, `restore` or `saved`; `html` and `elementIds` are the frame's
source and element ids then.

A version is saved, as part of the batch:

- before a whole-document replace (CANVAS-EL, CANVAS-AGENT), of the state being replaced
  (`replace`), and before a stream begins (CANVAS-AGENT), which is a replace;
- when a stream ends, of the state the stream made (`stream`);
- before a restore, of the state being left (`restore`);
- on `{ type: 'saveVersion', frame, label? }` (`saved`), `label` being 1–100 characters.

A frame with an empty source saves none. A state equal to the newest version (same source, width
and height) is not saved again; `saveVersion` with a label then puts the label on that version.
When a 51st is saved, or the frame's versions would pass 30,000,000 bytes of source together, the
oldest are dropped.

Versions are a record, not design state: undoing a batch does not remove a version it saved, and
applying a reverse batch saves versions by the same rules. `saveVersion`'s reverse is an empty
batch, and the editor adds no undo step for it. Saving a version does not change the frame's
revision. Versions are not copied with a frame or a page.

**Acceptance:**

- Replacing a frame's whole source saves a version with the old source, `reason: 'replace'`, and
  the context's author and time.
- Two replaces with the same old state in a row save one version.
- After 51 saves the oldest is gone and ids keep counting (`v52` next).
- `saveVersion` on an empty frame saves nothing; with a label on an unchanged frame it labels
  the newest version.
- Undoing a replace keeps the version it saved.

### CANVAS-MODEL-019: Frame versions: reading and restoring

- `canvas.versions(frame)` lists `{ id, savedAt, savedBy, reason, label, width, height,
htmlBytes }`, newest first, without source.
- `canvas.versionHtml(frame, version, options)` gives a version's document in the source,
  agent or render form, with the options of `canvas.frameHtml` and `canvas.renderFrame`
  (CANVAS-EL-008 to -010).
- `{ type: 'restoreVersion', frame, version }` saves the current state (`restore`), then sets
  the frame's source, element ids, width and height to the version's. Name, position, rotation,
  page and flags stay. The element counter is not lowered. An approval drops as
  CANVAS-AGENT-025 says. Its reverse is `setDocument` with the old source and ids
  (CANVAS-EL-031) and `updateFrame` with the old size.
- A locked frame is refused with `locked`; an unknown version with `not_found`.

**Acceptance:**

- Restoring `v2` gives the frame `v2`'s source byte for byte and its element ids; an element that
  exists in both keeps one id.
- Restoring then applying the reverse gives the source, ids and size from before, and leaves
  two new versions (`restore`, then `replace`).
- `canvas.versions` returns sizes and `htmlBytes` and no `html` field.

### CANVAS-MODEL-020: Reads without HTML

These reads use stored fields only: they parse no HTML and write none. Their entries are those of
the canvas summary (CANVAS-AGENT-008), so every read of a page or frame has one shape.

- `canvas.pages()` is the summary's `pages`, in page order, each with `tone` (CANVAS-MODEL-005)
  added.
- `canvas.frames({ page? })` is the summary's `frames`: one page's back to front, or every page's
  in page order.
- `canvas.frame(id)` is one frame entry, or throws `not_found`.
- `canvas.guides(page?)` (CANVAS-MODEL-015), `canvas.assets()` (CANVAS-MODEL-016),
  `canvas.fonts()` (CANVAS-MODEL-017) and `canvas.versions(frame)` (CANVAS-MODEL-019) are reads
  of this kind too.

**Acceptance:**

- On a canvas of 200 frames, each read above runs without the HTML tokenizer (the parse counter of
  CANVAS-EL-035 does not move).
- `canvas.frames({ page: 'p2' })` lists `p2`'s frames back to front, `order` 0, 1, 2.
- `canvas.frame('nope')` throws `not_found`.
- A page with background `#000000` reads `tone: 'dark'`.

### CANVAS-MODEL-021: Reading order

`canvas.readingOrder(page, { hidden?, standalone? })` lists frame ids of a page in reading order:
the frames sorted by `y`, then `x`; a frame joins the current row when its `y` is above the middle
of the row's first frame (`y < first.y + first.height / 2`), and otherwise starts the next row;
each row runs left to right by `x`, then by stack. Hidden frames are left out unless `hidden` is
true; standalone frames are in unless `standalone` is false. Boxes are the unrotated ones.
Exports, find and frame stepping use this order. (doop: `shared/frameOrder.ts`.)

**Acceptance:**

- `a` at (300, 0), height 100, and `b` at (0, 40) read `b a` (`b` joins `a`'s row); with `b` at
  (0, 50) they read `a b`.
- A hidden frame is left out by default and in with `hidden: true`.

### CANVAS-MODEL-022: Change records

The operations of this file emit these change records (CANVAS-AGENT-002), with `page`, `frame`
and `id` set as they apply:

| Operation                                               | Records                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `addPage`, `duplicatePage`                              | `page.created`; for each frame copy `frame.created`; for each guide copy `guide.created`          |
| `renamePage`, `setPageBackground`                       | `page.changed` (`fields`)                                                                         |
| `movePage`                                              | `page.moved`                                                                                      |
| `deletePage`                                            | `guide.deleted` for each of its guides, then `page.deleted`                                       |
| `addFrame`, `duplicateFrames`                           | `frame.created` for each frame                                                                    |
| `updateFrame`                                           | `frame.meta` (`fields`)                                                                           |
| `deleteFrame`                                           | `frame.deleted`; `flow.changed` when it was a flow start                                          |
| `restoreFrame`                                          | `frame.restored`                                                                                  |
| `restackFrames`, `placeFrames`                          | `frame.order` for each frame named that changed place                                             |
| `moveFramesToPage`                                      | `frame.meta` (`fields: ['page', …]`) and `frame.order` for each frame                             |
| `addGuide`, `moveGuide`, `removeGuide`                  | `guide.created`, `guide.changed`, `guide.deleted`                                                 |
| `addAsset`, `renameAsset`, `removeAsset`                | `asset.*`, or `font.*` for a font asset                                                           |
| `saveVersion`, and a version saved by another operation | `version.saved`; `version.dropped` for each version dropped                                       |
| `restoreVersion`                                        | `version.saved`, then `frame.html` with `cause: 'restore'` and `frame.meta` when the size changed |

**Acceptance:**

- `deleteFrame` of a page's flow start returns `frame.deleted` and `flow.changed`.
- `restackFrames [a] front` on `a b c` returns one `frame.order` record, for `a`.
- Adding a font asset returns `font.created` with `id` the asset id.
