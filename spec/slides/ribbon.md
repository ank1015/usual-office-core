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
- Selecting a shape, text box or line adds the Shape tab after View, its name in orange.
  Selecting objects with a click on the slide chooses their contextual tab (Shape, Picture,
  Table) from whichever tab was chosen, as PowerPoint for the web does; a click that puts the
  caret in an object's text chooses Home; a paste keeps the tab. Deselecting takes the tab away
  and goes back to Home.

### SLIDES-RIBBON-002: Home

`02-home-ribbon.png`, as PowerPoint for the web's: Undo ⌄ | Paste ⌄ · Format Painter (Cut,
Copy, Paste, Duplicate in Paste ⌄; Delete in ⋯) | New Slide ⌄ · Layout ⌄ · Hide Slide | Font ·
Font Size · Grow Font Size · Shrink Font Size · Bold · Italic · Underline · Highlight ⌄ · Font
Color ⌄ · More Font Options (Strikethrough, Subscript, Superscript, Change Case ›, Clear
Formatting) | Bullets ⌄ · Align ⌄ · More Paragraph Options (Numbering Library ›, Decrease and
Increase List Level, Line Spacing ›, Left To Right, Right To Left, Paragraph Options) | Shapes ⌄
· Shape Fill ⌄ · Shape Outline ⌄ · Quick Styles ⌄ · Arrange ⌄ | Find ⌄ (Find, Replace). Dictate,
Add-ins, Designer and Copilot are left out.

**Acceptance (Chromium):**

- The controls are in the order above, each group separated as in `02-home-ribbon.png`.
- New Slide adds a slide with the layout PowerPoint picks. Its ⌄ and Layout ⌄ are a gallery
  headed by the master's name, three columns of the layouts' pictures (their placeholders'
  outlines, from the layout's view) and names; the slide's layout is outlined in Layout ⌄.
- Layout ⌄ changes the selected slides' layout; Hide Slide hides and shows them, and shows
  whether they are hidden.
- With a shape whose text is all Calibri 18 selected, Font and Font Size show "Calibri" and
  "18"; with text of two sizes, Font Size is empty. The font list has no Theme Fonts, as
  PowerPoint for the web's.
- Bold, Italic and Underline set the selection's text (or the next typing at a caret), as one
  undo step, and show pressed when it all has it; Grow Font goes from 18 to 20 and Shrink Font
  back, by PowerPoint's steps.
- Highlight ⌄: the highlight colours, Eyedropper and No Color. Font Color ⌄: Theme Colors,
  Standard Colors, More Colors... and Eyedropper (off in browsers without one).
- More Font Options: Strikethrough, Subscript (⌘⇧-), Superscript (⌘⇧+), Change Case ›
  (Sentence case., lower case, UPPER CASE, Capitalize Each Word, tOGGLE cASE, keeping each run's
  formatting, SLIDES-TEXT-002), Clear Formatting, each one undo step.
- Bullets ⌄: Bullets (None and seven characters, `36-bullets-menu.png`) and Multi-Level List
  tiles. Numbering Library ›: None and seven schemes. Decrease and Increase List Level change the level; Line Spacing ›
  (1.0 to 3.0, Line Spacing Options...); Left To Right and Right To Left set the direction.
- Align ⌄: an Alignment tile row for Left, Center, Right and Justify, and one for Top, Middle
  and Bottom.
- Paragraph Options and Line Spacing Options... open the Paragraph dialog: Alignment;
  Indentation (Before text, Special: (none), First line or Hanging, By); Spacing (Before, After,
  Line Spacing: Single, 1.5 lines, Double, Exactly or Multiple, At).
- Format Painter copies the selected text's character formatting, or the shape's fill, line and
  effects (shadow, reflection, glow, soft edges), and the next click on text or a shape applies
  it; a double-click keeps it on until Escape.
- Shape Fill ⌄ (Theme Colors, Standard Colors, No Fill, More Shape Fill Colors..., Eyedropper)
  and Shape Outline ⌄ (the same, No Outline, Weight › ½, 1, 2¼, 4½ pt, Dashes › Solid, Round
  Dot, Dash, Arrows › with a line selected) set the selected shapes' fill and line.
- Quick Styles ⌄ shows the theme's shape styles (SLIDES-THEME-006), each drawn in the theme's
  colours; choosing one sets the selected shapes' fill, line and text colour.
- Arrange ⌄: Bring to Front (⌘⇧F), Bring Forward, Send Backward, Send to Back; Group, Ungroup
  (`27-arrange-menu.png`: no Regroup); Align › (Align to Slide or Align Selected Objects, then
  Left, Center, Right, Top, Middle, Bottom, and Distribute Horizontally and Vertically);
  Rotate › (Right 90°, Left 90°, Flip Vertical, Flip Horizontal, More Rotation Options...);
  Selection Pane (⌘F10). Each is one undo step. With two or more objects PowerPoint for the web
  also has Auto Fix under Position Objects; it is not planned: it asks a Microsoft service, which
  moved nothing in nine tries (`177-` to `180-`), so no rule could be taken from it.
- Find opens PowerPoint for the web's Find dialog (Find what, Match case, Find Next, Replace;
  `64-find-dialog.png`), not modal, and Replace its Find & Replace (Replace with and Replace All
  too; `63-find-replace-dialog.png`); Replace in Find turns it into Find & Replace. Find Next
  finds text in every slide's objects and notes, in order, selecting each match on its slide
  while the dialog keeps the keyboard; Replace replaces the match, and Replace All every match,
  as one undo step, saying how many.
- The Selection Pane lists the slide's objects front to back, groups with their children
  folded under a twist; each has an eye to hide and show it and a double-click renames it in
  place; Show All, Hide All, Bring Forward (▲) and Send Backward (▼) are at its top.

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
- Shapes ⌄ shows PowerPoint's groups (`40-shapes-gallery-top.png`: Shapes, Lines, Rectangles,
  Basic Shapes, Block Arrows, Equation Shapes, Flowchart, Stars and Banners, Callouts, Action
  Buttons), each tile drawn by the engine; choosing Oval then dragging adds an oval in the
  theme's fill.
- Table ⌄ (`112-insert-table-grid.png`) shows a grid of 10 × 8 cells under "Insert Table" and
  nothing else; pointing at a cell highlights the cells above and left of it and the heading
  names the size, "3x2 Table" (`181-`); clicking adds that table (SLIDES-TABLE-002) in the
  middle of the slide and selects it.
- What Insert adds (a table, pictures, icons) is selected with its contextual tab chosen, as a
  click on it would (`182-`, `183-`).
- Pictures ⌄ (`113-insert-pictures-menu.png`), under "Insert Picture", › This Device opens the
  file picker for PNG, JPEG, GIF, WebP, SVG and BMP; the picture is added (`addAsset`,
  `addShape` with `kind: 'picture'`) at its own size in CSS px, scaled to fit the slide when
  larger, in the slide's middle, selected, as one undo step. Dropping picture files on the slide
  adds each at the drop point.
- Icons (`121-stock-images-icons.png`) opens the Stock Images dialog on its Icons tab, the only
  tab kept: a search box, the categories as chips with a › to scroll them, and a grid of icon
  tiles; clicking tiles selects them, and Insert adds each as an SVG picture 96 × 96 px in the
  theme's text colour, side by side in the slide's middle, as one undo step; Cancel closes it.
  The icons are the app's own (`packages/editor/src/slides/insert/icons.ts`), drawn for it and licensed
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

`05-design-ribbon.png`: Slide Size ⌄ (Standard (4:3), Widescreen (16:9), Custom Slide Size...)
· Background ⌄. Themes and Variants are Not planned for now (a deck keeps its
file's themes, and a new deck uses Usual, SLIDES-THEME-007). Visualize Slide and Design
Suggestions are left out; asking an agent to restyle a slide is the hosted product's.

**Acceptance (Chromium, 1512 × 862):**

- Custom Slide Size... opens the Slide Size dialog: Slide size for (the Display, Print and Other
  presets, or Custom), Width, Height, Slide orientation (Landscape, Portrait) and Slide scale
  (Scale to fit, Crop), set with `setSlideSize` as one undo step.
- Background ⌄, headed Format Background: Solid Fill (a split item with the colours), Insert
  Picture › This Device..., Apply to All and Reset Background.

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
- Review, `148-review-ribbon.png`: Proofing ⌄ (Hide Proofing Errors, Editor Settings;
  `149-review-proofing-menu.png`, `150-editor-settings-dialog.png`) · Check Accessibility
  (SLIDES-AGENT-010) | Mark All as Read, greyed | New Comment · Delete ⌄ · Previous · Next ·
  Show Comments ⌄. Show Changes is left out here.
- View, `10-view-ribbon.png`, as PowerPoint for the web's: Notes · Ruler | Slide Master · Slide
  Sorter · Normal | Zoom · Fit To Window. Immersive Reader is Not planned. Dark Mode is Not
  planned: the app has no dark mode in its chrome.

**Acceptance (Chromium, Review):**

- Review shows Proofing ⌄ · Check Accessibility | Mark All as Read (greyed) | New Comment ·
  Delete ⌄ · Previous · Next · Show Comments ⌄ in that order; Delete is greyed with no thread selected, and Previous and Next
  when the deck has no comments. SLIDES-EDIT-014 says what each does.

**Acceptance (Chromium, View; outline for the rest):**

- View › Notes shows and hides the notes pane as the status bar's Notes does.
- Slide Master, Slide Sorter and Normal each show their view (SLIDES-EDIT-009, -013), the view
  shown pressed.
- Zoom opens PowerPoint for the web's Zoom to dialog (`77-zoom-dialog.jpg`): Fit, 400%, 200%,
  150%, 100%, 66%, 50% or 33%, with OK and Cancel; OK sets the slide's zoom. Fit To Window fits the slide to the window.
- In Slide Sorter, Notes, Zoom and Fit To Window are off.
- Ruler shows inch rulers above and beside the slide (also on the slide's right-click menu).
  While text is edited, their 0 is where the text starts, and the top one has the paragraph's
  first-line, hanging and left indent markers and its tab stops: dragging a marker sets the
  indent, a click adds a tab stop, and a tab stop dragged off the ruler is taken away.
- From Beginning starts the show at slide 1 (Phase 4); Check Accessibility lists findings.

### SLIDES-RIBBON-009: Contextual tabs

- Shape, `11-shape-ribbon.png`, `47-` and `170-shape-tab-drawn-shape.jpg`: Change Shape ⌄ ·
  Text Box | Shape Styles gallery · Shape Fill ⌄ · Shape Outline ⌄ | Alt Text | Arrange ⌄
  (Bring Forward, Bring to Front, Send Backward, Send to Back, Group, Ungroup, Align ›, Rotate
  ›, Selection Pane) | Width · Height, with no ⋯. PowerPoint for the web has no Shape Effects,
  WordArt Styles, Text Fill, Text Outline or Text Effects: not on this tab, its overflow, Home,
  the Format Options pane (Shape Options, Text Options, Shadow, Reflection) or the right-click
  menus, for a drawn shape or its selected text, at 1512 px. A file's shape and text effects,
  outlines and fills are kept and drawn (SLIDES-RENDER-003). Nor has it Edit Points or Merge
  Shapes, with one shape selected or two (`174-two-shapes-context-menu.png`,
  `175-arrange-two-shapes.jpg`).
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
  | Width (inches, with arrows) · Height, and nothing in an overflow. The Format Options pane
  opens from the object's right-click menu and from Rotate › More Rotation Options....
- Change Shape ⌄ is the Shapes gallery; choosing one changes the selected shapes' geometry,
  keeping their boxes, text and formatting (`changeShape`), as one undo step.
- Text Box is the Insert tab's.
- The Shape Styles gallery's ⌄ shows the theme's 42 styles in seven columns and six rows, then
  the presets; choosing one sets the shape's style.
- Shape Effects ⌄: Shadow ›, Reflection ›, Glow ›, Soft Edges › with PowerPoint's presets.
- WordArt Styles ⌄, Text Fill ⌄, Text Outline ⌄ and Text Effects ⌄ set the text of the shape
  (or the selected text while editing).
- Alt Text opens the Alt Text pane, with PowerPoint's text, a description box and Mark as
  decorative.
- Format Options pane: Shape Options (Width, Height, Rotation Angle, Lock Aspect Ratio), Text
  Options (Do not Autofit, Shrink text on overflow, Resize shape to fit text; the four
  margins), Shadow and Reflection (a switch, Color, Transparency, Size, Blur, Angle, Distance).
- Width and Height show the selection's size in inches to two places; typing 3" and Enter makes
  it 3 inches (288 px); the arrows step by 0.1".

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
  and Content credentials left out). Layers opens the Selection pane (⌘F10). Set as Background ›
  (`184-`) has Apply to this slide and Apply to all slides: the picture, uncropped, becomes the
  background and leaves the slide, as one undo step (`185-`).

**Acceptance (Chromium, 1512 × 862), Graphics:**

- Selecting an icon or another SVG picture adds the Graphics tab after View (`200-`): Graphics
  Styles (seven inline, ⌄ for all) | Change Graphic ⌄ | Graphics Fill ⌄ · Graphics Outline ⌄ |
  Alt Text | Arrange ⌄ | Width · Height. Convert to Shape is not there, as in PowerPoint for the
  web.
- Graphics Styles (`186-`) has PowerPoint's 28, in four rows of Dark 1 and Accent 1 to 6, named
  in tooltips: Light 1 Fill, Colored Outline - …; Colored Fill - …, No Outline; Colored Fill -
  …, Dark 1 Outline; Transparent, Colored Outline - ….
- Graphics Fill ⌄ (`187-`): Theme Colors, Standard Colors, No Fill, More Fill Colors…,
  Eyedropper. Graphics Outline ⌄ (`188-`): the same with No Outline and More Outline Colors….
  A style, fill or outline writes the graphic's SVG again with it (every drawn element filled
  and outlined, a ¾ pt outline) and changes the picture to it, as one undo step.
- Change Graphic ⌄ (`202-`) is Change Picture's: This Device and Icons (Stock Images and Search
  on Web left out).
- A graphic's right-click menu (`201-`, `189-`): Cut, Copy, Paste | Layers, Change Graphic ›,
  Format Options, Bring to Front › (Bring to Front, Bring Forward), Send to Back › (Send to
  Back, Send Backward), Alt Text | New Comment; Add Animation comes with Phase 4. Its mini
  toolbar has Graphics Styles, Graphics Fill and Graphics Outline, then New Comment.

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
