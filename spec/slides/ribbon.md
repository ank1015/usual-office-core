# Slides: the chrome and the ribbon

The slides editor looks and works like PowerPoint for the web with its simplified (single-line)
ribbon, at a 1512 × 862 window, as Sheets follows Excel's (SHEETS-RIBBON-001). The reference is
`spec/reference/powerpoint/` (its README and screenshots). Where this file and the reference
differ, this file wins. It says what is kept and what is left out. This is Phase 3 (and Phase 4
for the Transitions, Animations and Slide Show tabs). Each requirement gets its full acceptance
criteria before its phase starts.

### SLIDES-RIBBON-001: The chrome

- **Top bar** (0–48): the same as Sheets' (the logo back to the workspace, the file name, the
  saved status, the search box for commands).
- **Tab row** (48–80): File, Home, Insert, Draw, Design, Transitions, Animations, Slide Show,
  Review, View. With an object selected, its contextual tab after View (Shape, Picture, Table
  and Layout, Chart, Video, Audio), in PowerPoint's orange. Help is left out. At the right:
  Comments, Present (with ⌄: From Beginning, From Current Slide, Presenter View), and the mode
  menu (Editing, Viewing). Catch up and Share are left out here; sharing is the hosted product's.
- **Ribbon** (a rounded card, 84–124): one row of controls in groups, with overflow into ⋯ as
  the window narrows, and the ⌄ at the end with Always Show and Collapse, as in Sheets.
- **Status bar**: SLIDES-TAB-007.

Menus, tooltips, dialogs, panes and motion are Fluent's, as SHEETS-RIBBON-001 describes, with
PowerPoint's orange accent in place of Excel's green.

**Acceptance (Chromium, 1512 × 862):**

- The slides tab's top bar and tab row are at the heights and places of a Sheets tab's, with the
  file name, saved status and File menu working as there.
- The tab row has File, Home, Insert and View in PowerPoint's order with the rest added as
  their phases come; the selected tab is underlined in PowerPoint's orange (#c43e1c).
- The ribbon is one row in a rounded card; narrowing the window moves the last groups into ⋯,
  and its ⌄ collapses and shows it again.
- Selecting a shape, text box or line adds the Shape tab after View, in orange, and selects it
  when a shape is drawn; deselecting takes it away and goes back to Home.

### SLIDES-RIBBON-002: Home

`02-home-ribbon.png`: Undo ⌄ · Paste ⌄ · Format Painter | New Slide ⌄ (the layouts) · Layout ⌄ ·
Hide Slide | Font · Font Size · Grow Font · Shrink Font · Bold · Italic · Underline ⌄ ·
Highlight ⌄ · Font Color ⌄ · More Font Options (Strikethrough, Subscript, Superscript,
Character Spacing ›, Change Case ›, Text Shadow, Clear Formatting) | Bullets ⌄ · Align ⌄ · More
Paragraph Options (Numbering ⌄, Decrease and Increase List Level, Line Spacing ›, Text
Direction ›, Align Text ›, Columns ›) | Shapes ⌄ · Shape Fill ⌄ · Shape Outline ⌄ · Arrange ⌄ ·
Quick Styles ⌄ | Find ⌄ (Find, Replace) · Select ⌄ (Select All, Selection Pane). Dictate,
Designer and Copilot are left out.

**Acceptance (Chromium):**

- The controls are in the order above, each group separated as in `02-home-ribbon.png`.
- New Slide adds a slide with the layout PowerPoint picks; its ⌄ and Layout ⌄ show each layout's
  picture (drawn by the painter, with its placeholders' prompts) and name, and add or set the
  one chosen.
- Layout ⌄ changes the selected slides' layout; Hide Slide hides and shows them, and shows
  whether they are hidden.
- With a shape whose text is all Calibri 18 selected, Font and Font Size show "Calibri" and
  "18"; with text of two sizes, Font Size is empty; theme fonts show as "Calibri Light
  (Headings)" and "Calibri (Body)" in the list's Theme Fonts.
- Bold, Italic and Underline set the selection's text (or the next typing at a caret), as one
  undo step, and show pressed when it all has it; Grow Font goes from 18 to 20 and Shrink Font
  back, by PowerPoint's steps.
- Highlight ⌄ and Font Color ⌄ pick theme or standard colours (and No Color for highlight).
- More Font Options has Strikethrough, Subscript, Superscript, Character Spacing › (Very Tight,
  Tight, Normal, Loose, Very Loose), Change Case › (Sentence case, lowercase, UPPERCASE,
  Capitalize Each Word, tOGGLE cASE), and Clear Formatting, each one undo step.
- Bullets ⌄ (None, the bullet characters) and Numbering ⌄ (None, 1., 1), I., A., a), a., i.)
  set the paragraphs' bullets; Decrease and Increase List Level change their level; Line
  Spacing › (1.0, 1.5, 2.0, 2.5, 3.0), Align ⌄, Text Direction ›, Align Text › (Top, Middle,
  Bottom) and Columns › (One, Two, Three) set them.
- Format Painter copies the selected text's character formatting, or the shape's fill, line and
  effects, and the next click on text or a shape applies it; a double-click keeps it on until
  Escape.
- Shape Fill ⌄ (theme colours, standard colours, No Fill, More Colors…) and Shape Outline ⌄
  (colours, No Outline, Weight ›, Dashes ›, Arrows ›) set the selected shapes' fill and line.
- Quick Styles ⌄ shows the theme's shape styles (SLIDES-THEME-006), each drawn in the theme's
  colours; choosing one sets the selected shapes' fill, line and text colour.
- Arrange ⌄: Bring to Front, Bring Forward, Send Backward, Send to Back; Group, Ungroup,
  Regroup; Align › (Left, Center, Right, Top, Middle, Bottom, to the slide with one object or
  to each other with more; Distribute Horizontally and Vertically with three or more); Rotate ›
  (Right 90°, Left 90°, Flip Vertical, Flip Horizontal); Selection Pane. Each is one undo step.
- Find opens a find bar that finds text in every slide's objects and notes, in order, selecting
  each match on its slide with Next and Previous; Replace replaces the match, and Replace All
  every match, as one undo step, saying how many.
- Select › Select All selects every object on the slide; Selection Pane opens at the right,
  listing the slide's objects front to back, with each one's eye to hide and show it, a
  double-click to rename it, dragging to reorder, and Show All and Hide All.

### SLIDES-RIBBON-003: Insert

`03-insert-ribbon.png`: New Slide ⌄ | Text Box · Table ⌄ | Pictures ⌄ · Cameo · Video ⌄ · Audio
| Shapes ⌄ · Stock Images · Icons · SmartArt ⌄ (P5) · Chart ⌄ | Link | New Comment | the header
and footer button ⌄ · Symbol ⌄ (both icons only). Cameo and Stock Images are left out, as are
Pictures ⌄'s Stock Images and Search on Web. PowerPoint for the web has no WordArt on Insert and
no Header and Footer dialog.

**Acceptance (Chromium):**

- New Slide works as on Home.
- Text Box, then a drag on the slide, adds a text box of that size and selects it; a click
  without a drag adds one of PowerPoint's default size there.
- Shapes ⌄ shows PowerPoint's groups (Recently Used Shapes, Lines, Rectangles, Basic Shapes,
  Block Arrows, Equation Shapes, Flowchart, Stars and Banners, Callouts, Action Buttons), each
  tile drawn by the engine; choosing Oval then dragging adds an oval in the theme's fill.
- Table ⌄ (`112-insert-table-grid.png`) shows a grid of 10 × 8 cells under "Insert Table" and
  nothing else; pointing at a cell highlights the cells above and left of it; clicking adds that
  table (SLIDES-TABLE-002) in the middle of the slide and selects it.
- Pictures ⌄ (`113-insert-pictures-menu.png`), under "Insert Picture", › This Device opens the
  file picker for PNG, JPEG, GIF, WebP, SVG and BMP; the picture is added (`addAsset`,
  `addShape` with `kind: 'picture'`) at its own size in CSS px, scaled to fit the slide when
  larger, in the slide's middle, selected, as one undo step. Dropping picture files on the slide
  adds each at the drop point.
- Icons (`121-stock-images-icons.png`) opens the Stock Images dialog on its Icons tab, the only
  tab kept: a search box, the categories as chips with a › to scroll them, and a grid of icon
  tiles; clicking tiles selects them, and Insert adds each as an SVG picture 96 × 96 px in the
  theme's text colour, side by side in the slide's middle, as one undo step; Cancel closes it.
  The icons are the app's own (`apps/web/src/slides/insert/icons.ts`), drawn for it and licensed
  as the app is.
- Chart ⌄ (`114-` to `117-insert-chart-gallery-*.png`) shows its groups as tiles named in their
  tooltips: Column (Clustered, Stacked, 100% Stacked), Line (Line, Stacked Line, 100% Stacked
  Line, each with and without markers), Pie (Pie, Doughnut), Bar and Area (as Column), X Y
  (Scatter). Combo, Waterfall, Funnel, Hierarchical, Statistical and Radar are left out until
  the chart model draws them. PowerPoint for the web makes a linked Excel workbook for the new
  chart's data; the editor adds a sheet tab instead (SLIDES-CHART-004).
- Link (enabled while text is selected or edited, `124-`, `125-link-*.png`) opens the Link dialog:
  Display text, then Webpage or file (Address) and This Presentation (First Slide, Last Slide,
  Next Slide, Previous Slide, and Slide Titles listing the slides as "1. Title"); Insert sets the
  text's link (`setLink`), as one undo step.
- The header and footer button ⌄ (`119-`, `120-`) has Footer and Slide Number; each opens the
  Footer pane: Footer (with its text box), Slide Number, Don't show on title slide, and Apply to
  All, which sets every slide (`setHeaderFooter`) as one undo step.
- Symbol ⌄ (enabled while editing text, `122-symbol-menu.png`) shows 25 symbols under "Symbol"
  (• € £ ¥ © ® ™ ± ≠ ≤ ≥ ÷ × ∞ µ α β π Ω Σ ° Δ ☺ ♥ ₹) and More Symbols…; choosing one types it at
  the caret. More Symbols… (`123-symbol-dialog.png`) opens the Symbol dialog: a grid of 101
  characters (those symbols, then ¿ ¡ — … and the accented Latin letters), the chosen one's
  Unicode name, Insert and Close.

### SLIDES-RIBBON-004: Draw

`04-draw-ribbon.png`: Undo · Select · Lasso Select · Eraser · Pens ⌄ · Highlighter · Ruler (P5).

**Acceptance (outline):** a pen stroke adds an ink object; the eraser removes strokes it
crosses; Lasso Select selects the strokes inside it.

### SLIDES-RIBBON-005: Design

`05-design-ribbon.png`: Slide Layout ⌄ · Slide Size ⌄ (Standard, Widescreen, Custom Slide
Size…) · Format Background. Themes and Variants are Not planned for now (a deck keeps its
file's themes, and a new deck uses Usual, SLIDES-THEME-007). Visualize Slide and Design
Suggestions are left out; asking an agent to restyle a slide is the hosted product's.

**Acceptance (Chromium, 1512 × 862):**

- Slide Layout ⌄ is the same layout gallery as Home's Layout.
- Slide Size ⌄: Standard (4:3), Widescreen (16:9), and Custom Slide Size… (a dialog with Width,
  Height, Orientation and the preset sizes). Changing to a smaller size asks Maximize or Ensure
  Fit, which scale the objects as `setSlideSize`'s `maximize` and `fit` do; one undo step.
- Background ⌄: Format Background (the Format pane for the slide's background), Hide Background
  Graphics, and Reset Background.

### SLIDES-RIBBON-006: Transitions

`06-transitions-ribbon.png`, `20-transitions-gallery.jpg`: Preview | the gallery (None, Morph,
Cut, Fade, Push, Wipe, then ⌄ for all 44 by group, and the deck's transition plugins) | Effect
Options ⌄ · Duration · Sound ⌄ · Advance (On Mouse Click, After) | Apply to All.

**Acceptance (outline):** choosing Fade sets the slide's transition and Preview plays it;
Duration and Advance After change it; Apply to All sets it on every slide.

### SLIDES-RIBBON-007: Animations

`07-animations-ribbon.png`, `21-` and `22-animations-gallery.jpg`: Preview | the gallery (None,
Appear, Fade, Fly In, then ⌄ for every preset by class) | Effect Options ⌄ | Start ⌄ · Duration
· Delay | Move Earlier · Move Later | Animation Pane · Animation Painter · Trigger ⌄.

**Acceptance (outline):** choosing Fly In on a shape adds an entrance effect that Preview
plays; Start, Duration and Delay change it; Move Earlier and Later reorder it.

### SLIDES-RIBBON-008: Slide Show, Review and View

- Slide Show, `08-slideshow-ribbon.png`: From Beginning · From Current Slide · Presenter View ·
  Custom Slide Show ⌄ | Set Up Slide Show · Rehearse Timings · Hide Slide. Rehearse with Coach
  is left out.
- Review, `09-review-ribbon.png`: Proofing ⌄ (Spelling, Set Proofing Language) · Check
  Accessibility (SLIDES-AGENT-010) | New Comment · Delete ⌄ · Previous · Next · Show Comments ⌄.
  Review Presentation, Mark All as Read and Show Changes are left out here.
- View, `10-view-ribbon.png`, as PowerPoint for the web's: Notes · Ruler | Slide Master · Slide
  Sorter · Normal | Zoom · Fit To Window. Immersive Reader is Not planned; Dark Mode is left out
  for now.

**Acceptance (Chromium, Review):**

- Review shows Proofing ⌄ · Check Accessibility | New Comment · Delete ⌄ · Previous · Next ·
  Show Comments ⌄ in that order; Delete is greyed with no thread selected, and Previous and Next
  when the deck has no comments. SLIDES-EDIT-014 says what each does.

**Acceptance (Chromium, View; outline for the rest):**

- View › Notes shows and hides the notes pane as the status bar's Notes does.
- Slide Master, Slide Sorter and Normal each show their view (SLIDES-EDIT-009, -013), the view
  shown pressed.
- Zoom opens PowerPoint's Zoom dialog: Fit, 400%, 200%, 100%, 66%, 50%, 33% or a percent from
  10 to 400; OK sets the slide's zoom. Fit To Window fits the slide to the window.
- In Slide Sorter, Notes, Zoom and Fit To Window are off.
- Ruler opens what SLIDES-EDIT-006 says.
- From Beginning starts the show at slide 1 (Phase 4); Check Accessibility lists findings.

### SLIDES-RIBBON-009: Contextual tabs

- Shape, `11-shape-ribbon.png`: Change Shape ⌄ · Edit Points · Text Box | Shape Styles
  gallery · Shape Fill ⌄ · Shape Outline ⌄ · Shape Effects ⌄ | WordArt Styles · Text Fill ⌄ ·
  Text Outline ⌄ · Text Effects ⌄ | Alt Text | Arrange ⌄ (Bring Forward, Bring to Front, Send
  Backward, Send to Back, Group, Ungroup, Regroup, Align ›, Rotate ›, Selection Pane) · Merge
  Shapes ⌄ | Width · Height.
- Picture, `131-picture-ribbon.png`: Edit Picture · Remove Background · Upscale · Erase | Change
  Picture ⌄ · Reset Picture ⌄ | Picture Styles gallery | Picture Border ⌄ · Format Picture | Alt
  Text | Arrange ⌄ | Crop ⌄ | ⋯ (Width, Height).
- Table, `100-table-ribbon.png`: one tab (no Table Design and Layout): Select ⌄ · Delete ⌄ ·
  Insert ⌄ | Merge · Split | Format Table · Distribute ⌄ | Align ⌄ · Cell Margins ⌄ | Style
  Options ⌄ · Table Styles ⌄ | Shading ⌄ | Borders ⌄ · Weight ⌄ · pen colour ⌄.
- Chart: not seen in PowerPoint for the web (inserting a chart failed there, `118-`), so left
  out until it can be looked at.
- Video and Audio: Play · Poster Frame · Trim · Fade · Volume · Start ⌄ · Loop · Rewind · Full
  Screen · Hide While Not Playing · Bookmarks.

**Acceptance (Chromium, 1512 × 862), Shape:**

- The Shape tab shows, as in `11-shape-ribbon.png`: Change Shape ⌄ · Text Box | the Shape Styles
  gallery (two styles inline, ⌄ for all) | Shape Fill ⌄ · Shape Outline ⌄ | Alt Text | Arrange ⌄
  | Width (inches, with arrows) · Height; Shape Effects, WordArt Styles, Text Fill, Text Outline,
  Text Effects and Format Pane follow in the ribbon's overflow.
- Change Shape ⌄ is the Shapes gallery; choosing one changes the selected shapes' geometry,
  keeping their boxes, text and formatting (`changeShape`), as one undo step.
- Text Box is the Insert tab's.
- The Shape Styles gallery's ⌄ shows the theme's 42 styles in seven columns and six rows, then
  the presets; choosing one sets the shape's style.
- Shape Effects ⌄: Shadow ›, Reflection ›, Glow ›, Soft Edges › with PowerPoint's presets.
- WordArt Styles ⌄, Text Fill ⌄, Text Outline ⌄ and Text Effects ⌄ set the text of the shape
  (or the selected text while editing).
- Alt Text opens the Alt Text pane, with a description box and Mark as decorative.
- Width and Height show the selection's size in inches to two places; typing 3" and Enter makes
  it 3 inches (288 px); the arrows step by 0.1".
- Edit Points and Merge Shapes (later round).

**Acceptance (Chromium, 1512 × 862), Picture:**

- Selecting a picture adds the Picture tab after View, in orange, as in `131-picture-ribbon.png`.
  Edit Picture, Remove Background, Upscale and Erase are left out.
- Change Picture ⌄ (`132-`) › This Device swaps the picture (`changePicture`) keeping size, crop
  and formatting, and › Icons opens the Icons dialog to swap it for an icon; Stock Images and
  Search on Web are left out. Reset Picture ⌄ (`133-`) has Reset Picture (no crop, line,
  effects or adjustments) and Reset Picture & Size (and the picture's own size).
- The Picture Styles gallery (six inline, ⌄ for all, `134-`) shows PowerPoint's 28 under
  "Styles", named in tooltips: Simple Frame, White; Beveled Matte, White; Metal Frame; Drop
  Shadow Rectangle; Reflected Rounded Rectangle; Soft Edge Rectangle; Double Frame, Black; Thick
  Matte, Black; Simple Frame, Black; Beveled Oval, Black; Compound Frame, Black; Moderate Frame,
  Black; Center Shadow Rectangle; Rounded Diagonal Corner, White; Snip Diagonal Corner, White;
  Moderate Frame, White; Rotated, White; Perspective Shadow, White; Relaxed Perspective, White;
  Soft Edge Oval; Bevel Rectangle; Bevel Perspective; Reflected Perspective Right; Bevel
  Perspective Left, White; Reflected Bevel, Black; Reflected Bevel, White; Metal Rounded
  Rectangle; Metal Oval (later round: they need the effects drawing).
- Picture Border ⌄ (`135-`) is the Shape tab's outline menu for the picture: Theme Colors,
  Standard Colors, No Outline, More Picture Outline Colors…, Eyedropper, Weight ›, Dashes ›.
- Format Picture opens the Format Picture pane: Picture Corrections (Brightness, Contrast,
  Saturation), Picture Transparency (Transparency, `139-`), Crop (Width, Height, Left, Top,
  `140-`), Shadow, Reflection. Transparency sets `adjust.transparency` as one undo step.
- Alt Text (`141-alt-text-pane.png`) opens the Alt Text pane: PowerPoint's prompt, a description
  box whose text is saved as `altText` when it loses focus, and Mark as decorative. Generate alt
  text for me is left out.
- Crop ⌄ (`136-`) has Crop (crop mode, SLIDES-EDIT-004), Crop to Shape › (the Shapes gallery:
  the picture's geometry) and More Crop Options (the Format Picture pane's Crop).
- ⋯ (`138-`) shows Width and Height in inches as on the Shape tab; setting one sets the other.
- A picture's right-click menu (`142-`): Cut, Copy, Paste | Layers | Picture Border ›, Set as
  Background ›, Arrange ›, Add Animation | Alt Text, Format Picture | New Comment (Edit Picture
  and Content credentials left out).

**Acceptance (Chromium, 1512 × 862), Table:**

- Selecting a table, or a cell in it, adds the Table tab after View, in orange, as in
  `100-table-ribbon.png`.
- Select ⌄ (`101-`): Select Table, Select Column, Select Row. Delete ⌄ (`102-`): Delete Columns,
  Delete Rows, Delete Table. Insert ⌄ (`103-`): Insert Above, Insert Below, Insert Left, Insert
  Right. Insert Below with a cell of the second row selected adds a row after it, formatted as
  it, as one undo step; deleting every row deletes the table.
- Merge is enabled with two or more cells selected and merges them (`mergeCells`); Split splits
  a merged cell back into its cells (`splitCell`).
- Format Table opens the Format Table pane (`110-`): Cell Size (Height, Width), Table Size
  (Height, Width, Lock Aspect Ratio), Cell Margins (Left, Right, Top, Bottom Margin), in inches.
- Distribute ⌄ (`104-`): Distribute Rows, Distribute Columns.
- Align ⌄ (`105-`): under "Alignment", left, centre and right, then top, middle and bottom, as
  icons; the cell's current ones are outlined.
- Cell Margins ⌄ (`106-`): Normal, None, Narrow, Wide (each with its four margins), Custom
  Margins… (the Format Table pane).
- Style Options ⌄ (`107-`): Header Row, First Column, Total Row, Last Column, Banded Rows,
  Banded Columns, the ones on outlined.
- Table Styles ⌄: "Table Styles", the deck's 74 built-in styles drawn from the theme, then
  Clear Table.
- Shading ⌄ (`108-`): Theme Colors, Standard Colors, No Fill, Cell Shading More Colors…,
  Eyedropper. Borders ⌄ (`109-`): No Border, All Borders, Outside Borders, Inside Borders | Top
  Border, Bottom Border, Left Border, Right Border | Inside Horizontal Border, Inside Vertical
  Border; Weight ⌄ and the pen colour ⌄ set the line the borders take.
- A cell's right-click menu (`111-`): Cut, Copy, Paste | Split, Format Table | Bullet ›,
  Numbering ›, Paragraph Options | Insert Link | New Comment.
