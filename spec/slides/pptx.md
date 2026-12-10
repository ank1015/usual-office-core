# Slides: PowerPoint files

A deck opens and saves PowerPoint's Open XML files (ECMA-376, transitional, with Microsoft's
extensions as PowerPoint 2016 and later write them). The aim is PowerPoint's own fidelity: a file
opened here and saved without changes is the same file, and a file changed here opens in
PowerPoint as it looks here. The zip, XML and relationship code is `usual-ooxml`'s, and DrawingML
is read and written by the shared DrawingML crate (decision 0039).

### SLIDES-PPTX-001: Opening a file

`Deck.fromPptx(bytes)` opens `.pptx`, `.pptm`, `.potx`, `.potm`, `.ppsx` and `.ppsm`, by their
content types, not their names. It reads, through the package's relationships: the
presentation, slides, layouts, masters, themes, notes slides and notes master, handout master,
comments and their authors, media, fonts, charts and their embedded workbooks, table styles,
presentation and view properties, and core and app properties. Strict Open XML is read by
mapping its namespaces to transitional ones.

It is refused with `invalid_file` and a message that says which:

- an encrypted file (an OLE compound file holding `EncryptedPackage`): "This file is protected
  with a password";
- a binary `.ppt` file: "PowerPoint 97–2003 files can't be opened. Save it as .pptx first";
- a zip that is not a presentation, or whose presentation part cannot be read.

Macros (`vbaProject.bin`) are kept and never run. A macro-enabled file saves as macro-enabled.

**Acceptance:**

- Every file in `spec/slides/corpus/` opens, and `deck.summary()` gives its slides in order.
- A `.ppt` file is refused with `invalid_file` and that message.

### SLIDES-PPTX-002: What becomes the model

| In the file                                                  | In the deck                              |
| ------------------------------------------------------------ | ---------------------------------------- |
| `p:sldSz`, `p:notesSz`                                       | SLIDES-MODEL-003                         |
| `p:sldMasterIdLst`, masters, layouts                         | SLIDES-MODEL-004, -005                   |
| `p:sldIdLst`, slides, `show="0"`                             | SLIDES-MODEL-006                         |
| `p:ph`                                                       | SLIDES-MODEL-007                         |
| `p:bg`, `p:clrMapOvr`, `showMasterSp`                        | SLIDES-MODEL-010, SLIDES-THEME-003       |
| `p14:sectionLst`                                             | SLIDES-MODEL-011                         |
| `p:custShowLst`                                              | SLIDES-MODEL-014                         |
| `p:hf`, `p:presentation@firstSlideNum`                       | SLIDES-MODEL-013                         |
| `p:sp`, `p:pic`, `p:grpSp`, `p:cxnSp`, `p:graphicFrame`      | SLIDES-SHAPE, SLIDES-TABLE, SLIDES-CHART |
| `a:txBody`, `a:lstStyle`, `p:txStyles`, `p:defaultTextStyle` | SLIDES-TEXT                              |
| `a:theme`                                                    | SLIDES-THEME                             |
| `p:transition`, `p:timing`                                   | SLIDES-MOTION                            |
| `p:embeddedFontLst`                                          | SLIDES-MODEL-016                         |
| `p188` modern comments, legacy `p:cmLst`                     | SLIDES-AGENT-012                         |
| `presProps.xml` show settings                                | SLIDES-SHOW-001                          |
| `docProps/core.xml`                                          | SLIDES-MODEL-017                         |

**Acceptance:**

- For each row, a corpus file holds the feature, and the test reads it back through the deck's
  reads with the values the file sets.

### SLIDES-PPTX-003: Ids from a file

A deck opened from a file gets ids worked out from it, the same every time:

- a slide `s<sldId>` (`s256`, `s257`, …); a master `m<n>`, a layout `l<n>` and a theme `t<n>`
  from the number in their part names (`slideLayout3.xml` gives `l3`);
- an object `<slide, layout or master id>-<its DrawingML id>` (`s256-4`), the DrawingML id being
  `p:cNvPr@id`. Duplicate DrawingML ids in one slide, which PowerPoint repairs, take the next
  free number;
- a table row and column `r<a16:rowId>` and `c<a16:colId>`, or `r<index>` and `c<index>`;
- an asset from its part name (`image3`, `media1`, `font2`); a section `sec<n>`, a custom show
  `show<id>`, a comment from its own id.

Every object keeps its DrawingML id, so saving gives each object the id it came with. New
objects get the next free number in their slide.

**Acceptance:**

- Opening a corpus file twice gives the same ids. Saving it and opening the result gives them
  again.

### SLIDES-PPTX-004: What is kept

Nothing in a file is lost by opening and saving it:

- **Parts** the engine does not model (custom XML, add-in data, VBA, OLE binaries, ink, 3D
  models, SmartArt data and drawings, chart styles and colours, thumbnails, tags, extended
  properties) are kept with their content types and relationships in `kept`, as assets, and
  written back. A kept part a deleted object alone used is dropped with it.
- **Elements and attributes** the engine does not model inside parts it does model (an `extLst`,
  an unknown attribute, an `mc:AlternateContent` choice it does not read) are kept on the object,
  paragraph, run or slide they belong to, and written back in their places.
- **Untouched parts.** A part that no batch has changed since the file was opened is written back
  as its original bytes. A changed part is written again from the model with its kept XML.

So a file opened and saved without changes gives the same parts, byte for byte, apart from
`docProps/app.xml` and `docProps/core.xml`, which say this app saved it and when.

**Acceptance:**

- For every corpus file, `Deck.fromPptx(f).toPptx()` gives the same parts as `f`, byte for
  byte, except those two.
- A slide with an unknown extension in a shape's `p:nvPr`, whose text is then edited, is saved
  with the extension in the same place.
- Deleting the only slide that uses an ink part drops the part.

### SLIDES-PPTX-005: Saving a file

`deck.toPptx(options?)` writes a transitional package that PowerPoint opens without repairing:

- Part names, relationships and content types are written as PowerPoint writes them
  (`ppt/slides/slide1.xml`, `ppt/media/image1.png`, …). Untouched parts keep their names.
- What only newer PowerPoint reads is written with a fallback, as PowerPoint writes it: newer
  transitions with an older one in `mc:Fallback` (SLIDES-MOTION-002), SVG pictures with a PNG,
  Morph with a fade, sections and modern comments in their extensions.
- Text fields' stored text is brought up to date (SLIDES-TEXT-009). AutoFit values are as last
  worked out.
- `options.thumbnail`, a JPEG of the first slide from the painter, is written as
  `docProps/thumbnail.jpeg`. Without it, a file opened with a thumbnail keeps its old one.
- `options.format` is `pptx` (default), `potx` or `ppsx`, which changes the main content type.
- Our own data goes in our extension (`uo:` namespace in `extLst`): plugins and their fallbacks
  (SLIDES-PLUGIN-007), and nothing a PowerPoint user needs.

**Acceptance:**

- Every part written for the corpus, and for decks built by the acceptance tests, is valid
  against the ECMA-376 transitional schemas and Microsoft's published extension schemas, as
  checked by the test suite's schema check.
- A deck saved as `ppsx` and opened again is the same deck.
- By hand, once a phase: a sample of the corpus, changed by the tests, opens in PowerPoint for
  the web without a repair prompt and looks as here.

### SLIDES-PPTX-006: What cannot be kept

`deck.importReport()` lists what the file had that the deck cannot keep or show, each with a
code and where it was. The editor shows it as a "Left out" notice, as SHEETS-XLSX-001 does:

| Code             | What                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------- |
| `external_media` | A video or audio linked to a file outside the package: kept as a link, not playable   |
| `external_link`  | An OLE object or chart linked to an outside file: drawn from its picture, not updated |
| `macros`         | Macros: kept, not run                                                                 |
| `font_not_read`  | An embedded font in a form the engine does not read: kept, and a substitute drawn     |
| `approximated`   | Something drawn approximately (3D, a chart, vertical East Asian text)                 |

Each finding is `{ code, slide?, shape?, message }`. The notice reads "Left out: " and the
codes found, in the table's order, joined by ", ", with the number in brackets when more than
one: "linked media (kept as links)", "linked objects (drawn from their pictures)", "macros
(kept, not run)", "embedded fonts (kept, others drawn)", "drawing approximated (3D, effects)".
It is a workbook import notice: shown above the tab until dismissed.

**Acceptance:**

- A corpus file with a linked video lists `external_media` with the slide and object id.
- A file with `ppt/vbaProject.bin` lists `macros`, once.
- A new deck's report is empty.

### SLIDES-PPTX-007: Copying between decks and from other files

Objects and slides copied from another deck of the app paste with their formatting resolved, or
take the target's theme, as the paste option says (SLIDES-EDIT-012). Copying from PowerPoint
gives the browser PowerPoint's clipboard formats: the app reads the HTML and pictures it offers
in P3, and the `Art::GVML ClipFormat` package where the browser passes it.

**Acceptance (Chromium):**

- Copying a slide from one slides tab and pasting into another with "Use Destination Theme"
  gives the slide with the target's fonts and colours.
