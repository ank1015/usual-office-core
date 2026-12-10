# Slides Phase 3: the check

Phase 3 is done when "the Phase 3 rows of the catalogue work in the app and its acceptance tests
pass". This is what the app did on 2026-12-10, at `slides` b3b19c83 plus the fixes listed at the
end, tried by hand (Playwright at 1512 × 862 on `vite preview`) on corpus decks and new ones. The
seven slides acceptance tests pass.

Each row is **works**, **partly** (some of it works), **missing** (not there), **broken** (there
but wrong) or **not checked**.

## Acceptance criteria

| Criterion                               | Result      | What's wrong                                                                                                                                                        |
| --------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EDIT-001 Normal view                    | works       | Notes typing was not undone in the pane while it had the focus: fixed.                                                                                              |
| EDIT-002 thumbnails: numbers, selection | works       | Numbers did not count from `firstSlideNum` (a deck starting at 0 showed 1): fixed.                                                                                  |
| EDIT-002 drag, Enter, Delete, menu      | works       |                                                                                                                                                                     |
| EDIT-002 sections                       | partly      | Header menu right; double-click rename, Add Section typing and drops on a section name not tried (drops are being done).                                            |
| EDIT-002 selection, groups              | partly      | Click, child click, Tab, Esc, ⌘A work; no dashed box around the group while a child is selected.                                                                    |
| EDIT-002 right-click menus              | partly      | The empty-slide menu is Paste, Slide Layout, Background: no Ruler.                                                                                                  |
| EDIT-004 handles                        | partly      | Eight handles, rotate, Shift ratio, adjust and line ends work; Alt from the centre and connector glue not tried.                                                    |
| EDIT-005 moving and nudging             | works       | Shift axis lock, Snap to Grid and Alt+arrow not tried.                                                                                                              |
| EDIT-006 rulers                         | partly      | Rulers and indent markers show; dragging markers and tab stops not tried.                                                                                           |
| EDIT-007 editing text                   | partly      | Typing, keys, IME, sizes, copy and AutoFit work; pasting text from another app inserts nothing.                                                                     |
| EDIT-008 Format Options pane            | works       | Shadow and Reflection sections' fields not tried.                                                                                                                   |
| EDIT-009 Slide Sorter                   | works       |                                                                                                                                                                     |
| EDIT-012 clipboard: shape to a slide    | works       | A copy pasted on another slide was offset 10 px: fixed.                                                                                                             |
| EDIT-012 pictures, text, TSV from apps  | missing     | Pasting from other apps adds nothing; tab-separated text gives no table.                                                                                            |
| EDIT-013 Slide Master view              | works       |                                                                                                                                                                     |
| EDIT-014 comments                       | partly      | New, Delete ⌄ items and Previous/Next states work, .pptx comments show; reply and resolve not tried; no thumbnail marker.                                           |
| EDIT-015 Viewing mode                   | works       | The mode menu at the tab row's end, as PowerPoint's; nothing changes the deck while Viewing, tried by hand.                                                         |
| RIBBON-001 chrome                       | works       | Drawing a shape left Insert selected instead of the Shape tab: fixed.                                                                                               |
| RIBBON-002 Home menus                   | partly      | Font list showed Theme Fonts: fixed. New Slide's gallery is headed "Layouts", not the master's name.                                                                |
| RIBBON-002 Format Painter               | broken      | Painting a theme-coloured fill fails: "#e07a3fff is not a colour #rrggbb" (the colour keeps its alpha).                                                             |
| RIBBON-002 bullets, Arrange             | works       | The spec said six bullets and Regroup; PowerPoint for the web has seven and no Regroup: spec fixed.                                                                 |
| RIBBON-003 Insert                       | works       | Text Box, Link (both tabs), Symbol at the caret, More Symbols, Footer pane, Icons dialog, Chart. Spec's "Recently Used Shapes" fixed.                               |
| RIBBON-004 Draw (Keep)                  | not checked | Ink kept in .pptx not tried.                                                                                                                                        |
| RIBBON-005 Design                       | works       | Slide Size dialog and Background menu as the spec.                                                                                                                  |
| RIBBON-008 Review                       | partly      | No Proofing or Check Accessibility.                                                                                                                                 |
| RIBBON-008 View                         | works       | Notes, views, Zoom dialog, Fit To Window, Ruler; markers as EDIT-006.                                                                                               |
| RIBBON-009 Shape tab                    | partly      | No Shape Effects, WordArt Styles, Text Fill, Text Outline or Text Effects (in ⋯ or anywhere); Edit Points, Merge Shapes later.                                      |
| RIBBON-009 Picture tab                  | partly      | No Picture Styles gallery; the rest is there.                                                                                                                       |
| RIBBON-009 Table tab                    | works       | Select, Delete, Insert, Distribute, Align, Cell Margins, Style Options, Shading, Borders menus as the spec.                                                         |
| TAB-001 one change, two parts           | not checked | No test covers it.                                                                                                                                                  |
| TAB-002 stored                          | works       |                                                                                                                                                                     |
| TAB-003 in the menus                    | partly      | File › New and the Add menu work; one undo does not take a new tab away (the same for every tab kind).                                                              |
| TAB-004 address                         | works       | Going back to a slides tab from another shows its first slide, as the spec says (not the slide left).                                                               |
| TAB-005 opening and exporting           | works       | Macros notice not tried (no corpus deck has macros).                                                                                                                |
| TAB-006 data links                      | works       | Paste Options' Link puts a `link` field in text; it showed 42, then 43 after B2 changed. Copying it pastes the same field.                                          |
| TAB-007 status bar                      | works       |                                                                                                                                                                     |
| TABLE-005 tables from sheets            | missing     | Pasting a sheet range gives no table (the paste from apps above).                                                                                                   |
| TABLE-006 tables in the editor          | partly      | A click just above a column shows no column selection; the rest works.                                                                                              |
| CHART-004 charts in the editor          | works       | Corpus deck 15 draws both charts.                                                                                                                                   |
| RENDER-003 the painter                  | broken      | See below; no per-slide thresholds are recorded and no test compares.                                                                                               |
| RENDER-004 fonts                        | not checked | No corpus deck embeds a font.                                                                                                                                       |
| RENDER-005 speed                        | works       | `app-performance.spec.ts` (PERFORMANCE=1 only). Medians on an M3 Pro, 11 runs: a slide 3.9 ms (3.7 to 4.3), an edit 3.7 ms (3.4 to 4.4); 24 of 64 thumbnails drawn. |
| RENDER-006 pictures of slides           | works       |                                                                                                                                                                     |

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

| Row                                  | Result      | What's wrong                                                                                            |
| ------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------- |
| PDF export                           | works       |                                                                                                         |
| PNG per slide                        | works       |                                                                                                         |
| Print                                | works       |                                                                                                         |
| Copy a slide or object between decks | missing     | Paste in another deck finds nothing ("What was copied is no longer there.").                            |
| Sections                             | works       |                                                                                                         |
| Header and footer                    | works       |                                                                                                         |
| Speaker notes                        | works       | Rich text in the notes pane; the notes master has no view, as in PowerPoint.                            |
| Link to a slide                      | works       |                                                                                                         |
| Slide Master view                    | works       |                                                                                                         |
| Connectors                           | partly      | Elbow and curved draw; glue and rerouting not tried.                                                    |
| Shape styles and theme styles        | works       |                                                                                                         |
| Arrange                              | works       |                                                                                                         |
| Merge shapes                         | missing     | Later round.                                                                                            |
| Selection pane                       | partly      | Names, order, hide; no lock.                                                                            |
| Alt text, decorative                 | works       |                                                                                                         |
| Smart guides, rulers                 | partly      | As EDIT-006.                                                                                            |
| Format painter                       | broken      | As RIBBON-002.                                                                                          |
| Character                            | partly      | No text fill, outline or effects commands; underline styles drawn single.                               |
| Paragraph                            | works       |                                                                                                         |
| Lists                                | works       | Picture bullets not tried.                                                                              |
| Text box properties                  | not checked | Columns and direction not tried.                                                                        |
| Hyperlinks                           | works       |                                                                                                         |
| Find and replace                     | works       | Matches in notes not tried.                                                                             |
| Spelling and language                | missing     | No Proofing.                                                                                            |
| Symbols                              | works       |                                                                                                         |
| Paste options                        | works       | None, as PowerPoint for the web (EDIT-012).                                                             |
| Pictures                             | works       |                                                                                                         |
| Crop                                 | partly      | Crop mode handles being done.                                                                           |
| Picture adjustments                  | partly      | Format Picture pane has corrections and transparency; no Picture Styles.                                |
| Change, reset, compress pictures     | works       | Change and Reset; no Compress, as PowerPoint for the web's Picture tab.                                 |
| Icons                                | partly      | Insert works; no Convert to Shape.                                                                      |
| Insert table                         | works       |                                                                                                         |
| Style options                        | works       |                                                                                                         |
| Structure                            | works       |                                                                                                         |
| Cells                                | partly      | Text direction and diagonal borders not drawn (RENDER-003).                                             |
| Charts                               | works       |                                                                                                         |
| Theme parts                          | works       | Read and drawn; Themes on Design are Not planned.                                                       |
| Format background                    | partly      | Solid and picture; no gradient, pattern or Hide Background Graphics.                                    |
| Slide size                           | works       |                                                                                                         |
| Comments                             | partly      | As EDIT-014.                                                                                            |
| Version history                      | works       | File › Version History: earlier versions shown, Save a Copy and Download; no Restore, as in PowerPoint. |
| Views                                | works       |                                                                                                         |
| Panes                                | works       |                                                                                                         |
| Zoom                                 | works       | 10% to 400%, Fit.                                                                                       |
| Draw (Keep)                          | not checked | As RIBBON-004.                                                                                          |

## Fixed in this check

- The notes pane follows an undo while it has the focus (EDIT-001).
- A copy pasted on another slide lands in the same place (EDIT-012).
- Thumbnail numbers count from the deck's first slide number (EDIT-002).
- The font list has no Theme Fonts (RIBBON-002).
- Drawing a shape or line selects the Shape tab (RIBBON-001).
- ribbon.md: seven bullets, no Regroup, the Shapes gallery's first group is "Shapes", each as
  PowerPoint for the web's screenshots show.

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
