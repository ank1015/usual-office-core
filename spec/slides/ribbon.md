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
- Selecting a shape adds the Shape tab after View, in orange (later round).

### SLIDES-RIBBON-002: Home

`02-home-ribbon.png`: Undo ⌄ · Paste ⌄ · Format Painter | New Slide ⌄ (the layouts) · Layout ⌄ ·
Hide Slide | Font · Font Size · Grow Font · Shrink Font · Bold · Italic · Underline ⌄ ·
Highlight ⌄ · Font Color ⌄ · More Font Options (Strikethrough, Subscript, Superscript,
Character Spacing ›, Change Case ›, Text Shadow, Clear Formatting) | Bullets ⌄ · Align ⌄ · More
Paragraph Options (Numbering ⌄, Decrease and Increase List Level, Line Spacing ›, Text
Direction ›, Align Text ›, Columns ›) | Shapes ⌄ · Shape Fill ⌄ · Shape Outline ⌄ · Arrange ⌄ ·
Quick Styles ⌄ | Find ⌄ (Find, Replace). Dictate, Designer and Copilot are left out.

**Acceptance (Chromium):**

- The controls are in the order above, each group separated as in `02-home-ribbon.png`.
- New Slide adds a slide with the layout PowerPoint picks; its ⌄ lists the deck's layouts by
  name with their pictures and adds the one chosen.
- Layout ⌄ changes the selected slides' layout; Hide Slide hides and shows them, and shows
  whether they are hidden.
- With a shape whose text is all Calibri 18 selected, Font and Font Size show "Calibri" and
  "18"; with text of two sizes, Font Size is empty.
- Bold, Italic and Underline on a selected shape set its whole text's formatting as one undo
  step (`formatText`), and show pressed when all of its text has it; Grow Font goes from 18 to
  20 and Shrink Font back, by PowerPoint's steps.
- Font Color ⌄ picks a theme or standard colour and sets the text's colour.
- Bullets ⌄ and Align ⌄ set the selected shapes' paragraphs (`formatParagraphs`).
- Paste puts in what Cut or Copy took, objects on the shown slide and slides after it.
- Shapes ⌄ is the gallery of SLIDES-RIBBON-003.

### SLIDES-RIBBON-003: Insert

`03-insert-ribbon.png`: New Slide ⌄ | Text Box · Table ⌄ | Pictures ⌄ (This Device, the
workbook's pictures) · Video ⌄ · Audio | Shapes ⌄ · Icons · SmartArt ⌄ (P5) · Chart ⌄ | Link |
New Comment | Header & Footer · Symbols ⌄ · WordArt ⌄. Cameo and Stock Images are left out.

**Acceptance (Chromium):**

- New Slide works as on Home.
- Text Box, then a drag on the slide, adds a text box of that size and selects it; a click
  without a drag adds one of PowerPoint's default size there.
- Shapes ⌄ shows PowerPoint's groups (Recently Used Shapes, Lines, Rectangles, Basic Shapes,
  Block Arrows, Equation Shapes, Flowchart, Stars and Banners, Callouts, Action Buttons), each
  tile drawn by the engine; choosing Oval then dragging adds an oval in the theme's fill.
- Table, Pictures, Video, Audio, Icons, Chart, Link, New Comment, Header & Footer, Symbols and
  WordArt (later rounds): each adds its object as SLIDES-TABLE, SLIDES-MEDIA and SLIDES-CHART
  say.

### SLIDES-RIBBON-004: Draw

`04-draw-ribbon.png`: Undo · Select · Lasso Select · Eraser · Pens ⌄ · Highlighter · Ruler (P5).

**Acceptance (outline):** a pen stroke adds an ink object; the eraser removes strokes it
crosses; Lasso Select selects the strokes inside it.

### SLIDES-RIBBON-005: Design

`05-design-ribbon.png`: Themes (the built-in themes, SLIDES-THEME-007) · Variants · Slide Layout
⌄ · Slide Size ⌄ (Standard, Widescreen, Custom Slide Size…) · Format Background. Visualize
Slide and Design Suggestions are left out; asking an agent to restyle a slide is the hosted
product's.

**Acceptance (outline):** choosing a theme restyles every slide as one undo step; Slide Size ›
Standard makes the deck 960 × 720; Format Background opens the Format pane at Fill.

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
- View, `10-view-ribbon.png`: Notes · Ruler · Gridlines · Guides | Normal · Outline · Slide
  Sorter · Notes Page · Reading View · Slide Master | Zoom · Fit to Window. Immersive Reader is
  left out. Dark Mode follows the app's theme.

**Acceptance (Chromium, View; outline for the rest):**

- View › Notes shows and hides the notes pane as the status bar's Notes does; Normal shows
  Normal view; Zoom picks a percent and Fit to Window fits the slide.
- Outline, Slide Sorter, Notes Page, Reading View, Slide Master, Ruler, Gridlines and Guides
  open what SLIDES-EDIT says (later rounds).
- From Beginning starts the show at slide 1 (Phase 4); Check Accessibility lists findings.

### SLIDES-RIBBON-009: Contextual tabs

- Shape, `11-shape-ribbon.png`: Change Shape ⌄ · Edit Points · Text Box | Shape Styles
  gallery · Shape Fill ⌄ · Shape Outline ⌄ · Shape Effects ⌄ | WordArt Styles · Text Fill ⌄ ·
  Text Outline ⌄ · Text Effects ⌄ | Alt Text | Arrange ⌄ (Bring Forward, Bring to Front, Send
  Backward, Send to Back, Group, Ungroup, Regroup, Align ›, Rotate ›, Selection Pane) · Merge
  Shapes ⌄ | Width · Height.
- Picture: Picture Styles · Crop ⌄ · Adjust ⌄ (Corrections, Color) · Transparency ⌄ · Change
  Picture · Reset Picture · Alt Text · Arrange · Width · Height.
- Table and Layout: Table Styles · Style Options · Shading ⌄ · Borders ⌄ | Insert Above, Below,
  Left, Right · Delete ⌄ · Merge · Split · Distribute · Cell Margins · Text Direction · Align.
- Chart: Chart Styles · Chart Elements · Edit Data · Change Chart Type.
- Video and Audio: Play · Poster Frame · Trim · Fade · Volume · Start ⌄ · Loop · Rewind · Full
  Screen · Hide While Not Playing · Bookmarks.

**Acceptance (outline):** selecting a picture shows the Picture tab; Crop enters crop mode;
selecting a table shows Table and Layout, and Insert Below adds a row.
