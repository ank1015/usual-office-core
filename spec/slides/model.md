# Slides: the model

What a deck holds outside the objects on its slides: the deck itself, its size, masters, layouts
and slides, placeholders and how they inherit, backgrounds, sections, notes, headers and
footers, custom shows, assets, fonts, document properties and the native file. The objects
themselves are SLIDES-SHAPE's, text is SLIDES-TEXT's and the theme is SLIDES-THEME's.
Everything here goes through `deck.apply(op | op[], context)` with the contract of
`spec/slides/README.md`.

Stored data: the native deck file (SLIDES-MODEL-002).

### SLIDES-MODEL-001: The deck

A deck holds, in this order: its slide size, its themes, its masters with their layouts, its
slides, its sections, its custom shows, its notes and handout masters, its assets and fonts, its
comments (SLIDES-AGENT-012), its show settings (SLIDES-SHOW-001), its plugins (SLIDES-PLUGIN),
its document properties, and the parts it keeps without modelling them (SLIDES-PPTX-004). It has
no name of its own. Its name is the workbook tab's.

`Deck.create(options?)` makes a new deck. With no options it has:

- the size 1280 × 720 (widescreen 16:9);
- one theme `t1`, "Usual" (SLIDES-THEME-007);
- one master `m1`, "Usual", using `t1`, with the five master placeholders (SLIDES-MODEL-007);
- the eleven layouts of SLIDES-MODEL-005, ids `l1` to `l11` in that order, all on `m1`;
- one slide `s1` on `l1` (Title Slide), with empty title and subtitle placeholders.

`options.size` (`'widescreen'`, `'standard'`, or `{ width, height }`) changes the size.

Limits for a whole deck: at most 5,000 slides, 50 masters, 1,000 layouts, 5,000 objects on one
slide, layout or master, 100,000 objects in all, and 5,000 assets of at most 2 GiB together. A
batch that would pass one is refused with `too_large`, and the message names the limit.

**Acceptance:**

- `Deck.create()` then `deck.slides()` gives one slide `s1` with layout `l1`, and
  `deck.layouts()` gives eleven layouts in the order of SLIDES-MODEL-005.
- `Deck.create({ size: 'standard' })` has the size 960 × 720.
- Adding a 5,001st slide is refused with `too_large`, and the deck is unchanged.

### SLIDES-MODEL-002: The native file

`deck.toJson(options?)` writes, and `Deck.fromJson(json, assetData?)` reads, one JSON object:

```
{
  format: 'usual-office/slides', version: 1,
  revision,                     // the deck's revision (SLIDES-AGENT-003)
  size:        { width, height, kind },  // SLIDES-MODEL-003
  notesSize:   { width, height },
  themes:      [Theme],         // SLIDES-THEME-001
  masters:     [Master],        // SLIDES-MODEL-004, each with its layouts in order
  slides:      [Slide],         // in show order (SLIDES-MODEL-006)
  sections:    [Section],       // SLIDES-MODEL-011
  shows:       [CustomShow],    // SLIDES-MODEL-014
  notesMaster: NotesMaster,     // SLIDES-MODEL-012
  handoutMaster: HandoutMaster | null,
  assets:      [Asset],         // SLIDES-MODEL-015
  fonts:       [FontFace],      // SLIDES-MODEL-016
  comments:    [Thread],        // SLIDES-AGENT-012
  showSettings: ShowSettings,   // SLIDES-SHOW-001
  plugins:     [Plugin],        // SLIDES-PLUGIN-002
  properties:  Properties,      // SLIDES-MODEL-017
  kept:        [KeptPart]       // SLIDES-PPTX-004
}
```

- Lengths in the file are whole EMU, so a .pptx round trip never drifts. Font sizes are
  hundredths of a point and angles are 60,000ths of a degree, as in DrawingML. The API's units
  (README) are converted on the way in and out.
- Fields that hold their default are left out. A reader takes a missing field as its default.
- `options.assetData` (default `true`) writes every asset's bytes as base64 under `assetData`.
  `false` writes the list of asset ids and their SHA-256, for the workbook's asset store
  (CHANGE-ASSET-003).
- `Deck.fromJson` refuses with `invalid_file` a file with another `format`, a `version` other
  than 1, a broken reference (a slide's layout, a layout's master, a master's theme, an asset
  id), or a duplicated id. A file naming an asset whose bytes are missing opens: the object
  shows an empty box until the bytes come (as CANVAS-MODEL-002).
- `toJson` then `fromJson` then `toJson` gives the same text.

**Acceptance:**

- `Deck.create()` round-trips through `toJson` and `fromJson` with an equal second `toJson`.
- A file whose slide names a missing layout is refused with `invalid_file`.
- A deck with a picture written with `assetData: false` and opened without the bytes lists the
  picture's asset in `deck.missingAssets()`.

### SLIDES-MODEL-003: Slide size

`setSlideSize { width, height, scale? }` changes the size of every slide, layout and master.

- `width` and `height` are from 96 to 5,376 (1 to 56 inches).
- `kind` may be given with the size, and is otherwise worked out from it: `widescreen`
  (1280 × 720), `standard` (960 × 720), `a4` (1040 × 720, PowerPoint's "A4 Paper") or `custom`.
  `letter` has standard's size, so it is only set, or kept from a .pptx's `type`.
- `scale` is `'none'` (default), `'maximize'` or `'fit'`, PowerPoint's two choices when the
  aspect ratio changes. `fit` scales every object by the smaller ratio and centres it,
  `maximize` by the larger. Both scale positions, sizes, font sizes and line widths. `none`
  keeps every object where it is.
- Portrait is a height larger than the width.

**Acceptance:**

- `setSlideSize { width: 960, height: 720, scale: 'fit' }` on a widescreen deck with a 1280-wide
  picture makes the picture 960 wide, centred vertically.
- `setSlideSize { width: 50 }` is refused with `invalid_value`.
- Its reverse gives back every object's exact position.

### SLIDES-MODEL-004: Masters

A master has an `id`, a `name`, a `theme`, a colour map (SLIDES-THEME-003), text styles for
titles, bodies and other text (SLIDES-TEXT-012), a background, its objects (placeholders and
others), header and footer settings, and `preserve` (kept when no slide uses it). Its layouts
follow it, in order.

- `addMaster { id, name, theme, from? }` adds a master after the last one. `from` copies another
  master with its layouts; the copies' ids are given in `layoutIds`, in order.
- `updateMaster { master, set: { name?, theme?, colorMap?, preserve?, textStyles? } }`.
- `deleteMaster { master }` is refused with `in_use` while a slide uses one of its layouts, and
  with `invalid_value` when it is the last master.
- A master's text styles are set per level, 1 to 9, with SLIDES-TEXT-002 and -003's properties.

**Acceptance:**

- `addMaster` with `from: 'm1'` gives a master with eleven layouts that equal `m1`'s.
- Deleting `m1` while slides use `l1` is refused with `in_use`.

### SLIDES-MODEL-005: Layouts

A layout has an `id`, a `name`, a `kind` (DrawingML's slide layout type, such as `title`,
`obj`, `twoObj`, `secHead`, `blank` or `cust`), its master, a background, its objects,
`showMasterShapes` and `preserve`. The eleven layouts of a new master, in order, with their
placeholders:

| Layout                  | Kind             | Placeholders                                              |
| ----------------------- | ---------------- | --------------------------------------------------------- |
| Title Slide             | `title`          | centre title, subtitle, date, footer, slide number        |
| Title and Content       | `obj`            | title, content, date, footer, slide number                |
| Section Header          | `secHead`        | title, body, date, footer, slide number                   |
| Two Content             | `twoObj`         | title, two content, date, footer, slide number            |
| Comparison              | `twoTxTwoObj`    | title, two body, two content, date, footer, slide number  |
| Title Only              | `titleOnly`      | title, date, footer, slide number                         |
| Blank                   | `blank`          | date, footer, slide number                                |
| Content with Caption    | `objTx`          | title, content, body, date, footer, slide number          |
| Picture with Caption    | `picTx`          | title, picture, body, date, footer, slide number          |
| Title and Vertical Text | `vertTx`         | title, vertical body, date, footer, slide number          |
| Vertical Title and Text | `vertTitleAndTx` | vertical title, vertical body, date, footer, slide number |

Their positions follow PowerPoint's default layouts for the slide size. They are listed in
SLIDES-THEME-007.

- `addLayout { id, master, name, kind?, at?, from? }` adds a layout to a master, at index `at`
  (default the end), empty or as a copy of `from`.
- `updateLayout { layout, set: { name?, kind?, showMasterShapes?, preserve? } }`.
- `moveLayout { layout, to }` reorders a layout within its master.
- `deleteLayout { layout }` is refused with `in_use` while a slide uses it, and with
  `invalid_value` when it is its master's last layout.

**Acceptance:**

- A new deck's `l2` is "Title and Content" with three placeholders shown on slides (title,
  content) and the three footers.
- `deleteLayout { layout: 'l1' }` on a new deck is refused with `in_use`, because `s1` uses it.

### SLIDES-MODEL-006: Slides

A slide has an `id`, its layout, `hidden`, a background (or none, to inherit), `showMasterShapes`,
an optional colour map override, its objects back to front, its notes (SLIDES-MODEL-012), its
transition and animations (SLIDES-MOTION), and its revision.

- `addSlide { id, layout, at? }` adds a slide at index `at` (default the end). It gets one empty
  placeholder for each placeholder of the layout that a slide shows (title, body, content,
  picture and the like, but not date, footer and slide number, which follow SLIDES-MODEL-013).
  The placeholders' ids are `<id>-<n>`, n from 1 in the layout's order, unless `placeholderIds`
  gives them.
- `duplicateSlides { slides, ids, at? }` copies slides with everything on them. `ids` maps each
  old object id to its new id, and must name every slide and object copied. The copies go after
  the last of the slides, or at `at`.
- `deleteSlides { slides }` removes slides with their objects, notes, animations and comments.
- `moveSlides { slides, to, section? }` moves slides, keeping their order, so the first is at
  index `to` of the remaining slides. They join `section`, or else the section of the slide
  before them: a slide dropped under a section's header in the thumbnails joins that section.
- `updateSlide { slide, set: { hidden?, showMasterShapes?, colorMap? } }`.
- `resetSlide { slide }` puts every placeholder back to its layout's position, size and
  formatting and keeps its text. PowerPoint's Reset.

**Acceptance:**

- `addSlide { id: 's2', layout: 'l2' }` gives `s2` with `s2-1` (title) and `s2-2` (content).
- `moveSlides { slides: ['s3'], to: 0 }` on `s1, s2, s3` gives `s3, s1, s2`.
- `duplicateSlides` without an id for one of the objects is refused with `invalid_value`.
- `resetSlide` on a slide whose title was moved puts it back and keeps its text.

### SLIDES-MODEL-007: Placeholders

A placeholder is an object (SLIDES-SHAPE) that names a place on its layout or master:

- `type`: `title`, `ctrTitle`, `subTitle`, `body`, `obj` (content), `pic`, `chart`, `tbl`,
  `dgm` (SmartArt), `media`, `clipArt`, `dt`, `ftr`, `sldNum`, `hdr`, `sldImg`;
- `index`, a whole number that tells placeholders of one type apart;
- `orient` (`horz` or `vert`), `size` (`full`, `half`, `quarter`), and an optional custom prompt.

A master has one each of `title`, `body`, `dt`, `ftr` and `sldNum`. A placeholder on a slide
finds its layout's placeholder by `index`, or by type for the title. A layout's placeholder
finds its master's by type: `ctrTitle` and `title` to `title`; `dt`, `ftr`, `sldNum` and `hdr`
to themselves; every other type to `body`.

An empty placeholder shows its prompt text ("Click to add title", "Click to add text",
"Click to add subtitle", or the custom prompt) in the editor only. In the show, thumbnails,
exports and agents' previews it is not drawn. A content placeholder (`obj`) can take text, or
be filled with a picture, table, chart, SmartArt or video, which takes its place and size
(`fillPlaceholder { shape, with }`, SLIDES-SHAPE-001).

**Acceptance:**

- An empty title on `s1` is in `deck.slide('s1').shapes` with `empty: true` and is not in the
  display list without `{ prompts: true }` (SLIDES-RENDER-003).
- Filling `s2-2` with a picture gives a picture at the placeholder's position and size, still
  a placeholder of type `obj`.

### SLIDES-MODEL-008: Inheritance

What an object shows is resolved, for each property, from the first of these that sets it:

1. the object itself;
2. for a placeholder, its layout's matching placeholder, then the master's matching placeholder;
3. for text, the master's text styles: `title` styles for title and centre title placeholders,
   `body` styles for every other placeholder except `dt`, `ftr` and `sldNum`, and `other` styles
   for those and for text outside placeholders;
4. for an object outside placeholders, the theme's object defaults (SLIDES-THEME-006), then the
   deck's default text style;
5. the DrawingML default.

Position and size are inherited whole: a placeholder without its own takes its layout's. The
background follows slide, then layout, then master. A slide or layout with `showMasterShapes:
false` does not show the objects of the layouts and masters behind it, except placeholders.

`deck.slide(id)` gives own values. `deck.slide(id, { resolved: true })` gives every object's
resolved values. `deck.inherits(shape, property)` says where a property comes from: `own`, a
layout or master object id, a text style (`master:<id>:title:2`), the theme, or `default`.

**Acceptance:**

- Changing the master title style's colour changes the resolved colour of every slide title that
  does not set its own colour, and of no other text.
- A title placeholder moved on its layout moves on every slide whose title has no position of
  its own.
- `deck.inherits('s1-1', 'fontSize')` on a new deck gives `master:m1:title:1`.

### SLIDES-MODEL-009: Changing a slide's layout

`setLayout { slides, layout }` moves slides to another layout, as PowerPoint's Layout menu
does. Each placeholder is matched to the new layout's, first by type and index, then by type,
then a content placeholder to any content placeholder. A matched placeholder takes the new
layout's position and formatting and keeps its content and its own formatting. An unmatched
placeholder that has content stays where it was, with its own resolved position and size, so
nothing visible is lost. An empty unmatched one is removed. A new layout's placeholders that are
not matched are added empty, with ids as `addSlide` makes them.

**Acceptance:**

- Changing `s2` from Title and Content to Two Content keeps its title and its content in the
  left content placeholder, and adds an empty right one.
- Changing a slide with a filled picture placeholder to Title Only keeps the picture at its
  position.

### SLIDES-MODEL-010: Backgrounds

`setBackground { targets, fill, hideMasterShapes? }` sets the background of slides, layouts or
masters. `fill` is SLIDES-SHAPE-007's (solid, gradient, picture, pattern), or a reference to one
of the theme's background styles (SLIDES-THEME-005), or `null` to inherit. `targets: 'all'`
sets every slide (Apply to All), after clearing their own backgrounds.

**Acceptance:**

- A gradient set on `l2` shows on every slide on `l2` without its own background, and not on
  `s1`.
- `targets: 'all'` with a picture fill gives every slide the picture, and its reverse gives
  back each slide's own background.

### SLIDES-MODEL-011: Sections

A section has an `id`, a `name` and the index of its first slide. Sections cover the deck from
the first section on. Slides before the first section are in no section, which PowerPoint shows
as "Default Section".

- `addSection { id, name, at }` starts a section at slide index `at`.
- `renameSection { section, name }`.
- `moveSection { section, to }` moves the section with its slides to section index `to`.
- `deleteSection { section, slides: 'keep' | 'delete' }`. Keeping joins its slides to the
  section before it.

**Acceptance:**

- Two sections starting at 0 and 3 on six slides: moving the second to index 0 gives slides
  3, 4, 5, 0, 1, 2.
- Deleting a section with `slides: 'delete'` deletes its slides, and the reverse restores them
  in their places.

### SLIDES-MODEL-012: Notes

Every slide has a notes body, named `<slide>:notes`, edited with SLIDES-TEXT's operations. The
notes master has the notes page's placeholders (slide image, body, header, date, footer, page
number), its text styles, and the notes page size (default 720 × 960). A slide's notes page
keeps the objects a .pptx gives it, beyond the slide image and body.

**Acceptance:**

- `insertText { target: 's1:notes', at: 0, text: 'Say hello' }` then `deck.notes('s1')` gives
  the text.
- Deleting a slide deletes its notes.

### SLIDES-MODEL-013: Header and footer

`setHeaderFooter { slides, date?, slideNumber?, footer?, hideOnTitle? }` sets, for the slides
named or `'all'`:

- `date`: `{ show, kind: 'auto' | 'fixed', format?, text? }`, the auto date in one of
  PowerPoint's 13 formats (`datetime1` to `datetime13`) in the deck's language;
- `slideNumber`: `{ show }`;
- `footer`: `{ show, text }`;
- `hideOnTitle`: no date, number or footer on slides whose layout kind is `title`.

Showing one adds a placeholder of that type to the slide, from its layout. Hiding it removes the
slide's placeholder. `setFirstSlideNumber { number }` sets the number of the first slide (0 to
9,999, default 1). The same operation with `notes: true` sets the notes and handout pages'
header, date, number and footer.

**Acceptance:**

- `setHeaderFooter { slides: 'all', slideNumber: { show: true }, hideOnTitle: true }` on a deck
  of a title slide and two others shows "2" and "3" on the others and nothing on the first.

### SLIDES-MODEL-014: Custom shows

A custom show has an `id`, a `name` and a list of slides, in which a slide may come more than
once. `addShow { id, name, slides }`, `updateShow { show, set: { name?, slides? } }`,
`deleteShow { show }`. Deleting a slide removes it from every show.

**Acceptance:**

- A show of `s3, s1` plays `s3` then `s1` (SLIDES-SHOW-002).

### SLIDES-MODEL-015: Assets

An asset is bytes the deck holds once: a picture, a video, an audio clip, a font, an embedded
workbook for a chart, or a kept part's bytes. It has an `id`, a `type` (its MIME type), its
SHA-256 and its bytes. They are added and removed as on the canvas (CANVAS-MODEL-016), and
travel in changes by their SHA-256 (CHANGE-ASSET-003).

- Pictures: PNG, JPEG, GIF (also animated), WebP, SVG and BMP are drawn. TIFF, EMF and WMF are
  kept and drawn from the fallback picture a .pptx gives with them, or as an empty box.
- Video: MP4 (H.264 or H.265), WebM, and MOV with H.264. Audio: MP3, M4A (AAC), WAV and OGG.
  Other media are kept and shown with their poster frame.
- Fonts: SLIDES-MODEL-016. Embedded workbooks: SLIDES-CHART-003.
- One asset is at most 512 MiB. `removeAsset` is refused with `in_use` while an object, a
  background, a bullet or a kept part names it.
- The bytes are checked against the type, as on the canvas.

**Acceptance:**

- `addAsset` with a PNG whose bytes are a JPEG is refused with `invalid_value`.
- Removing the asset of a picture on a slide is refused with `in_use`.

### SLIDES-MODEL-016: Fonts

The deck holds font faces as the canvas does (CANVAS-MODEL-017): `addFont { id, family, weight,
style, asset }`, from TrueType, OpenType, WOFF or WOFF2. A .pptx's embedded fonts are opened as
font faces when the data is a plain TrueType or OpenType font, or uncompressed Embedded OpenType.
Other embedded fonts are kept and written back.

Text in a font family is drawn with the first of these that has the family: the deck's font
faces, the fonts the app ships, the device's fonts, and the web fonts the documents' font picker
offers when online. Otherwise it is drawn with a substitute of close metrics (Calibri and Calibri Light → Carlito,
Cambria → Caladea, Arial and Helvetica → Arimo, Times New Roman → Tinos, Courier New → Cousine),
and otherwise with the theme's body font. The family stays as written, so the file opens with
the right font where it is installed. SLIDES-AGENT-010 reports every family drawn with a
substitute.

**Acceptance:**

- A run in "Calibri" on a device without Calibri is measured and drawn in Carlito, and
  `deck.run(...)` still gives `font: 'Calibri'`.

### SLIDES-MODEL-017: Document properties

`setProperties { title?, subject?, author?, keywords?, description?, category?, language? }`
sets the deck's core properties (written to `docProps/core.xml`). `language` is a BCP 47 tag,
the default for text without its own and for auto dates. Created and modified times are written
from the batches' `at`.

**Acceptance:**

- `setProperties { title: 'Q3 review' }` then `toPptx` and `fromPptx` gives the title back.

### SLIDES-MODEL-018: Reads without layout

These reads need no measurer and give own values unless the call asks for resolved ones:

- `deck.summary()`: the size, the slide count, and for each slide its id, index, layout,
  section, hidden, title text (the first title or centre title placeholder's plain text, or
  `null`), object count and revision.
- `deck.slides()`, `deck.slide(id, options?)`: a slide with its objects back to front.
- `deck.layouts(master?)`, `deck.masters()`, `deck.sections()`, `deck.shows()`,
  `deck.assets()`, `deck.fonts()`, `deck.themes()`, `deck.properties()`.
- `deck.shape(id, options?)`: one object, with its slide, layout or master.
- `deck.slide(id)` takes a layout's or master's id too, for Slide Master view
  (SLIDES-EDIT-013): its own objects, its `index` in its master (or among the masters), and its
  master as `layout`.
- `deck.masters()` gives each master's `id`, `name`, `theme`, `preserve` and layouts, each with
  `id`, `name`, `type`, `preserve`, `showMasterShapes` and `slides`, the indexes of the slides
  on it. `deck.sections()` gives each section's `id`, `name`, `start` and `count`.

**Acceptance:**

- `deck.summary()` on a new deck gives one slide with `title: null`. After typing "Hello" into
  its title, `title: 'Hello'`.
- `deck.masters()` on a new deck gives `m1` with its eleven layouts, `l1`'s `slides` `[0]`.
- `deck.slide('l2')` gives Title and Content's title and content placeholders, `layout: 'm1'`.
