# Slides Phase 3: the check

Phase 3 is done when "the Phase 3 rows of the catalogue work in the app and its acceptance tests
pass". This is what the app did on 2026-12-10, at `slides` b3b19c83 plus the fixes listed at the
end, tried by hand (Playwright at 1512 × 862 on `vite preview`) on corpus decks and new ones; the
rows not the Insert or views work's were tried again after the slides-views merge. The eight
slides acceptance tests pass.

Each row is **works**, **partly** (some of it works), **missing** (not there), **broken** (there
but wrong) or **not checked**.

## Acceptance criteria

| Criterion                               | Result | What's wrong                                                                                                                                                                                                                                             |
| --------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EDIT-001 Normal view                    | works  | Notes typing was not undone in the pane while it had the focus: fixed.                                                                                                                                                                                   |
| EDIT-002 thumbnails: numbers, selection | works  | Numbers did not count from `firstSlideNum` (a deck starting at 0 showed 1): fixed.                                                                                                                                                                       |
| EDIT-002 drag, Enter, Delete, menu      | works  |                                                                                                                                                                                                                                                          |
| EDIT-002 sections                       | works  | Rename by double-click, Add Section with its name typed, and a slide dropped on a section name joining it.                                                                                                                                               |
| EDIT-002 selection, groups              | works  | A group shows a dashed box while a child is selected.                                                                                                                                                                                                    |
| EDIT-002 right-click menus              | works  | The empty slide's menu has Ruler; two objects' menu starts with Group › (`174-`): fixed.                                                                                                                                                                 |
| EDIT-004 handles                        | works  | Alt resizes from the centre; a connector glues to shapes in groups and follows them: fixed.                                                                                                                                                              |
| EDIT-005 moving and nudging             | works  | Shift keeps to one axis; Alt+arrow moves 1 px. PowerPoint for the web has no grid.                                                                                                                                                                       |
| EDIT-006 rulers                         | works  | Indent markers drag; a click adds a tab stop, which drags along and off the ruler (it took a new one): fixed.                                                                                                                                            |
| EDIT-007 editing text                   | works  | Text and HTML pasted from other apps go in, with Paste Options.                                                                                                                                                                                          |
| EDIT-008 Format Options pane            | works  | Shadow and Reflection fields set the effects; drawing them is RENDER-003.                                                                                                                                                                                |
| EDIT-009 Slide Sorter                   | works  |                                                                                                                                                                                                                                                          |
| EDIT-012 clipboard: shape to a slide    | works  | A copy pasted on another slide was offset 10 px: fixed.                                                                                                                                                                                                  |
| EDIT-012 pictures, text, TSV from apps  | works  | Pictures, text and HTML tables (a table, `173-`); tab-separated text is a text box, as PowerPoint for the web (`172-`).                                                                                                                                  |
| EDIT-013 Slide Master view              | works  |                                                                                                                                                                                                                                                          |
| EDIT-014 comments                       | works  | Reply, Resolve thread and Reopen work; open threads mark their thumbnails.                                                                                                                                                                               |
| EDIT-015 Viewing mode                   | works  | The mode menu at the tab row's end, as PowerPoint's; nothing changes the deck while Viewing, tried by hand.                                                                                                                                              |
| RIBBON-001 chrome                       | works  | Drawing a shape left Insert selected instead of the Shape tab: fixed.                                                                                                                                                                                    |
| RIBBON-002 Home menus                   | works  | New Slide's gallery is headed with the theme's name, as PowerPoint's.                                                                                                                                                                                    |
| RIBBON-002 Format Painter               | works  | Theme colours and runs without a highlight paint: fixed.                                                                                                                                                                                                 |
| RIBBON-002 bullets, Arrange             | works  | The spec said six bullets and Regroup; PowerPoint for the web has seven and no Regroup: spec fixed.                                                                                                                                                      |
| RIBBON-003 Insert                       | works  | Table ⌄'s grid had no lines (an undefined colour), its heading did not name the size, and what Insert added kept Insert chosen (`181-` to `183-`); the Symbol and Icons dialogs were narrower than PowerPoint's: fixed.                                  |
| RIBBON-004 Draw (Keep)                  | works  | Ink (`p:contentPart`, `ppt/ink`) is kept through .pptx and the native file (corpus 14).                                                                                                                                                                  |
| RIBBON-005 Design                       | works  | Slide Size dialog and Background menu as the spec. Background › Apply to All failed on a solid colour: fixed.                                                                                                                                            |
| RIBBON-008 Review                       | works  | Proofing ⌄, Mark All as Read and the comment commands; Check Accessibility is P5.                                                                                                                                                                        |
| RIBBON-008 View                         | works  | Notes, views, Zoom dialog, Fit To Window, Ruler; markers as EDIT-006.                                                                                                                                                                                    |
| RIBBON-009 Shape tab                    | works  | PowerPoint for the web has no Shape Effects, WordArt, text fill, outline or effects, Edit Points or Merge Shapes (`170-`, `174-`, `175-`): spec fixed. Auto Fix is Not planned: a Microsoft service that moved nothing in nine tries (`177-` to `180-`). |
| RIBBON-009 Picture tab                  | works  | Picture Styles gallery and crop handles. Picture Border had no Eyedropper; the right-click Layers was a submenu and Set as Background › was missing (`184-`, `185-`): fixed.                                                                             |
| RIBBON-009 Table tab                    | works  | Select, Delete, Insert, Distribute, Align, Cell Margins, Style Options, Shading, Borders menus as the spec. Shading had no Eyedropper: fixed.                                                                                                            |
| TAB-001 one change, two parts           | works  | `applyChange` applies a book part adding the tab, then the slides part to its deck, and its reverse removes both; a test covers it.                                                                                                                      |
| TAB-002 stored                          | works  |                                                                                                                                                                                                                                                          |
| TAB-003 in the menus                    | works  | One undo did not take a new tab away, for any tab kind: fixed for all five, while nothing else has changed the workbook.                                                                                                                                 |
| TAB-004 address                         | works  | Going back to a slides tab from another shows its first slide, as the spec says (not the slide left).                                                                                                                                                    |
| TAB-005 opening and exporting           | works  | Macros notice not tried (no corpus deck has macros).                                                                                                                                                                                                     |
| TAB-006 data links                      | works  | Paste Options' Link puts a `link` field in text; it showed 42, then 43 after B2 changed. Copying it pastes the same field.                                                                                                                               |
| TAB-007 status bar                      | works  |                                                                                                                                                                                                                                                          |
| TABLE-005 tables from sheets            | works  | A sheet range's HTML table pastes as a table.                                                                                                                                                                                                            |
| TABLE-006 tables in the editor          | works  | The strips above and left select a column or row, while a cell is edited too; their circles insert one (`207-` to `214-`).                                                                                                                               |
| CHART-004 charts in the editor          | works  | Corpus deck 15 draws both charts.                                                                                                                                                                                                                        |
| RENDER-003 the painter                  | partly | `slides-render.spec.ts` compares all 95 pictures with recorded thresholds; what's left is below. Small caps, inner shadows and right indents were drawn wrong: fixed.                                                                                    |
| RENDER-004 fonts                        | works  | No corpus deck embedded a font: 22-embedded-font does now, and its faces were not read; fixed, drawn with the font and kept through save.                                                                                                                |
| RENDER-005 speed                        | works  | `app-performance.spec.ts` (PERFORMANCE=1 only). Medians on an M3 Pro, 11 runs: a slide 3.9 ms (3.7 to 4.3), an edit 3.7 ms (3.4 to 4.4); 24 of 64 thumbnails drawn.                                                                                      |
| RENDER-006 pictures of slides           | works  |                                                                                                                                                                                                                                                          |

RENDER-003 against PowerPoint's pictures in `corpus/powerpoint/renders`: effects, the 17
underline styles, outline-only text, line spacing, turned cell text, diagonal borders, the 54
patterns, picture fills and picture colour adjustments are drawn as PowerPoint draws them. Still
off:

- 3D rotation and extrusion, and preset shadows, are approximations (09 slide 1).
- Calibri Light is drawn as Calibri (Carlito has no light weight), so titles are heavier.
- Text glow is a little stronger than PowerPoint's (05 slide 3).
- Text warps (05 slide 13) are not drawn at all: the text is drawn flat (`TextWarp` is read in
  `crates/drawingml` and kept, but the display list has no warp).
- Charts (15) are the furthest off of what is drawn: axis steps, gridline colours and bar widths
  differ from PowerPoint's.
- Kept objects (OLE, ink, 3D models; 14 slide 1) are grey boxes; PowerPoint draws their
  fallback pictures.
- `anchor="just"` and `"dist"` are drawn as top, and `anchorCtr` is not followed (05 slide 10).

## Catalogue rows

| Row                                  | Result | What's wrong                                                                                                                                                                 |
| ------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF export                           | works  |                                                                                                                                                                              |
| PNG per slide                        | works  |                                                                                                                                                                              |
| Print                                | works  |                                                                                                                                                                              |
| Copy a slide or object between decks | works  | Slides and objects, with their pictures, charts and notes (`pasteFrom`).                                                                                                     |
| Sections                             | works  |                                                                                                                                                                              |
| Header and footer                    | works  |                                                                                                                                                                              |
| Speaker notes                        | works  | Rich text in the notes pane; the notes master has no view, as in PowerPoint.                                                                                                 |
| Link to a slide                      | works  |                                                                                                                                                                              |
| Slide Master view                    | works  |                                                                                                                                                                              |
| Connectors                           | works  | Glue to shapes and to shapes in groups; moving a glued shape or its group reroutes the connector.                                                                            |
| Shape styles and theme styles        | works  |                                                                                                                                                                              |
| Arrange                              | works  |                                                                                                                                                                              |
| Merge shapes                         | works  | Not planned: PowerPoint for the web has none (`174-`, `175-`); catalogue fixed.                                                                                              |
| Selection pane                       | works  | Names, order, hide; PowerPoint for the web has no lock.                                                                                                                      |
| Alt text, decorative                 | works  |                                                                                                                                                                              |
| Smart guides, rulers                 | works  | As EDIT-006.                                                                                                                                                                 |
| Format painter                       | works  | As RIBBON-002.                                                                                                                                                               |
| Character                            | works  | PowerPoint for the web has no text fill, outline or effects commands.                                                                                                        |
| WordArt                              | partly | Warps are read and kept but not drawn: 05 slide 13 shows all 41 as plain text. PowerPoint for the web has no WordArt on Insert.                                              |
| Paragraph                            | works  |                                                                                                                                                                              |
| Lists                                | works  | Picture bullets not tried.                                                                                                                                                   |
| Text box properties                  | works  | No columns or direction commands, as PowerPoint for the web (`51-`, `176-`); a file's are kept.                                                                              |
| Hyperlinks                           | works  |                                                                                                                                                                              |
| Find and replace                     | works  | A match in the notes is selected in the notes pane: fixed.                                                                                                                   |
| Spelling and language                | works  | Proofing, spelling marks and Set Proofing Language.                                                                                                                          |
| Symbols                              | works  |                                                                                                                                                                              |
| Paste options                        | works  | None, as PowerPoint for the web (EDIT-012).                                                                                                                                  |
| Pictures                             | works  |                                                                                                                                                                              |
| Crop                                 | works  | Crop mode with crop handles.                                                                                                                                                 |
| Picture adjustments                  | partly | Picture Styles, corrections and transparency. Saturation stops at 200% (`a:hsl`); PowerPoint's goes to 400% (`144-`, `a14:saturation`).                                      |
| Change, reset, compress pictures     | works  | Change and Reset; no Compress, as PowerPoint for the web's Picture tab.                                                                                                      |
| Icons                                | partly | An icon gets the Picture tab; PowerPoint's Graphics tab (Styles, Change Graphic, Graphics Fill, Graphics Outline, `200-`, `183-`) and Change Graphic › (`201-`) are missing. |
| Insert table                         | works  |                                                                                                                                                                              |
| Style options                        | works  |                                                                                                                                                                              |
| Structure                            | works  |                                                                                                                                                                              |
| Cells                                | works  |                                                                                                                                                                              |
| Charts                               | works  |                                                                                                                                                                              |
| Theme parts                          | works  | Read and drawn; Themes on Design are Not planned.                                                                                                                            |
| Format background                    | works  | Solid, picture, Apply to All, Reset; PowerPoint for the web has no gradient, pattern or Hide Background Graphics (`203-`); a file's are drawn (10-structure).                |
| Slide size                           | works  |                                                                                                                                                                              |
| Comments                             | works  | As EDIT-014.                                                                                                                                                                 |
| Version history                      | works  | File › Version History: earlier versions shown, Save a Copy and Download; no Restore, as in PowerPoint.                                                                      |
| Views                                | works  |                                                                                                                                                                              |
| Panes                                | works  |                                                                                                                                                                              |
| Zoom                                 | works  | 10% to 400%, Fit.                                                                                                                                                            |
| Draw (Keep)                          | works  | As RIBBON-004.                                                                                                                                                               |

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
- A .pptx's embedded fonts are read and drawn with (RENDER-004, MODEL-016).

## The Insert work, checked again

On 2026-12-10, at `slides` 737af17f, the Insert agent's rows were tried again as a user would on
a release build, against the spec and PowerPoint's pictures (Playwright at 1512 × 862). Fixed:

- Small caps shrink only lowercase letters; inner shadows fall on the side their direction points
  to; a paragraph's right indent narrows its lines (RENDER-003).
- The slides panes, menus and dialogs drew no borders (`--x-line` was never defined): Table ⌄'s
  grid was blank, and pane boxes, the Find box and comment cards had no edges.
- Table ⌄'s heading names the size; a table, picture or icon inserted is selected with its tab
  chosen; the Symbol dialog has 15 columns and Close; the Icons dialog is as wide as PowerPoint's.
- Picture Border and Shading have Eyedropper and PowerPoint's More … Colors names; a picture's
  right-click Layers opens the Selection pane and Set as Background › is there.
- Background › Apply to All put nothing on the slides with a solid colour.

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
