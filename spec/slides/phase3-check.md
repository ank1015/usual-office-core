# Slides Phase 3: the check

Phase 3 is done when "the Phase 3 rows of the catalogue work in the app and its acceptance tests
pass". This is what the app did on 2026-12-10, at `slides` b3b19c83 plus the fixes listed at the
end, tried by hand (Playwright at 1512 × 862 on `vite preview`) on corpus decks and new ones; the
rows not the Insert or views work's were tried again after the slides-views merge. The eight
slides acceptance tests pass.

Each row is **works**, **partly** (some of it works), **missing** (not there), **broken** (there
but wrong) or **not checked**.

## Acceptance criteria

| Criterion                               | Result      | What's wrong                                                                                                                                                                                                                                             |
| --------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EDIT-001 Normal view                    | works       | Notes typing was not undone in the pane while it had the focus: fixed.                                                                                                                                                                                   |
| EDIT-002 thumbnails: numbers, selection | works       | Numbers did not count from `firstSlideNum` (a deck starting at 0 showed 1): fixed.                                                                                                                                                                       |
| EDIT-002 drag, Enter, Delete, menu      | works       |                                                                                                                                                                                                                                                          |
| EDIT-002 sections                       | works       | Rename by double-click, Add Section with its name typed, and a slide dropped on a section name joining it.                                                                                                                                               |
| EDIT-002 selection, groups              | works       | A group shows a dashed box while a child is selected.                                                                                                                                                                                                    |
| EDIT-002 right-click menus              | works       | The empty slide's menu has Ruler; two objects' menu starts with Group › (`174-`): fixed.                                                                                                                                                                 |
| EDIT-004 handles                        | works       | Alt resizes from the centre; a connector glues to shapes in groups and follows them: fixed.                                                                                                                                                              |
| EDIT-005 moving and nudging             | works       | Shift keeps to one axis; Alt+arrow moves 1 px. PowerPoint for the web has no grid.                                                                                                                                                                       |
| EDIT-006 rulers                         | works       | Indent markers drag; a click adds a tab stop, which drags along and off the ruler (it took a new one): fixed.                                                                                                                                            |
| EDIT-007 editing text                   | works       | Text and HTML pasted from other apps go in, with Paste Options.                                                                                                                                                                                          |
| EDIT-008 Format Options pane            | works       | Shadow and Reflection fields set the effects; drawing them is RENDER-003.                                                                                                                                                                                |
| EDIT-009 Slide Sorter                   | works       |                                                                                                                                                                                                                                                          |
| EDIT-012 clipboard: shape to a slide    | works       | A copy pasted on another slide was offset 10 px: fixed.                                                                                                                                                                                                  |
| EDIT-012 pictures, text, TSV from apps  | works       | Pictures, text and HTML tables (a table, `173-`); tab-separated text is a text box, as PowerPoint for the web (`172-`).                                                                                                                                  |
| EDIT-013 Slide Master view              | works       |                                                                                                                                                                                                                                                          |
| EDIT-014 comments                       | works       | Reply, Resolve thread and Reopen work; open threads mark their thumbnails.                                                                                                                                                                               |
| EDIT-015 Viewing mode                   | works       | The mode menu at the tab row's end, as PowerPoint's; nothing changes the deck while Viewing, tried by hand.                                                                                                                                              |
| RIBBON-001 chrome                       | works       | Drawing a shape left Insert selected instead of the Shape tab: fixed.                                                                                                                                                                                    |
| RIBBON-002 Home menus                   | works       | New Slide's gallery is headed with the theme's name, as PowerPoint's.                                                                                                                                                                                    |
| RIBBON-002 Format Painter               | works       | Theme colours and runs without a highlight paint: fixed.                                                                                                                                                                                                 |
| RIBBON-002 bullets, Arrange             | works       | The spec said six bullets and Regroup; PowerPoint for the web has seven and no Regroup: spec fixed.                                                                                                                                                      |
| RIBBON-003 Insert                       | works       | Text Box, Link (both tabs), Symbol at the caret, More Symbols, Footer pane, Icons dialog, Chart. Spec's "Recently Used Shapes" fixed.                                                                                                                    |
| RIBBON-004 Draw (Keep)                  | works       | Ink (`p:contentPart`, `ppt/ink`) is kept through .pptx and the native file (corpus 14).                                                                                                                                                                  |
| RIBBON-005 Design                       | works       | Slide Size dialog and Background menu as the spec.                                                                                                                                                                                                       |
| RIBBON-008 Review                       | works       | Proofing ⌄, Mark All as Read and the comment commands; Check Accessibility is P5.                                                                                                                                                                        |
| RIBBON-008 View                         | works       | Notes, views, Zoom dialog, Fit To Window, Ruler; markers as EDIT-006.                                                                                                                                                                                    |
| RIBBON-009 Shape tab                    | works       | PowerPoint for the web has no Shape Effects, WordArt, text fill, outline or effects, Edit Points or Merge Shapes (`170-`, `174-`, `175-`): spec fixed. Auto Fix is Not planned: a Microsoft service that moved nothing in nine tries (`177-` to `180-`). |
| RIBBON-009 Picture tab                  | works       | Picture Styles gallery and crop handles.                                                                                                                                                                                                                 |
| RIBBON-009 Table tab                    | works       | Select, Delete, Insert, Distribute, Align, Cell Margins, Style Options, Shading, Borders menus as the spec.                                                                                                                                              |
| TAB-001 one change, two parts           | works       | `applyChange` applies a book part adding the tab, then the slides part to its deck, and its reverse removes both; a test covers it.                                                                                                                      |
| TAB-002 stored                          | works       |                                                                                                                                                                                                                                                          |
| TAB-003 in the menus                    | works       | One undo did not take a new tab away, for any tab kind: fixed for all five, while nothing else has changed the workbook.                                                                                                                                 |
| TAB-004 address                         | works       | Going back to a slides tab from another shows its first slide, as the spec says (not the slide left).                                                                                                                                                    |
| TAB-005 opening and exporting           | works       | Macros notice not tried (no corpus deck has macros).                                                                                                                                                                                                     |
| TAB-006 data links                      | works       | Paste Options' Link puts a `link` field in text; it showed 42, then 43 after B2 changed. Copying it pastes the same field.                                                                                                                               |
| TAB-007 status bar                      | works       |                                                                                                                                                                                                                                                          |
| TABLE-005 tables from sheets            | works       | A sheet range's HTML table pastes as a table.                                                                                                                                                                                                            |
| TABLE-006 tables in the editor          | partly      | A click just above a column shows no column selection; the rest works.                                                                                                                                                                                   |
| CHART-004 charts in the editor          | works       | Corpus deck 15 draws both charts.                                                                                                                                                                                                                        |
| RENDER-003 the painter                  | broken      | See below; no per-slide thresholds are recorded and no test compares.                                                                                                                                                                                    |
| RENDER-004 fonts                        | not checked | No corpus deck embeds a font.                                                                                                                                                                                                                            |
| RENDER-005 speed                        | works       | `app-performance.spec.ts` (PERFORMANCE=1 only). Medians on an M3 Pro, 11 runs: a slide 3.9 ms (3.7 to 4.3), an edit 3.7 ms (3.4 to 4.4); 24 of 64 thumbnails drawn.                                                                                      |
| RENDER-006 pictures of slides           | works       |                                                                                                                                                                                                                                                          |

RENDER-003 against PowerPoint's pictures in `corpus/powerpoint/renders` (slides 1–3 of decks 03,
04, 05, 06, 08 and 09): shapes, fills, lines, groups and connectors are close (2–4% of pixels
differ); these are not:

- Shadows, glow, soft edges, bevels and 3D are not drawn (09 slide 1); text shadow and glow
  neither (05 slide 3).
- Every underline style is drawn single (05 slide 2).
- Text with an outline and no fill is drawn filled (05 slide 3).
- Lines are about 15% further apart than PowerPoint's (all of deck 05).
- In a table, `vert270` text is laid out across, making its row far too tall; diagonal borders
  and gradient cell fills are not drawn (06 slide 3).

## Catalogue rows

| Row                                  | Result | What's wrong                                                                                                      |
| ------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------- |
| PDF export                           | works  |                                                                                                                   |
| PNG per slide                        | works  |                                                                                                                   |
| Print                                | works  |                                                                                                                   |
| Copy a slide or object between decks | works  | Slides and objects, with their pictures, charts and notes (`pasteFrom`).                                          |
| Sections                             | works  |                                                                                                                   |
| Header and footer                    | works  |                                                                                                                   |
| Speaker notes                        | works  | Rich text in the notes pane; the notes master has no view, as in PowerPoint.                                      |
| Link to a slide                      | works  |                                                                                                                   |
| Slide Master view                    | works  |                                                                                                                   |
| Connectors                           | works  | Glue to shapes and to shapes in groups; moving a glued shape or its group reroutes the connector.                 |
| Shape styles and theme styles        | works  |                                                                                                                   |
| Arrange                              | works  |                                                                                                                   |
| Merge shapes                         | works  | Not planned: PowerPoint for the web has none (`174-`, `175-`); catalogue fixed.                                   |
| Selection pane                       | works  | Names, order, hide; PowerPoint for the web has no lock.                                                           |
| Alt text, decorative                 | works  |                                                                                                                   |
| Smart guides, rulers                 | works  | As EDIT-006.                                                                                                      |
| Format painter                       | works  | As RIBBON-002.                                                                                                    |
| Character                            | partly | PowerPoint for the web has no text fill, outline or effects commands; underline styles drawn single (RENDER-003). |
| Paragraph                            | works  |                                                                                                                   |
| Lists                                | works  | Picture bullets not tried.                                                                                        |
| Text box properties                  | works  | No columns or direction commands, as PowerPoint for the web (`51-`, `176-`); a file's are kept.                   |
| Hyperlinks                           | works  |                                                                                                                   |
| Find and replace                     | works  | A match in the notes is selected in the notes pane: fixed.                                                        |
| Spelling and language                | works  | Proofing, spelling marks and Set Proofing Language.                                                               |
| Symbols                              | works  |                                                                                                                   |
| Paste options                        | works  | None, as PowerPoint for the web (EDIT-012).                                                                       |
| Pictures                             | works  |                                                                                                                   |
| Crop                                 | works  | Crop mode with crop handles.                                                                                      |
| Picture adjustments                  | works  | Picture Styles, corrections and transparency.                                                                     |
| Change, reset, compress pictures     | works  | Change and Reset; no Compress, as PowerPoint for the web's Picture tab.                                           |
| Icons                                | partly | Insert works; no Convert to Shape.                                                                                |
| Insert table                         | works  |                                                                                                                   |
| Style options                        | works  |                                                                                                                   |
| Structure                            | works  |                                                                                                                   |
| Cells                                | partly | Text direction and diagonal borders not drawn (RENDER-003).                                                       |
| Charts                               | works  |                                                                                                                   |
| Theme parts                          | works  | Read and drawn; Themes on Design are Not planned.                                                                 |
| Format background                    | partly | Solid and picture; no gradient, pattern or Hide Background Graphics.                                              |
| Slide size                           | works  |                                                                                                                   |
| Comments                             | works  | As EDIT-014.                                                                                                      |
| Version history                      | works  | File › Version History: earlier versions shown, Save a Copy and Download; no Restore, as in PowerPoint.           |
| Views                                | works  |                                                                                                                   |
| Panes                                | works  |                                                                                                                   |
| Zoom                                 | works  | 10% to 400%, Fit.                                                                                                 |
| Draw (Keep)                          | works  | As RIBBON-004.                                                                                                    |

## Fixed in this check

- The notes pane follows an undo while it has the focus (EDIT-001).
- A copy pasted on another slide lands in the same place (EDIT-012).
- Thumbnail numbers count from the deck's first slide number (EDIT-002).
- The font list has no Theme Fonts (RIBBON-002).
- Drawing a shape or line selects the Shape tab (RIBBON-001).
- Format Painter paints theme colours; slides and objects paste into another deck (EDIT-012).
- An HTML table pasted on the slide is a table (EDIT-012, TABLE-005).
- Connectors glue to shapes in groups (EDIT-004); a tab stop drags along and off the ruler
  (EDIT-006); Find selects a match in the notes; editing notes no longer shows the Table tab.
- Group › leads the right-click menu of two objects and is not in one shape's (EDIT-002).
- ribbon.md: seven bullets, no Regroup, the Shapes gallery's first group is "Shapes", each as
  PowerPoint for the web's screenshots show.
- One undo in a tab just added (any kind) takes it away (TAB-003).

## Since the check

- Viewing mode, Version History, rich notes and link fields were added on `slides-views`, and
  copied text now carries its fields (TEXT-009).
- RENDER-005, measured by `PERFORMANCE=1 npx playwright test spec/acceptance/app-performance.spec.ts`
  on an Apple M3 Pro at 1600 × 1000, the slide at 100% (1280 wide), medians of 10 in each of 11 runs.
  A frame now runs from the change (the edit applied, or another slide shown) to the paint's end,
  earlier than the layout's start it ran from before. A slide of 30 objects and 300 words shown:
  frame 3.9 ms, 3.7 to 4.3 (the engine's layout 2.0 ms, the painter 0.3 ms). One letter typed in
  one object: frame 3.7 ms, 3.4 to 4.4 (layout 1.8 ms, paint 0.3 ms); it was 7.7 to 8.7 ms. The
  editor's render in the frame went from about 5.5 ms to about 1.5 ms: the Shape Fill and Outline
  buttons read the drawn slide only when their menu opens, the slide, its look and the theme's
  colours are read once per version of the deck, the Shape Styles gallery's styles once, the Slide
  Size button and the thumbnails read the size and the themes without the whole design context,
  and the spelling marks and the edited slide's thumbnail are drawn after the frame. The painter's
  time is what it takes to send the canvas its commands, not the GPU's drawing.
- Thumbnails: of 64 slides, 24 are drawn when the deck opens, the 8 in view and a pane's height
  above and below; scrolled to the end, those then in view are drawn, 40 in all.
