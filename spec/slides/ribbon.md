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
- Selecting a shape, text box or line adds the Shape tab after View, its name in orange, and
  selects it when a shape is drawn; deselecting takes it away and goes back to Home.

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
- Bullets ⌄: Bullets (None and six characters) and Multi-Level List tiles. Numbering Library ›:
  None and seven schemes. Decrease and Increase List Level change the level; Line Spacing ›
  (1.0 to 3.0, Line Spacing Options...); Left To Right and Right To Left set the direction.
- Align ⌄: an Alignment tile row for Left, Center, Right and Justify, and one for Top, Middle
  and Bottom.
- Paragraph Options and Line Spacing Options... open the Paragraph dialog: Alignment;
  Indentation (Before text, Special: (none), First line or Hanging, By); Spacing (Before, After,
  Line Spacing: Single, 1.5 lines, Double, Exactly or Multiple, At).
- Format Painter copies the selected text's character formatting, or the shape's fill and line,
  and the next click on text or a shape applies it; a double-click keeps it on until Escape.
- Shape Fill ⌄ (Theme Colors, Standard Colors, No Fill, More Shape Fill Colors..., Eyedropper)
  and Shape Outline ⌄ (the same, No Outline, Weight › ½, 1, 2¼, 4½ pt, Dashes › Solid, Round
  Dot, Dash, Arrows › with a line selected) set the selected shapes' fill and line.
- Quick Styles ⌄ shows the theme's shape styles (SLIDES-THEME-006), each drawn in the theme's
  colours; choosing one sets the selected shapes' fill, line and text colour.
- Arrange ⌄: Bring to Front (⌘⇧F), Bring Forward, Send Backward, Send to Back; Group, Ungroup,
  Regroup; Align › (Align to Slide or Align Selected Objects, then Left, Center, Right, Top,
  Middle, Bottom, and Distribute Horizontally and Vertically); Rotate › (Right 90°, Left 90°,
  Flip Vertical, Flip Horizontal, More Rotation Options...); Selection Pane (⌘F10). Each is one
  undo step.
- Find opens a find bar that finds text in every slide's objects and notes, in order, selecting
  each match on its slide with Next and Previous; Replace replaces the match, and Replace All
  every match, as one undo step, saying how many.
- The Selection Pane lists the slide's objects front to back, groups with their children
  folded under a twist; each has an eye to hide and show it and a double-click renames it in
  place; Show All, Hide All, Bring Forward (▲) and Send Backward (▼) are at its top.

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
- Review, `09-review-ribbon.png`: Proofing ⌄ (Spelling, Set Proofing Language) · Check
  Accessibility (SLIDES-AGENT-010) | New Comment · Delete ⌄ · Previous · Next · Show Comments ⌄.
  Review Presentation, Mark All as Read and Show Changes are left out here.
- View, `10-view-ribbon.png`, as PowerPoint for the web's: Notes · Ruler | Slide Master · Slide
  Sorter · Normal | Zoom · Fit To Window. Immersive Reader is Not planned. Dark Mode is Not
  planned: the app has no dark mode in its chrome.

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
  | Width (inches, with arrows) · Height; Shape Effects, WordArt Styles, Text Fill, Text Outline
  and Text Effects follow in the ribbon's overflow. The Format Options pane opens from the
  object's right-click menu and from Rotate › More Rotation Options....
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
- Edit Points and Merge Shapes (later round).

**Acceptance (outline), the other contextual tabs:** selecting a picture shows the Picture tab;
Crop enters crop mode; selecting a table shows Table and Layout, and Insert Below adds a row.
