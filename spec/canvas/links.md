# Canvas: data links

A canvas tab takes part in the workbook's data links (spec/links/links.md, decisions 0032 to 0034) both ways: an element of a frame can show a value linked from a sheet or a document (the
canvas as **consumer**), and an element can be linked to from a document or a sheet (the canvas
as **source**). References, the text form, the resolver, errors and the dialogs are LINK-*'s; this
file says only what a canvas adds. Links never cross workbooks. Doop has no data links; nothing
here is adapted from it.

## The canvas as a consumer

### CANVAS-LINK-001: A linked element

An element shows a link when it carries `data-uo-link="<link id>"` in its source. The canvas keeps
each link once in its `links` section (CANVAS-MODEL-002):

`{ id, reference, cached?, checked?, error?, shown }`, as a document's link object
(LINK-DOC-001), whose `link` is named `reference` here: `reference` a reference (LINK-REF-001),
`cached` the last value, `checked` when it was last resolved, `error` the last error
(LINK-ERROR-001). The id is caller-supplied (README).

Several elements may name one link, in any frames of the tab: a duplicated frame or element keeps
the attribute and shows the same link. An attribute naming no link of the tab is left alone and
returns the issue `unknown_link`. `data-uo-link` is set and removed only by the operations below
(`setAttribute` refuses it with `invalid_value`).

**Acceptance:**

- Duplicating a frame with a linked heading gives two headings naming one link; refreshing that
  link changes both.
- Writing `<p data-uo-link="nope">` keeps the attribute and returns `unknown_link`.

### CANVAS-LINK-002: What the element shows

The link's value is written into the stored source, so every form, export and screenshot shows it
and agents read it as it is shown:

| Value (LINK-VALUE-001)      | Element                                                                                                                  | Written                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`                     | any but `img`, `table` and void elements                                                                                 | its children become the text: `text` when there is one, else the value                                                                        |
| `text`                      | the same                                                                                                                 | its children become the paragraphs' text, joined by `<br>`                                                                                    |
| `table`                     | `table`                                                                                                                  | its children become `<thead>` (the header row, when `header`) and `<tbody>` of `<tr>`s of `<th scope="col">` / `<td>` with each cell's `text` |
| `table`                     | `div`, `section`, `article`, `aside`, `main`, `header`, `footer`, `figure`, `li`, `td`, `th`, `dd`, `blockquote`, `body` | its children become one such `<table>`                                                                                                        |
| `picture` (CANVAS-LINK-009) | `img`                                                                                                                    | `src` becomes `asset:<id>` of the cached picture, and `alt` its description (`""` when none); its other attributes stay                       |

Text is written escaped; the frame's CSS styles what is written (the generated markup has no
attributes beyond those above). Any other pair, such as a `table` in a `span` or a `text` in an
`img`, shows nothing new and records `wrongKind`. A link with an error keeps what it last wrote; a
link never resolved writes its `shown` text (an `img` keeps its `src`).

A linked element's content is the link's: operations that change its children (or, on an `img`,
its `src` and `alt`) are refused with `linked` (README), and text editing in the editor skips it. A
whole-document write (CANVAS-EL-031) that changes it keeps the link's content and returns the issue
`linked_content_kept`. Its other attributes, its style and its place stay editable.

**Acceptance:**

- An `h2` linked to the sheet cell `Summary!B4` showing `$1,200.00` has the source
  `<h2 data-uo-link="l1">$1,200.00</h2>`.
- A `div` linked to a Sheet Table holds a `<table>` with a `<thead>` of its column names.
- A `table` value linked into a `span` records `wrongKind` and leaves the `span`'s text.
- `setText` on a linked element is refused with `linked`.

### CANVAS-LINK-003: Operations

The document's link operations (LINK-DOC-003), with an element target:

- `{ type: 'linkElement', frame, element, link, reference? }` sets `data-uo-link` on the element
  and writes its content. With `reference` it creates the link `link` (`duplicate_id` when it
  exists), else names an existing one (`not_found` otherwise). Refused with `invalid_value` for
  `html`, `head`, elements in the head, and an element inside another linked element or containing
  one; with `locked` under a lock.
- `{ type: 'setLink', link, reference }` changes the source of a link, and clears `cached` until it
  is resolved.
- `{ type: 'refreshLink', link, cached?, checked, error?, shown? }` writes a new value into the
  link and every element naming it. The same value again changes nothing.
- `{ type: 'breakLink', frame, element }` removes the attribute and leaves the content as ordinary
  markup. The link record stays, so an undone break works again.
- `{ type: 'restoreLink', link, state }` sets a link record exactly (reverse batches).

`linkElement`, `setLink` and `breakLink` are edits of the frame. A `refreshLink` is a
consequential change (CANVAS-AGENT-001) with `cause: 'link'`: it moves the revision of each frame
it rewrites but keeps the frames' `updatedBy` and approval (CANVAS-AGENT-025), and reaches locked
frames and elements, as a component's propagation does (CANVAS-COMP-015), and waits for an open
stream as other consequential rewrites do (CANVAS-AGENT-020). Records: `link.created`,
`link.changed` and `link.deleted` (`id` the link) besides `frame.html`.

**Acceptance:**

- `linkElement` with a new reference, then its reverse, leaves the frame byte for byte and no link
  record.
- `refreshLink` on a link shown in a locked frame rewrites it, and the frame's `updatedBy` stays.
- `breakLink` leaves the shown text as ordinary text that `setText` can change.

### CANVAS-LINK-004: Resolving and updating

Canvas links resolve and update as a document's (LINK-RESOLVE-001 to 004): through the app's
resolver, live for the frames on the shown page and resolved when a page is shown, a source's
update applied within one second. An update from the source is a `refreshLink` the editor applies
outside the undo stack, in a view-only canvas too, committed as a change of the workbook's log
(CHANGE-LOG-002) so that every page shows the same. An update a
person asks for (F9 on a linked element, Update Link, Edit Links to Files) is one undoable step.
Many links into one source are read with one read of it.

**Acceptance:**

- Changing `Summary!B4` updates a linked text on the shown page within one second, and Undo in the
  canvas does not take it back.

### CANVAS-LINK-005: Reads

- `canvas.links({ frame? })`: `[{ id, reference, shown, cached, checked, error, uses: [{ frame,
element }] }]`, in the order the links were made; `uses` in frame and source order.
- `canvas.elementLink(frame, element)`: the id of the data link the element names, or `null`.
  (An element's `a` hyperlink is CANVAS-EL-028's `canvas.hyperlink`.)

**Acceptance:**

- `links({ frame: 'f1' })` lists only links used in `f1`, each with its uses there.

## The canvas as a source

### CANVAS-LINK-006: Anchors on elements

A canvas anchor is `{ id, name, frame, element }`: a named place on one element, kept in the
canvas file's `anchors` section (CANVAS-MODEL-002), outside the frame's source. Its id is unique in the canvas tab and never
reused; its name is 1–100 characters, unique in the tab without case. A hidden anchor, made by
Copy Link, is named `_Ref1`, `_Ref2`, … as a document's are (LINK-ANCHOR-001).

- `{ type: 'addAnchor', id, frame, element, name? }` (name default the next hidden name). One
  anchor per element: an element that has one is refused with `invalid_value`. The element must be
  in the body (`invalid_value` otherwise).
- `{ type: 'renameAnchor', anchor, name }` and `{ type: 'removeAnchor', anchor }`.

An anchor is not part of the design: it is allowed on locked frames and elements, moves no frame
revision and keeps approval. It follows its element by id through every edit, move between frames
excluded: an element moved to another frame is a new element (CANVAS-EL), so the anchor then names
nothing. An anchor whose element or frame is gone stays and gives `missingAddress`; the element
coming back (a reverse batch, a version restore) makes it work again. Duplicates of frames and
elements get no anchors. Records: `anchor.created`, `anchor.changed`, `anchor.deleted` (`id` the
anchor).

**Acceptance:**

- Removing an anchored element makes links to it `missingAddress`; undoing the removal makes them
  resolve again.
- `addAnchor` on a locked element succeeds and leaves the frame's revision.

### CANVAS-LINK-007: What an anchor gives

`canvas.linkValue(anchor)` returns a value (LINK-VALUE-001) or `missingAddress`, a pure function of
the canvas computed from the stored source (LINK-VALUE-003):

- An `img` whose `src` is `asset:<id>` gives `picture`: the asset's bytes, format, size in pixels
  and `alt` as the description.
- A `table` gives `table`: the column names are the first row's cells' text, `header` true, when
  the first row is in `<thead>` or all its cells are `th`; otherwise `header` false and every row
  is a row. A cell spanning columns gives its text in its first column only.
- Any other element gives `text`: its text, in paragraphs: a new paragraph at each `p`, `div`,
  `li`, `h1`–`h6`, `blockquote`, `pre`, `section`, `article`, `header`, `footer`, `tr` and `br`;
  whitespace collapsed except in `pre`; `h1`–`h6` with the styles "Heading 1" to "Heading 6"; and
  empty paragraphs dropped. An anchor on a single line of text gives one paragraph.
- Left out: elements hidden with the layer eye (CANVAS-EL-027) or the `hidden` attribute, `script`,
  `style`, `template`, `noscript`, HTML comments, and form controls' values. What scripts make and
  CSS shows (`::before`, `text-transform`, `display: none` from a stylesheet) is not seen: the
  engine has no layout.
- A linked element inside gives its cached value, never followed further (LINK-VALUE-002).
- An instance's text is its rendered markup, so a component's text is included.

**Acceptance:**

- An anchor on a card with an `h3` "Pro" and a `p` "$12 a month" gives two paragraphs, the first
  in "Heading 3".
- An anchor on a `<table>` with a `<thead>` row gives `table` with `header: true`.
- An anchor on an `img` of an asset gives `picture` with the asset's bytes.

### CANVAS-LINK-008: Making a link from a canvas

- **Copy Link** on an element (its right-click menu and the layers panel's) makes or finds its
  anchor (as LINK-ANCHOR-002: an undoable step of the canvas) and puts on the clipboard the
  reference, the address `#/book/<workbook>/<canvas>?at=<anchor>` and the element as ordinary
  Copy does (CANVAS-EDIT). Opening the address shows the tab, flies to the element and selects it.
- The resolver's `list(part)` for a canvas gives its named anchors, then hidden ones, in page,
  frame and source order, each with its frame's name. `anchor(part, { frame, element })` makes or
  finds an element's anchor.
- The text form names a canvas anchor as a document's: `Design#Hero title`, `'Brand kit'#_Ref1`.
  A canvas has no address form.

**Acceptance:**

- Copy Link twice on one element makes one anchor, `_Ref1`.
- Pasting the link into a document shows the element's text as an inline link.

## Pictures

### CANVAS-LINK-009: Picture values

A canvas needs a fourth kind of value, so that an `img` can show a picture from another part and
a canvas picture can be linked: `{ type: 'picture', format, width, height, alt? }` with its bytes.
In a canvas link's `cached` the bytes are an asset of the canvas (CANVAS-MODEL-016), named by
`asset`: the `refreshLink` that brings a new picture adds it in the same batch, under an id the
caller supplies, and an asset that no link caches and no frame names any more is deleted in that
batch (the reverse restores both).

**Acceptance:**

- A link from an `img` to a document picture writes `src="asset:<id>"` and the picture's
  description as `alt`.
- Refreshing it with a new picture replaces the asset; the reverse brings back the old one.

## The app

### CANVAS-LINK-010: Linking an element

- **Paste Link.** With an element selected, a link copied in this workbook (LINK-UI-001) offers
  Paste Link in the canvas's Paste Special and right-click menu: `linkElement` on the selected
  element. Paste Link is disabled when the element cannot show the value (CANVAS-LINK-002).
  Ordinary paste of the same clipboard pastes a copy, with no link.
- **Link to Data…** in an element's right-click menu opens Insert Linked Content's dialog
  (LINK-UI-003) and links the selected element to the chosen place.
- A linked element shows, on the stage over the frame, a small link mark at its top-right corner,
  a warning mark when the link has an error, its error in words on hover (LINK-ERROR-002). Its
  right-click menu has Update Link, Open Source, Edit Links to Files…, and Break Link
  (LINK-UI-005); the design panel shows the source's text form.
- **Edit Links to Files** (File › Info, as LINK-UI-004) lists the canvas tab's links that some
  element uses, with Update Now, Open Source, Change Source and Break Link (breaking every use).

**Acceptance:**

- Paste Link on a selected `p` of a link to a sheet cell shows the cell's text in the `p`.

## What to add to spec/links/links.md

These are proposals for whoever owns spec/links/links.md; this file does not change it.

1. **Intro**: "Documents, sheets and canvases are both sources and consumers." A canvas's data shown
   in another canvas tab is a link too (each tab is its own engine handle).
2. **LINK-REF-001**: `part` may be a canvas tab; a link into a canvas always names an anchor (no
   address form).
3. **LINK-ANCHOR-001**: "In a canvas: an anchor on one element of a frame, following the element by
   its id (CANVAS-LINK-006)." Hidden canvas anchors are named `_Ref1`, … as a document's.
4. **LINK-VALUE-001**: a fourth kind, `{ type: 'picture', format, width, height, alt?, data }`,
   `format` one of `png`, `jpeg`, `gif`, `webp`, `svg`.
5. **LINK-VALUE-002**: a canvas anchor gives what CANVAS-LINK-007 says; a document anchor over
   exactly one picture, and a sheet's picture (not a chart: charts are drawn by the browser), give
   `picture`.
6. **LINK-VALUE-003**: `canvas.linkValue(anchor)`.
7. **Consumers of `picture`**: a document shows it as an inline picture (a linked block when it is
   alone in its paragraph); a sheet cell gives `#VALUE!` with `wrongKind`; a canvas shows it in an
   `img`. A `picture` in Word files is the content control of LINK-DOC-005 holding the picture.
8. **LINK-RESOLVE-001**: `list(part)` and `anchor(part, place)` take canvas tabs, the place being
   `{ frame, element }`.
9. **LINK-ERROR-002**: wording for `wrongKind` in a canvas, "This element can't show a table." and
   "Only a picture element can show a picture."
10. **LINK-UI-003**: Insert Linked Content lists canvas tabs and their anchors.
