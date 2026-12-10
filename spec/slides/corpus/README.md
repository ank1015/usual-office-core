# Slides: the .pptx corpus

The acceptance tests open, lay out and save these files (README, "Acceptance"). The corpus has
two halves:

- **Generated.** `make.mjs` writes 22 files from hand-written PresentationML: 20 decks, a
  template and a show. Each one covers one part of the catalogue and has the smallest XML that shows it. These files are not
  checked in. They are made again when needed, with the same bytes every time.
- **Saved by PowerPoint**, in `powerpoint/`. These are real files from PowerPoint for the web,
  with PowerPoint's own pictures of them. Some tests need what only
  PowerPoint gives: its line breaks and pixels (SLIDES-RENDER-002, SLIDES-RENDER-003), and its
  exact bytes for parts the engine keeps without modelling them (SLIDES-PPTX-004).

## Running it

```sh
node spec/slides/corpus/make.mjs                 # writes spec/slides/corpus/generated/
node spec/slides/corpus/make.mjs <folder>        # or somewhere else
node spec/slides/corpus/check.mjs                # checks generated/
node spec/slides/corpus/check.mjs <folder> --python --soffice <out> --schemas <xsd>
```

`make.mjs` needs only Node. It has its own zip writer: every entry is deflated and dated
1980-01-01, and ids and GUIDs come from hashes of the file, part and name. Two runs give the
same bytes. `generated/` is git-ignored.

Every run of `check.mjs` checks the following:

- **The zip.** Its central directory matches the local headers. CRC-32s and sizes are right.
  No name is used twice.
- **Content types.** Every part has one, and every override names a part.
- **Relationships.**
  - Every internal target exists and has the content type its relationship type needs.
  - Every part is reached from `_rels/.rels`.
  - Every `r:` attribute names a relationship of its part.
  - Every relationship is named by an `r:` attribute, unless it is one PowerPoint finds by type
    (layout, master, theme, notes and the like).
- **XML.** Every part is well-formed UTF-8 with no DOCTYPE. Every prefix is declared, and the
  standard prefixes are bound to their usual namespaces.
- **Element order and attributes.** For the PresentationML and DrawingML the corpus uses, it
  checks child order against the schema's sequences. It checks attributes against what each
  element allows, and checks enumerated values such as the 187 preset names. The script keeps
  its own copies of these tables, and they agree with the 2016 transitional schemas.
- **PresentationML rules.**
  - Slide ids are 256 or more.
  - Master and layout ids are 2147483648 or more, and none is used twice.
  - Every shape id is unique in its part.
  - Glue, animation targets and build entries name shapes that exist.
  - A slide's placeholders match its layout's, and a layout's match its master's.
  - Table rows have a cell per grid column, and merge flags agree with spans.
  - Sections hold every slide once.
  - Custom shows name slides.
  - Every `mc:AlternateContent` has a Choice and a Fallback.
- **Embedded workbooks** get the zip, content type, relationship and XML checks.
- **Charts and table styles.** Chart caches hold as many points as `c:ptCount` says. Every
  table style a table names is defined in `tableStyles.xml`.
- **Main content type.** The main part's type matches the extension: .pptx, .potx or .ppsx.
- **Determinism.** The files on disk are the bytes `make.mjs` gives now.

The options run real readers:

- `--python` opens each file with python-pptx and walks every slide, shape, picture, table and
  note.
- `--soffice <out>` converts each file to PDF, and its first slide to PNG, with LibreOffice
  (`soffice` on the PATH). It uses a fresh profile in `<out>`.
- `--schemas <xsd>` validates each part with `xmllint` against the ECMA-376 transitional
  schemas (`pml.xsd`, `dml-main.xsd`, `opc-*.xsd`, `shared-documentPropertiesExtended.xsd` and
  their imports, with `dml-chart.xsd`, `sml.xsd` and `shared-customXmlDataProperties.xsd` for
  charts, workbooks and custom XML properties) in `<xsd>`. Where there is an
  `mc:AlternateContent`, it validates the Fallback. It skips `docProps/core.xml`, whose schema
  imports Dublin Core from the network. It also skips the VML, the InkML and the unknown custom
  XML, which have no schema there.
- One schema message is expected: `a:buSzPct` in `150000` form. The 2016 schema wants `150%`,
  but PowerPoint writes the 1st edition's form, and so does `make.mjs`.

## The files

Every file has the same base. It has one master, "Usual", with the 11 standard layouts at
PowerPoint's 16:9 positions. Its theme is "Usual": Calibri Light and Calibri, with its own 12
colours. It also has presentation, view and table-style properties, and core and app
properties. Notes have a notes master.

| File                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                       | Requirements                                                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 01-minimal           | One Title Slide slide with empty title and subtitle, as a new deck has.                                                                                                                                                                                                                                                                                                                                                                             | MODEL-001, MODEL-003 to 008, PPTX-001 to 003, RENDER-001        |
| 02-layouts           | One slide on each of the 11 layouts, with every placeholder filled, three body levels and a picture placeholder.                                                                                                                                                                                                                                                                                                                                    | MODEL-005, MODEL-007, MODEL-008, TEXT-012                       |
| 03-preset-shapes     | All 187 preset geometries (the count is asserted), each named under it; adjust values at their defaults and set; custom geometry with every path command.                                                                                                                                                                                                                                                                                           | SHAPE-005                                                       |
| 04-fills-lines       | Solid fills in all six colour models with modifiers; the theme colour picker grid (lumMod, lumOff); linear and path gradients; the 54 patterns; picture, tile, none, background and group fills; the 11 dashes and a custom dash; compound lines, caps, joins, line fills and alignment; every arrowhead in every width and length.                                                                                                                 | SHAPE-007, SHAPE-008, THEME-002, THEME-005                      |
| 05-text              | Theme and named fonts, sizes, bold and italic; the 17 underlines; strike, baseline, caps, spacing, kerning, language, highlight, text fill, outline, shadow and glow; alignment, indents, line spacing, space before and after, tabs; bullets by character, picture and all 41 numbering schemes; nine levels; insets, anchors, wrap, columns; vertical and rotated text; AutoFit; the 41 warps; fields, line breaks, links and right-to-left text. | TEXT-001 to 006, TEXT-009, TEXT-010, TEXT-012 to 014, THEME-004 |
| 06-tables            | Medium Style 2 – Accent 1 with its definition in `tableStyles.xml`; header and banded rows and the other style options; horizontal, vertical and both-way merges; cell fills, borders, a diagonal, margins, anchors and vertical text.                                                                                                                                                                                                              | TABLE-001, TABLE-004                                            |
| 07-pictures-media    | Crops, including a negative one; pictures in an ellipse and a rounded rectangle; a rotated, flipped picture; brightness and contrast, grayscale, alpha, bi-level, duotone and colour change; a frame and shadow picture style; an SVG with its PNG fallback (`asvg:svgBlip`); an embedded H.264 MP4 with a poster (`p14:media`), and a video linked to a file outside the package.                                                                  | SHAPE-011, SHAPE-012, MODEL-015, PPTX-006 (`external_media`)    |
| 08-groups-connectors | Nested groups whose child offsets and extents differ from their places; rotated and flipped groups; straight, bent and curved connectors glued to connection sites, and connectors that are not glued.                                                                                                                                                                                                                                              | SHAPE-006, SHAPE-013, SHAPE-014                                 |
| 09-effects           | Outer, perspective, inner and preset shadows; reflection, glow and soft edges; bevel; 3D rotation and depth; several effects together; a theme effect style; effects on text.                                                                                                                                                                                                                                                                       | SHAPE-009, SHAPE-010, THEME-005                                 |
| 10-structure         | Three sections; notes on two slides; a hidden slide; date, footer and slide number with the first slide numbered 0; solid, gradient, picture and theme-style backgrounds; a colour map override; `showMasterSp` on a layout and a slide; a custom show, and show settings that use it.                                                                                                                                                              | MODEL-010 to 014, THEME-003, SHOW-001                           |
| 11-transitions       | The 21 base `p:` transitions on 23 slides, with their options, speed, advance on click and advance after a time. On 17 slides a `p14:dur` sits in `mc:AlternateContent`, with the Fallback PowerPoint writes. The other slides have `spd` alone, as older files do.                                                                                                                                                                                 | MOTION-001, MOTION-002 (in part)                                |
| 12-animations        | Appear (1), Fade (10) and Fly In (2, from the bottom) entrances; Spin (8) emphasis; Fade and Disappear exits. They start on click, with the previous effect and after it, and have a build list.                                                                                                                                                                                                                                                    | MOTION-003 to 005 (in part)                                     |
| 13-comments          | Legacy comments (`p:cmLst`, `p:cmAuthorLst`) from two authors on two slides.                                                                                                                                                                                                                                                                                                                                                                        | AGENT-012, PPTX-002                                             |
| 14-kept-objects      | An embedded Excel worksheet as an OLE object (`Excel.Sheet.12`, with its VML shape); ink (`p:contentPart`, InkML); a 3D model (`am3d:model3d`, a one-triangle .glb); an OMML equation (`a14:m`). Each sits in `mc:AlternateContent` with the fallback picture PowerPoint writes. Also a pencil-sketch artistic effect (`a14:imgProps`), a shape with an unknown `p:ext` in its `p:nvPr`, and an unknown custom XML part with its properties.        | PPTX-004, SHAPE-015                                             |
| 15-charts            | A clustered column chart whose data is in an embedded workbook (`c:externalData`, a minimal .xlsx made by the same zip writer), and a pie chart with literal data and no workbook.                                                                                                                                                                                                                                                                  | CHART-001, CHART-002                                            |
| 16-table-styles      | Three more built-in table styles, each defined in `tableStyles.xml` and applied to a table with header, total and banded rows: Medium Style 2, Light Style 1 – Accent 1 and No Style, Table Grid.                                                                                                                                                                                                                                                   | TABLE-004                                                       |
| 17-size-4x3          | 01-minimal at Standard 4:3 (`type="screen4x3"`), with the master and layouts scaled to it.                                                                                                                                                                                                                                                                                                                                                          | MODEL-003                                                       |
| 18-size-custom       | 01-minimal at a custom 8 × 8 in size.                                                                                                                                                                                                                                                                                                                                                                                                               | MODEL-003                                                       |
| 19-size-portrait     | 01-minimal in portrait, 7.5 × 13.333 in.                                                                                                                                                                                                                                                                                                                                                                                                            | MODEL-003                                                       |
| 20-template.potx     | 01-minimal with the template main content type.                                                                                                                                                                                                                                                                                                                                                                                                     | PPTX-001, PPTX-005                                              |
| 21-show.ppsx         | 01-minimal with the show main content type.                                                                                                                                                                                                                                                                                                                                                                                                         | PPTX-001, PPTX-005                                              |
| 22-embedded-font     | A text box in "Usual Embed Test", embedded in `p:embeddedFontLst` as PowerPoint embeds a TrueType font: Embedded OpenType, not compressed, its data XOR-ed (`ppt/fonts/font1.fntdata`). The font is Inter's Regular renamed, under the SIL Open Font License (`fonts/`); LibreOffice draws the slide with it.                                                                                                                                       | MODEL-016, RENDER-004                                           |

LibreOffice opens every file. It draws three things differently from PowerPoint, which says
nothing about the files. On slide 6 of 10-structure it keeps the master's background instead of
the overridden one. It numbers slides from 1 even when the first slide number is 0. It draws
nothing for the ink in 14-kept-objects. python-pptx opens only the .pptx main content types,
so it refuses the template and the show.

## The PowerPoint-saved half

Made on 2026-12-09 in PowerPoint for the web, in a personal OneDrive.

- `01-minimal.pptx` to `19-size-portrait.pptx`: each generated deck, uploaded and changed in a
  way that leaves no trace (a slide duplicated, then the duplicate undone), so that PowerPoint
  saved it again, then downloaded with "Download a copy". Every file's bytes differ from the
  generated one.
- `renders/<deck>/SlideN.jpg`: PowerPoint's "Export to images" of those decks. They are
  1280 × 720 for 16:9, 960 × 720 for 4:3, 768 × 768 for the custom size and 720 × 1280 for
  portrait. 10-structure's are in another order: picture 1 is slide 4, 2 is 2, 3 is 1 and 4
  is 3.
- `renders/thresholds.json`: each picture's threshold for SLIDES-RENDER-003, the share of
  pixels (in %) that may differ from the painter's drawing; `slides-render.spec.ts` checks
  them and, with `UPDATE_THRESHOLDS=1`, records them again.
- Four decks made in PowerPoint for the web itself:

| File                       | What it has                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| p01-transitions.pptx       | 44 slides, one transition each, in the order of the web gallery: Morph (with its `p:fade` fallback), Fade, Push, Wipe, Split, Reveal, Cut, Random Bars, Shape, Uncover, Cover, the eleven `p15:prstTrans` presets (Fall Over to Crush, Peel Off and the rest), Dissolve, Checkerboard, Blinds, Clock, Ripple, Glitter, Vortex, Switch, Flip, Gallery, Cube, Doors, Box, Comb, Zoom, Random, Pan, Conveyor, Rotate, Window, Orbit and Fly Through. |
| p02-comments.pptx          | Modern comments (`p188:`): a comment anchored to the title with a reply in its thread, and a resolved comment on the slide. The author's name and account id are replaced with "Corpus Author" in `ppt/authors.xml`; nothing else in the file is changed.                                                                                                                                                                                         |
| p03-smartart-alt-text.pptx | A SmartArt list (Basic Block List) with three of its five nodes filled in, with its data, layout, style, colour and drawing parts. A rectangle marked decorative (`adec:decorative`).                                                                                                                                                                                                                                                             |
| p04-animations.pptx        | 13 slides of animations from the web's Animation pane. Entrance: Fade (`presetID` 10), Fade With Previous with a duration of 1.25 s and a delay of 0.5 s, Split (16), Fly In (2) with a subtitle that fades in by paragraph, Wipe From Left (22), Zoom (53). Emphasis: Spin (8), Change Font Color (3, twice), Transparency (9). Exit: Fade, Fly Out, Zoom; the last slide adds paragraphs that fade in, the second After Previous.               |

The template and the show (20, 21) are not in this half: PowerPoint for the web opens .potx and
.ppsx files only in its viewer, so it can't save them again.

PowerPoint repairs a chart whose axis ids (`c:axId`) are 2^31 or more, though the schema allows
any unsigned int. It opened 15-charts as one empty slide until `make.mjs` kept its ids below
2^31.

## Left to later

PowerPoint for the web can't make these, so they wait for desktop PowerPoint:

- Charts made by PowerPoint (the web could not create the linked workbook), the other chart
  types, chart styles and colour parts (SLIDES-CHART).
- Media timing nodes (`p:video`, `p:cMediaNode`), and trim, fade and bookmarks in `p14:media`
  (SLIDES-MOTION-010, SLIDES-SHOW-006).
- Embedded fonts (SLIDES-MODEL-016) and the theme family extension.
- PowerPoint's own form of the kept objects in 14-kept-objects: an OLE object, ink and a 3D
  model inserted in PowerPoint, and an artistic effect over an HD Photo (.wdp).
- Video exports of transitions and animations (SLIDES-MOTION-008).

Icons were left out: they are Microsoft's stock content and not ours to publish.
