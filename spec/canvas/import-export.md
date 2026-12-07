# Canvas: the workbook, import and export

A canvas as a tab of a workbook (decision 0033, `spec/docs/workbooks.md`), and every way a
canvas takes files in and gives them out, without a server: pictures, SVG, HTML files,
the frame clipboard and a local Storybook build in (PDF pages are specified but not built,
CANVAS-IO-015); PNG, JPG, SVG, PDF, HTML and the workbook file out. Imports end as operations of CANVAS-MODEL, CANVAS-EL, CANVAS-COMP and CANVAS-TOKEN;
each import is one batch and one undo step. Exports read the canvas and apply nothing.

Left out, because they need a server: website, GitHub, live-app and Context.dev imports, the web
capture clipboard format (a website import by another road), a Storybook at a URL, public image
URLs, and server rendering.

Stored data: canvas tab records and asset records in the workbook store (CANVAS-IO-001), the
`storybook` section of the canvas file (CANVAS-IO-018), and the `.uoffice` file (CANVAS-IO-011).

## The canvas in the workbook

### CANVAS-IO-001: A canvas tab

A workbook's third tab kind is the canvas (DOCS-BOOK-001). One engine handle serves one canvas
tab (README).

- **New Canvas** is in File › New after New Document and New Sheet, and in the tab bar's Add
  Document menu after New Sheet (DOCS-BOOK-004). It adds a canvas after the last tab, named
  "Canvas N" with the smallest N ≥ 1 that no tab of the workbook has (ignoring case), made by
  `Canvas.create()`, and shows it with the Select tool and the camera at zoom 1. It
  has no shortcut.
- Its tab shows a canvas icon. Rename, Duplicate, Move Left and Right, Tab Color, Move to Group
  and Delete work as for a document (DOCS-BOOK-005, -008). Duplicate copies the canvas's native
  file whole, versions, comments and assets included, as "X (2)"; what a copy of a library tab
  publishes is CANVAS-COMP's. A canvas cannot be hidden.
- **Stored.** In the version 1 `documents` store of `usual-office-documents`, a canvas tab is a
  record with `kind: "canvas"`, the name, order and optional group and colour fields of any tab,
  and as `content` its native file (CANVAS-MODEL-002) written with `assetData: false`. Each asset
  is a hidden record `{ kind: "canvas-asset", tab, asset, bytes }`, `bytes` a `Blob`, written once
  when the asset is first saved and removed when a save no longer has it. Opening the tab reads
  both into `Canvas.fromJson`. Deleting the tab deletes its asset records. Only the tab record
  shows in Home, counts, menus and routes.
- **Saving.** Edits save after paint, and flush when leaving the tab, hiding the page or choosing
  Save, as a sheet's do (DOCS-BOOK-003). Hiding, closing or reloading the page (`visibilitychange`,
  `beforeunload`, `pagehide`) writes at once, a write still in flight included, and writes again
  once the frames have sent the text they still hold (`uo:settle`). The save status in the top
  bar covers it.
- **Other browser tabs.** A tab showing the same canvas is told when it is saved elsewhere. With
  no unsaved edits of its own it reloads the canvas from storage, keeping its shown page, camera
  and the selection that still exists, and clears its undo history (CANVAS-STAGE-034); with
  unsaved edits it saves them first and then reloads. Renaming, moving or deleting the tab
  elsewhere updates the tab bar as for documents.
- Switching tabs keeps the top bar and status bar (DOCS-BOOK-004). The canvas's sidebars and Full
  Screen belong to the workbook; the camera of each page
  is kept for the session (CANVAS-STAGE-003).

**Acceptance (Chromium):**

- File › New › New Canvas on a workbook with "Document 1" and "Canvas 1" adds "Canvas 2" and
  shows it with one page, "Page 1".
- A canvas with a 2 MB picture saves; the tab record's `content` has no `data` field, and one
  `canvas-asset` record holds the 2 MB `Blob`. Reloading the page shows the picture.
- Removing the picture's frame and the asset, then saving, removes the asset record.
- Duplicating a canvas gives "Canvas 1 (2)" with equal frames and versions.
- Editing the canvas in one browser tab updates it in a second tab showing it.

### CANVAS-IO-002: Its address

`#/book/<workbook>/<tab>` shows a canvas (DOCS-BOOK-002). It can add `?page=<page>` to show that
page and `&frame=<frame>` (or `?frame=` alone, which shows the frame's page) to select and fly to
that frame, or `?at=<anchor>` to show and select an anchored element (CANVAS-LINK-008). While
the canvas shows, the address follows the shown page, replacing the history entry rather than
adding one. A page, frame or anchor that is not there is ignored: the canvas opens at its first
page. CANVAS-PROTO-019 adds `present`.

- **Copy Link** (⌘L) copies the address of the one selected frame, else of the shown page, as a
  full URL. **Copy Link to Page** (the page menu) and **Copy Link to Frame** (the frame menu) do
  the same for their page or frame.

**Acceptance:**

- Opening `#/book/w/t?frame=f9` shows `f9`'s page with `f9` selected and fitted.
- Changing page twice and pressing the browser's Back leaves the workbook (no history entry per
  page).
- ⌘L with a frame selected puts `…#/book/<w>/<t>?page=<p>&frame=<f>` on the clipboard.

## Export

### CANVAS-IO-003: File › Export and the Export dialog

For a canvas, File › Export's first item is **This Canvas** (DOCS-BOOK-007), a submenu:

- Download as PNG Image (.png)
- Download as JPEG Image (.jpg)
- Download as SVG (.svg)
- Download as PDF (.pdf)
- Download as Web Page (.html)
- Download as Usual Office Workbook (.uoffice): the tab alone as a workbook file (DOCS-BOOK-010)

The first five open the **Export** dialog with that format chosen; Export… (⇧⌘E) and the frame
menu's Export… open it with the last format used. The dialog, as the app's dialogs
(DOCS-MENU-002), has:

- **Frames**: the shown page's frames in reading order (CANVAS-MODEL-021, hidden ones included),
  each with a checkbox, its name and W × H, and Select All and Clear. The selected frames start
  ticked, else the visible ones.
- **Format**: PNG, JPG, SVG, PDF, HTML.
- **Scale** (PNG and JPG): 0.5x, 1x, 2x, 3x, 4x and Custom (a box taking 0.1 to 4 with up to two
  decimals, written "1.5", "1.5x", "3×" or "0,5"). 2x at first.
- **As** (PNG, JPG and SVG with two or more ticked): Separate Files, or One Image (the ticked
  frames as they lie on the page, CANVAS-IO-004).
- **Export**, the default button, is off while nothing is ticked, and for a PDF of more than 40
  frames, saying "A PDF holds at most 40 frames."

One file downloads as itself. Several files download as one `.zip` named "<tab> - <page>.zip".
The last format and scale are remembered per browser. While it works, the dialog shows
"Exporting…" and Escape stops it. (doop: `shared/exportScale.ts`, `src/lib/exportSettings.ts`.)

**File names**: the frame's name with every character other than letters, digits, `_`, `-` and
space removed and trimmed ("Frame" when nothing is left), then `@<scale>x` unless the scale is 1
(`Hero@2x.png`, `Hero@0.5x.png`), then the extension. One Image is named after the page. Names in
a zip that repeat get " (2)", " (3)", ….

**Acceptance:**

- With two frames selected, Export… ticks those two; Export as PNG 2x with Separate Files
  downloads `<tab> - <page>.zip` with `A@2x.png` and `B@2x.png`.
- Custom "0,5" exports at 0.5x, named `A@0.5x.png`.
- Ticking 41 frames with PDF chosen turns Export off with the message.

### CANVAS-IO-004: PNG and JPG

A frame is rendered as an **export image**:

1. Its render form (CANVAS-EL-009), with every `asset:` reference given as a `data:` URL, loads
   in an off-screen iframe at the frame's size, sandboxed as on the stage, with the frame runtime
   (CANVAS-EDIT).
2. The runtime waits for the load event, `document.fonts.ready` and two animation frames (at most
   10 s in all), then serializes the live document: scripts, the runtime and `data-uo-id` removed, each
   `<canvas>` replaced by an image of its pixels, form values written into their attributes,
   viewport units and media queries settled at the frame's size, and every stylesheet, image and
   font it uses inlined as `data:` URLs. So what scripts made at load is in the image.
3. That document is put in an SVG `<foreignObject>` of the frame's size, drawn onto a canvas at
   the scale, over white for JPG (PNG keeps transparency), and encoded; JPG at quality 0.9.

(doop: `src/lib/frameRaster.ts`, minus its server fallback.)

- **One Image** draws each ticked frame's export image at its place on the page, turned by its
  rotation, in stack order, over the page's background (transparent without one, white for
  JPG), cropped to the ticked frames' combined box (turned frames' axis-aligned boxes).
- **Limits.** An image is at most 16,384 px on a side and 64,000,000 pixels. When the scale would
  pass either, the scale is lowered to fit, to two decimals, and the result says "Exported at
  1.37x to fit." An image that would need a scale below 0.1 is refused: "This is too large to
  export as one image."

**Acceptance (Chromium):**

- A 640 × 480 frame at 2x gives a 1280 × 960 PNG whose pixels match the stage's at 2x.
- A frame whose script writes "Loaded" into the page at load exports with "Loaded".
- A 10,000 × 10,000 frame at 2x exports at 0.8x (8,000 × 8,000) and says so.
- One Image of frames at (0, 0) and (1000, 500), each 100 × 100, at 1x is 1100 × 600.

### CANVAS-IO-005: SVG

SVG export writes the export image's SVG (step 3 of CANVAS-IO-004) as the file, at 1x: a
self-contained `<svg>` holding the frame in a `<foreignObject>`, with no scale. One Image holds
one `<foreignObject>` per frame, each placed and turned, over a `<rect>` of the page background.
It is a picture of HTML, not editable vector art.

**Acceptance:**

- An exported SVG opened in Chromium from a `file:` URL shows the frame, its pictures and fonts,
  with no network request.

### CANVAS-IO-006: PDF and Print

PDF uses the app's print path (DOCS-PRINT-002): a print preview with one PDF page per frame, at
the frame's size in CSS px, in the order of the dialog (reading order). Each page holds the
frame's render form (assets as `data:` URLs) in an iframe sandboxed as on the stage, so text stays
text. "Print" in the preview hands it to the browser's print, where Save as PDF writes the file,
suggested the frame's name for one frame, else the tab's.

- A page is at most 19,200 px on a side: a larger frame is scaled down to fit, never below 0.1;
  below that it is left out and the preview says "X is too large for a PDF page."
- At most 40 frames.
- Frames print unrotated, each its own page.
- File › Print (⌘P) opens the same preview for the shown page's visible frames in reading order.

**Acceptance (Chromium):**

- A PDF of three frames of different sizes has three pages of those sizes, in reading order, with
  selectable text.
- A 30,000 px wide frame prints on a page 19,200 px wide.

### CANVAS-IO-007: HTML

HTML export writes each frame as one `.html` file: the render form with no `data-uo-id`, no
runtime slot, every `asset:` reference as a `data:` URL, the canvas's font faces composed
(CANVAS-MODEL-017) with `data:` sources, and the Google Fonts faces the app holds for families the
frame names inlined the same way. Component instances are expanded and the token block composed,
as the render form has them. Opened from disk, it shows the frame with no request to the app.

**Acceptance:**

- An exported frame with a picture asset and a canvas font opens from a `file:` URL with both
  shown.
- The exported file contains no `asset:` and no `data-uo-id`.

### CANVAS-IO-008: Exporting one element, and Copy as PNG

- **An element** (its Export section in the Design pane, or its menu, CANVAS-EDIT) exports as
  PNG, JPG or SVG: the frame's export image cropped to the element's box as the frame runtime
  measures it (CANVAS-AGENT-028), rounded outward to whole px and cut to the frame. An element
  wholly outside the frame is refused: "This layer is outside its frame." Its file name is
  "<frame> - <element name>" then the scale and extension.
- **Copy as PNG** (⇧⌘C) puts on the clipboard, at the remembered scale, the picked element, else
  the one selected frame, else One Image of the selected frames. It writes the clipboard at once
  with an image that is still being made, so Safari allows it.

**Acceptance (Chromium):**

- Exporting a 200 × 80 button at 2x gives a 400 × 160 PNG of the button alone.
- ⇧⌘C on a frame puts an `image/png` of the frame on the clipboard.

### CANVAS-IO-009: What cannot be read

Exports inline everything they draw, so a resource the app cannot read cannot be drawn: an image,
stylesheet or font at another site that does not allow reading by CORS, or that fails or takes
more than 15 s. Then:

- the export still completes; an unreadable image is left out (its box keeps its size and what is
  behind shows), an unreadable stylesheet is left out, and text in an unreadable font uses the
  next family of its stack;
- the result says "Exported. 2 pictures from other sites couldn't be included." (or stylesheets,
  or fonts), and the Export dialog's Details lists their URLs.

No export goes through a server or proxy. Canvas assets are always readable.

**Acceptance (Chromium):**

- A frame with an `<img>` from a host that sends no CORS header exports as PNG without it, and the
  message counts one picture.
- A frame using only canvas assets exports with no message.

### CANVAS-IO-010: Choosing tabs

In File › Export › Choose Tabs… (DOCS-BOOK-009), a canvas tab is listed with its icon:

- Canvases only: PDF (.pdf) and Usual Office Workbook (.uoffice).
- Canvases with documents or sheets: PDF (.pdf) and Usual Office Workbook.
- A canvas in a PDF gives every page's visible frames, page by page in reading order, each on a PDF
  page of its own size (CANVAS-IO-006); the PDF holds at most 40 canvas frames, and the dialog
  says "A PDF holds at most 40 canvas frames." and turns Export off beyond that.

**Acceptance:**

- Ticking a document and a canvas offers PDF and Usual Office Workbook only.
- The PDF of a document of 2 pages and a canvas of 3 frames has 5 pages, in tab order.

### CANVAS-IO-011: The canvas in a workbook file

In a `.uoffice` file (DOCS-BOOK-010) a canvas tab is `{ "kind": "canvas", "id", "name",
"canvas" }`, with `group` and `color` when set, `canvas` being its native file with asset data
(CANVAS-MODEL-002). Opening the file makes the canvas tab and its asset records. Versions,
comments and assets are kept. A component library link to a tab left out of the file is as
CANVAS-COMP says.

**Acceptance:**

- Download a copy of a workbook with a canvas, open the file: the canvas has the same pages,
  frames, versions and pictures.
- A file whose canvas is not a valid canvas file is refused with "This file isn't a Usual Office
  workbook." and nothing is made.

## Import

### CANVAS-IO-012: Where imports land

Files reach the canvas by Insert › Picture… (⇧⌘K, pictures and SVG), Insert › Video… (MP4 and
WebM), Insert › Import… (pictures, videos, SVG, HTML and font files, several at once), dropping files (or a folder) on the stage, and pasting.
A picker's file input is in the document (out of sight) while it is open, so a test driver can
set its files, and is removed when it closes. In a picker or a drop, each file becomes:

| File                                                                | Becomes                                                                                        |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| PNG, JPEG, GIF, WebP, AVIF                                          | a picture (CANVAS-IO-013)                                                                      |
| MP4 (`.mp4`, `.m4v`), WebM (`.webm`)                                | a video (CANVAS-IO-013)                                                                        |
| SVG (`.svg`, or SVG text on the clipboard)                          | a vector (CANVAS-IO-014)                                                                       |
| PDF                                                                 | nothing yet (CANVAS-IO-015 is not built); it is reported as not supported yet                  |
| HTML (`.html`, `.htm`)                                              | a frame (CANVAS-IO-016)                                                                        |
| WOFF2, WOFF, TrueType, OpenType (`.woff2`, `.woff`, `.ttf`, `.otf`) | a canvas font, no frame (CANVAS-IO-013); one an HTML file of the same drop uses is that file's |
| anything else                                                       | nothing; it is reported ("it isn't a picture, video, SVG, HTML or font file")                  |

- All the files of one pick, drop or paste land as **one batch**, in a row, in this order: vectors,
  HTML frames, pictures and videos, each kind in the order given. Items are 40 design px apart,
  top-aligned, the row centred on the stage's centre (picker, paste) or the drop point.
- Files that fail are left out, the rest land, and one message names each failure and why: "2
  files couldn't be imported: plan.pdf (PDF isn't supported yet), huge.png (over 20 MB)."
- The new frames are selected; a batch that makes no frame (fonts alone) keeps the selection.
- The message names the fonts added and those already on the canvas before the failures: "2 fonts
  added: Segoe Sans, Segoe Serif. Inter 400 is already on the canvas."
- A picture or video dropped onto an unlocked frame, or pasted with an element picked, goes into
  that frame (CANVAS-EDIT-033, CANVAS-EDIT-039); every other import lands on the page.

**Acceptance:**

- Dropping `a.png`, `b.svg` and `c.html` makes, left to right, the vector, the HTML frame and the
  picture, one undo step.
- Dropping a `.txt` file adds nothing and names it.

### CANVAS-IO-013: Pictures, videos and fonts

A picture file becomes an asset (CANVAS-MODEL-016) and a standalone frame named after the file
without its extension ("Pasted image" or "Dropped image" when it has no name), whose source is
`<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body><img data-uo-drawing="image" src="asset:<id>" alt="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;"></body></html>`.
Its size is the picture's pixel size, scaled down so the longer side is at most 900, each side at
least 40 and whole px; 512 × 512 when the size cannot be read. The asset keeps the full picture.
A picture over 20 MiB is refused. A pasted picture with the same bytes as an asset of the canvas
uses that asset. (doop: `MAX_PASTE_DIM`, `IMAGE_ROW_GAP`.)

**Videos.** An MP4 or WebM file becomes a `video/mp4` or `video/webm` asset and a standalone
frame named after the file without its extension ("Video" when it has no name), whose `body`
holds `<video data-uo-drawing="image" src="asset:<id>" autoplay muted loop playsinline
style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;">`, with the
same `head` as a picture's. Its size is the video's, from its metadata within 5 s, scaled as a
picture's is; 640 × 360 when it cannot be read. The type comes from the bytes: `ftyp` at byte 4
(not a picture brand such as `avif` or `heic`) is MP4; an EBML header whose doc type is `webm`
is WebM. Other bytes are refused ("it isn't an MP4 or WebM video"), as is a video over 100 MiB
("over 100 MB").

**Acceptance:**

- Pasting a 3000 × 1500 PNG named `chart.png` makes "chart", 900 × 450, holding the full
  3000 × 1500 asset.
- A 10 × 2000 PNG is 40 × 900.
- Pasting the same picture twice makes two frames and one asset.
- Importing `clip.mp4` (1920 × 1080) makes "clip", 900 × 506, playing muted on a loop.

**Fonts.** A font file dropped anywhere on the stage (on a frame or a picked picture too), or
imported, becomes a font asset (CANVAS-MODEL-016, -017) named after the file, and inserts
nothing on the page. Its type comes from the bytes (`wOF2`, `wOFF`, `\0\1\0\0` or `true`,
`OTTO`); other bytes are refused ("it isn't a font file"), as are a font collection ("font
collections aren't supported") and a file over 10 MiB ("over 10 MB"). Its face is the file's:
the engine reads a TrueType, OpenType or WOFF file; the app opens a WOFF2 file's tables with the
browser's Brotli `DecompressionStream` where it has one and gives the engine their face. A family
with no letter or digit (a name table blanked to ".") is not read.

- The files whose face is not wholly read ask for it in one **Add Font(s)** dialog, a row per file
  under its file name: Family, Weight (a number 1–1000, or a variable range such as `100 900`),
  Style (Normal, Italic) and Variation settings (optional, as `"opsz" 36`; curly quotes are
  taken as straight and a bare four-letter tag is quoted). Each is prefilled with what was read, the rest from the file name:
  folder parts flattened into it with `_` and a build hash (a last part of letters and digits,
  in both cases or hexadecimal) dropped, words split at `-`, `_` and case changes, trailing weight
  and style words taken (Thin 100, ExtraLight 200, Light 300, Regular 400, Medium 500, SemiBold
  600, Bold 700, ExtraBold 800, Black 900, `700italic`, Italic, Variable `100 900`), else 400
  Normal. Add stays disabled until every row is a valid face. Cancel leaves those files out,
  without a failure; the batch's other files land.
- A file whose bytes a font asset of the canvas has is that face, and is not asked for. A face
  whose family (ignoring case), weight and style the canvas or the same batch has already is not
  added again (no `duplicate_font`). Both are named as already on the canvas.
- The fonts are in the batch with the import's frames, one undo step. They then show under
  "Canvas fonts" in the font picker and render in frames that name the family (CANVAS-MODEL-017).

**Acceptance:**

- Dropping `Inter-Variable.ttf` (a `wght` axis 100–900) adds "Inter" `100 900` normal with no
  dialog, no frame and the selection kept; Undo removes it.
- Dropping `themes_dist_assets_Segoe-sans-CpJSTQv1.woff2` whose name table is blanked asks once,
  prefilled "Segoe Sans", its read weight, Normal.
- In a browser without Brotli streams, dropping `Lora-BoldItalic.woff2` and `Lora-Regular.woff2`
  asks in one dialog, prefilled Lora 700 Italic and Lora 400 Normal.
- Dropping the same font file again adds nothing and says it is already on the canvas.

### CANVAS-IO-014: SVG

An SVG becomes a standalone frame of editable layers, named after the file, or "Vector" for SVG
text from the clipboard. (doop: `src/lib/svgImport.ts`.)

- **Reading.** It is parsed as `image/svg+xml`; one that does not parse is refused ("This SVG
  can't be read."). Its size is its `width` and `height` in px (other units converted), else its
  `viewBox` size, else 300 × 150, then scaled down as a picture is (CANVAS-IO-013).
- **Cleaning** (the one cleaning on store): `script` and `foreignObject`
  elements, every `on*` attribute and every `javascript:` value are removed. Base64 `data:` images
  become picture assets and their references `asset:<id>`; any other `data:` value is removed.
- **Layers.** Each `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon` and `path` becomes a
  path with its transforms baked into absolute coordinates, as its own
  `svg data-uo-drawing="path"` placed in percentages of the frame, so resizing the frame scales the
  drawing; each `g` a `div data-uo-drawing="group"`; `use` is expanded; `text` becomes
  `data-uo-drawing="text"`; `image` becomes `img data-uo-drawing="image"`. Gradients, patterns,
  clips, masks and markers go in one `svg data-uo-defs`, ids kept so references work. Paint,
  stroke, opacity and their presentation attributes and styles are kept.
- **Limits.** At most 6,000 layers and 20,000 elements. A larger SVG is imported as one picture
  instead: an `image/svg+xml` asset in a picture frame (CANVAS-IO-013).

**Acceptance:**

- An SVG with a rotated `rect` and a `circle` in a `g` imports as a group of two paths that look
  the same as the original drawn as a picture (pixel match within 1%).
- `<svg onload="…"><script>…</script>` imports with neither.
- An SVG with an embedded base64 PNG imports with one picture asset and no `data:` in the source.
- An SVG of 7,000 paths imports as one picture frame.

### CANVAS-IO-015: PDF pages

**Not built: needs a PDF library, which needs approval.** Nothing else depends on this
requirement, and no acceptance test covers it.

A PDF becomes one frame per page, named "<file name> – Page N", each its page's printed size in
pt × 96 / 72, rounded to whole px, on a white body. (doop: `src/lib/pdfImport.ts`,
`src/lib/sfnt.ts`.)

- Vector artwork is imported through the SVG layers of CANVAS-IO-014. Text is text: positioned
  `data-uo-drawing="text"` elements with their font, size and colour, in the PDF's reading order.
  Pictures become picture assets.
- Embedded fonts become font assets (CANVAS-MODEL-017), named after the font without a subset
  prefix (`ABCDEF+Inter` is "Inter"); their tables are repaired where a browser would refuse them;
  a face that clashes with an existing one but differs in bytes takes "<family> 2".
- Limits: the first 50 pages are imported, and the message says "Only the first 50 pages were
  imported." A page of more than 6,000 layers or 20,000 elements is imported as a picture of the
  page at 2x. A PDF with a password is refused ("it has a password").
- Reading PDF needs a PDF library. doop uses mupdf, which is AGPL and an external dependency: a
  builder must not add mupdf, or any other PDF library, without the user's approval. Until then
  PDF files are reported as not supported yet (CANVAS-IO-012).

**Acceptance:** none until a library is approved.

### CANVAS-IO-016: HTML files

An HTML file becomes a frame (not standalone) named after the file without its extension, whose
source is the file's text: decoded by its BOM, else the `charset` its `meta` declares, else UTF-8.

- **Size.** 1280 wide; its height is measured as CANVAS-AGENT-029 measures `height`, at most
  6,000; 800 when measuring is refused.
- **Files beside it.** When several files or a folder are imported together, an HTML file's
  relative references to them are kept working: pictures, videos and fonts named by `src`,
  `href`, `srcset`, `poster` (a `video`'s and its `<source>`s included) or CSS `url()` become assets referred to as `asset:<id>`; a
  `<link rel="stylesheet">` to one of them is replaced by a `<style>` with its text (its own
  relative `url()`s treated the same); a `<script src>` to one becomes a `<script>` with its text.
  A font an `@font-face` rule names takes that rule's family, weight, style and
  `font-variation-settings` (when they are valid, CANVAS-MODEL-017). Other references stay as
  written.
- **Embedded data.** Base64 `data:` pictures and fonts become assets and their references
  `asset:<id>`. A file with any other base64 data is refused ("it has embedded data"), as the
  canvas refuses inline data (CANVAS-AGENT-021).
- Over 3,000,000 bytes after this (CANVAS-EL-035) it is refused ("it is over 3 MB").
- Scripts are kept and run in the frame's sandbox.
- **Pasted text** that begins, after white space, with `<!doctype html` or `<html` (any case)
  imports as an HTML file named "Pasted HTML". Other plain text pasted on the page does nothing
  here (CANVAS-EDIT has text pasted into elements).

**Acceptance:**

- Dropping a folder with `index.html`, `style.css` and `logo.png` makes one frame showing the
  logo, with a `<style>` holding the stylesheet and `src="asset:…"`.
- A file with `<img src="data:image/png;base64,…">` imports with one asset and no `data:`.
- Pasting `<!DOCTYPE html><html>…` makes "Pasted HTML", 1280 wide.

### CANVAS-IO-017: The frame clipboard

- **Copy** (⌘C) with frames selected keeps, in this browser's storage, their records
  (CANVAS-MODEL-002, without versions or approval), their places relative to their combined box's
  top-left, and the assets they use with bytes, until the next copy. It puts on the system
  clipboard `text/html`: `<meta name="uo-clipboard" content="frames <token>">` (as CANVAS-EDIT-039
  marks copied elements) followed by the frames' sources one after another, and `text/plain`: the
  sources alone. (doop:
  `src/lib/frameClipboard.ts`.)
- **Cut** (⌘X): Copy, then `deleteFrame` of the unlocked selected frames in the same batch; locked
  ones stay.
- **Paste** (⌘V), when the clipboard's HTML starts with that `meta` and its token is in this
  browser's storage, adds the frames as one batch: `addAsset` for each asset the canvas lacks,
  then `addFrame` for each frame with a new id, its name, size, rotation, `hidden`, `standalone`
  and source. The group is centred on the stage's centre; the ground menu's Paste puts its top-left
  at the click. When an asset id is in use for other bytes, the asset gets a new id and the
  pasted sources' `asset:` references follow it. Interaction targets between pasted frames are
  rewritten as CANVAS-PROTO-010 says for copies. The pasted frames are selected.
- **Paste Over** (⇧⌘V) centres the group over the selected frames' combined box.
- **Paste to Replace** (⇧⌘R) replaces each unlocked selected frame: its `deleteFrame` and the
  group added with its top-left at that frame's top-left, on its page, at its stack place
  (`index`). One batch for all.
- A token that is not in this browser's storage (copied in another browser) pastes the HTML as an
  HTML file (CANVAS-IO-016). Copied elements pasted with no frame selected are
  CANVAS-STAGE-035's.

**Acceptance:**

- Copy two frames, paste into another canvas tab of the workbook: two frames with equal sources,
  their picture assets added, one undo step.
- Copy in tab A of the same browser and paste in tab B works; pasting the same clipboard in
  another browser makes an HTML frame of the first source.
- Paste to Replace with three frames selected, one locked, replaces two.
- Cut with a locked frame selected leaves it.

### CANVAS-IO-018: Storybook from a local folder

Insert › Storybook… imports components from a Storybook build on this device: the person picks a
`storybook-static` folder (a directory picker). (doop: `shared/storybookIndex.ts`,
`shared/storybookCapture.ts`, `shared/storybookAcquire.ts`, `shared/storybookKit.ts`.)

- **Running it.** The build runs in a hidden iframe sandboxed with `allow-scripts` and without
  `allow-same-origin`, so its scripts never reach the app. The app gives it the folder's files
  (its `iframe.html`, scripts, modules, styles, pictures, fonts, `index.json`) from the folder,
  not the network. A folder without `index.json` (or `stories.json`) is refused: "This folder
  isn't a Storybook build."
- **Choosing.** `index.json` (v4, v5) or `stories.json` (v3, v6) lists stories (not docs), grouped
  by title into components, each named by its title's last part (more of the path when two
  clash). The dialog lists them with checkboxes and Select All, each with its base story:
  `Default`, `Primary`, `Basic` or `Playground`, else its first, which the person may change.
  At most 60 components per import.
- **Capturing** (inside the story's iframe): the story's root element (`#storybook-root`, `#root`
  before v7, else the largest visible portal), cloned without scripts or framework ids; the CSS
  rules from the CSSOM that can apply to it, with their `@media`, `@supports`, `@container` and
  `@layer` wrappers (layers flattened), the keyframes and `@font-face` rules it uses; custom
  properties resolved in light and, when the Storybook has one, dark. At most 400 KB of CSS per
  component.
- **Props and variants.** From the story's arg types: options of 2 to 12 values and booleans
  become variant props, each value rendered once (at most 24 renders a component); string args
  shown as text become text props. Variant CSS is what differs between renders.
- **Writing**, one batch: colour custom properties become colour tokens, `--radius*` radius
  tokens, `--font-*` family lists font-family tokens, dark values a `dark` theme (CANVAS-TOKEN
  `createToken`, `setToken`, `createTheme`); fonts the CSS uses become font assets; each component
  is a `createComponent` with `from: { html, css }`, or, when this folder imported it before and
  its content hash changed, an `updateComponent` (CANVAS-COMP). Tokens and components of the same
  name that this import did not make are left alone; an unchanged hash is skipped.
- **The record.** The canvas file's `storybook` section (CANVAS-MODEL-002) is `{ sources:
[StorybookSource] }`, a source being `{ id, folder, importedAt, components: [{ title, story,
component, hash }], tokens: [token id] }`, `folder` the folder's name. The import's batch ends
  with `{ type: 'setStorybookSource', id, folder, importedAt, components, tokens }`, which adds
  the source with that id or replaces it, and emits `canvas.changed` (`id` the source); its
  reverse puts the old record back. Choosing Storybook… again offers "Sync from <folder>", which
  asks for the folder again and re-imports what was picked.

**Acceptance (Chromium, the fixture build `spec/acceptance/fixtures/storybook-static`):**

- Importing Button and Card makes two components, the Button with a `variant` prop of its 3
  options, and the colour tokens of its theme, one undo step.
- A script in the build that reads `parent.document` throws a security error.
- Syncing after the Button's CSS changed updates Button and skips Card.
- A folder without `index.json` is refused with the message.
