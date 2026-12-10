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

**Acceptance (Chromium, 1512 × 862):**

- The Themes gallery shows six themes inline and the rest under ⌄: "This Presentation" (the
  deck's own themes) first, then the built-in themes (SLIDES-THEME-007), each drawn as a
  title-slide picture in its colours and fonts ("Aa"), with its name as the tooltip.
- Choosing a theme puts it on the deck's masters (`applyTheme`), so slides' backgrounds, text
  fonts and colours change, as one undo step; slides' own formatting stays.
- Variants show the theme's variants (other colour schemes and backgrounds) as four pictures;
  choosing one sets the master's colours and background, as one undo step. Its ⌄ has Colors ›,
  Fonts › and Background Styles ›, each the built-in schemes, which set the theme's colours,
  fonts, or the slides' background style.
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
- View, `10-view-ribbon.png`: Notes · Ruler · Gridlines · Guides | Normal · Outline · Slide
  Sorter · Notes Page · Reading View · Slide Master | Zoom · Fit to Window. Immersive Reader is
  left out. Dark Mode follows the app's theme.

**Acceptance (Chromium, View; outline for the rest):**

- View › Notes shows and hides the notes pane as the status bar's Notes does; Normal shows
  Normal view; Zoom picks a percent and Fit to Window fits the slide.
- The Presentation Views group is Normal · Outline · Slide Sorter · Notes Page · Reading View,
  and the Master Views group Slide Master; each shows its view (SLIDES-EDIT-009 to -011, -013),
  and the view shown is pressed. Zoom and Fit to Window set the Slide Sorter's thumbnails in
  Slide Sorter.
- Ruler, Gridlines and Guides open what SLIDES-EDIT-006 says.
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

**Acceptance (outline), the other contextual tabs:** selecting a picture shows the Picture tab;
Crop enters crop mode; selecting a table shows Table and Layout, and Insert Below adds a row.
