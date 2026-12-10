# Slides: the editor

How people edit a deck, after PowerPoint for the web: the views, the panes, selecting and
changing objects, editing text, guides and the clipboard. This is Phase 3. The rules here are
what it builds on. Each requirement gets its full acceptance criteria before the phase starts.
The chrome around it is SLIDES-RIBBON's. Every gesture is one batch of engine operations, so
people and agents share undo, history and conflicts (SLIDES-AGENT).

### SLIDES-EDIT-001: Normal view

Below the ribbon, as in `spec/reference/powerpoint/01-home-full-1456x830.jpg`: the slide
thumbnails pane at the left (about 230 px, with a button to collapse it), the slide in the
middle on the app's backdrop, fitted to the window until zoomed, and the notes pane below it
when Notes is on (resizable, "Click to add notes"). Task panes (Format, Comments, Animation,
Selection, Accessibility) open at the right, 320 px wide.

**Acceptance (Chromium, 1512 × 862):**

- A new presentation shows the thumbnails pane at the left, 220 to 240 px wide, the slide in
  the middle fitted to the space with at least 16 px around it, and the status bar's zoom at the
  fitted percent.
- Making the window narrower fits the slide again, and the zoom follows it until a zoom is
  chosen; Fit Slide to Current Window fits it again.
- Notes on shows the notes pane under the slide with "Click to add notes"; typing "Say hi"
  there sets the slide's notes to "Say hi" as one undo step, kept after a reload. Dragging its
  top edge makes it taller and the slide smaller. Notes off hides it.
- The thumbnails pane's collapse button hides it and gives the slide the width; its expand
  button shows it again.

### SLIDES-EDIT-002: The thumbnails pane

Each slide's number (with a hidden slide's number struck through), its thumbnail, and its
section headers (with collapse, rename and the section menu). Click, Shift-click and ⌘-click
select slides. Dragging moves them, and between sections. Enter adds a slide after the selected
one, with the layout PowerPoint picks (the next slide's, or Title and Content after the title
slide). Delete and Backspace delete. The right-click menu is PowerPoint's
(`24-slide-menu.jpg`): Cut, Copy, Paste, New Slide, Duplicate Slide, Delete Slide, Slide
Layout ›, Hide Slide, Link to this Slide, Add Section, New Comment.

**Acceptance (Chromium):**

- A deck of three slides shows three thumbnails numbered 1 to 3, each painted from its slide;
  a hidden slide's number is struck through.
- Clicking the second shows it; Shift-clicking the third selects both; ⌘-clicking the second
  leaves the third.
- Dragging the third above the first moves it there, with a line where it will go; one undo
  puts it back.
- Enter on a title slide adds a Title and Content slide after it and shows it; Enter on a
  Title and Content slide adds another.
- Delete removes the selected slides and shows the next; deleting the only slide is refused
  and the deck keeps it.
- The right-click menu has PowerPoint's items in its order; Duplicate Slide adds a copy after
  the slide and Slide Layout › Two Content changes its layout.
- A deck with sections shows each section's header above its first slide, with its name and
  slide count; clicking the header selects its slides, and its arrow collapses and expands
  them.
- Add Section on the second slide adds a section "Untitled Section" starting there and starts
  renaming it; typing "Middle" and Enter renames it. Before it, the slides above are in
  "Default Section".
- The header's right-click menu has Rename Section, Remove Section, Remove Section & Slides,
  Move Section Up and Move Section Down, each one undo step.
- Dragging a slide into another section moves it there.

### SLIDES-EDIT-003: Selecting objects

A click selects the frontmost object under the pointer (SLIDES-SHAPE-017), a second click on a
group selects the child, and a drag on the empty slide draws a selection rectangle. Shift-click
adds and removes. Tab and Shift-Tab go through the objects in stacking order. Escape selects the
parent, then nothing. ⌘A selects every object on the slide, or all text while editing text.
Hidden and locked objects are selected only from the Selection pane.

**Acceptance (Chromium):**

- A click on a shape selects it with its handles; a click on the empty slide selects nothing.
- Where two shapes overlap, a click selects the front one.
- A drag on the empty slide around two of three shapes selects those two.
- Shift-click adds a shape and Shift-click again takes it out.
- Tab goes through the slide's objects in stacking order and Shift-Tab back; Escape selects
  nothing; ⌘A selects every object on the slide.
- A click on a group selects the group, and a second click the child under the pointer, with
  the group's box shown dashed; Escape then selects the group, and again nothing.
- Dragging a child moves only it; a resize of the group scales its children.
- The right-click menu on objects is PowerPoint's: Cut, Copy, Paste, Edit Text (shapes with
  text), Group › (Group, Ungroup, Regroup), Bring to Front › (Bring to Front, Bring Forward),
  Send to Back › (Send to Back, Send Backward), Size and Position…, Format Shape…, Alt Text…,
  and Delete; a right-click on the empty slide has Paste, Layout ›, Format Background…, Grid
  and Guides › and New Slide.

### SLIDES-EDIT-004: Handles

A selected object shows PowerPoint's handles: eight round resize handles, a rotate handle above,
and a yellow handle for each adjust value its geometry has. Shift keeps the aspect ratio (and
is the default for pictures and with `lockAspect`), Alt or Option resizes from the centre, and
Shift while rotating snaps to 15°. Lines and connectors show their two ends. Gluing a
connector's end shows the other shape's connection sites. A crop mode shows crop handles over
the faded whole picture.

**Acceptance (Chromium):**

- A selected rectangle shows eight resize handles, a rotate handle above it, and no yellow
  handle; a rounded rectangle shows one yellow handle.
- Dragging the right handle 50 px makes it 50 px wider at 100% zoom, as one undo step, with the
  shape following the pointer while dragging.
- Shift while dragging a corner keeps the aspect ratio, as does a picture's corner without
  Shift; Alt or Option keeps the centre where it was.
- Dragging the rotate handle turns the shape about its centre; with Shift it turns by 15° steps.
- Dragging the rounded rectangle's yellow handle changes its adjust value to the engine's value
  for that point (`adjustAt`), and the corners follow while dragging.
- A line shows two end handles; dragging one moves that end only.
- A resized, rotated or flipped shape's handles sit on its turned box.
- Dragging a connector's end over a shape shows the shape's connection sites; letting go on one
  glues the end there (the connector's `start` or `end`). Moving or resizing that shape moves
  the glued end with it, in the same undo step.
- Picture › Crop (or a double-click on a picture) enters crop mode: the whole picture drawn
  faded at 40% opacity behind the cropped part, eight black crop handles (corners as L-shapes,
  sides as bars) on the cropped box, and the picture's own eight round handles on the whole
  picture. Dragging a crop handle 40 px in crops that side by 40 px of the box, with the faded
  picture staying where it is; dragging inside moves the picture under the crop; dragging a
  round handle scales the whole picture about the crop.
- Escape, Enter, a click outside the picture or Crop again leaves crop mode and applies the crop
  (`crop`, `x`, `y`, `width`, `height`) as one undo step; nothing changed applies nothing.

### SLIDES-EDIT-005: Moving and nudging

Dragging moves objects, with smart guides (edges, centres and equal spacing to other objects
and the slide) and snapping to the grid when it is on. Arrow keys move by 1 px with snapping
off, or to the next grid line; Alt or Option with an arrow moves by 1 px always. Alt or Option
while dragging turns snapping off. ⌘D duplicates in place offset as PowerPoint offsets;
dragging with Alt or Option duplicates. Shift while dragging moves along one axis.

**Acceptance (Chromium):**

- Dragging a shape 100 px right and 20 px down moves it by that at 100% zoom as one undo step;
  the shape follows the pointer while dragging.
- Each arrow key moves the selection 1 px; holding it moves it on, as one undo step for the run
  of key presses.
- ⌘D duplicates the selection 10 px right and down of it and selects the copy.
- Shift while dragging keeps the move to one axis.
- While dragging, a red dashed smart guide shows when an edge or centre comes within 5 screen
  px of another object's or the slide's, and the shape snaps to it; equal gaps between three
  objects show arrows. Alt or Option turns that off.
- With Snap to Grid on, a drag lands on the grid (or a guide, or a smart guide) and arrows move
  to the next grid line; Alt or Option with an arrow moves 1 px.
- Alt or Option while dragging leaves the objects where they were and drops copies, one undo
  step; the copies are selected.

### SLIDES-EDIT-006: Rulers, gridlines and guides

View › Ruler shows rulers, with the text's indents and tabs while editing text. Gridlines and
drawing guides (View, and the right-click menu's Grid and Guides) are kept per deck in its view
settings, which a .pptx keeps in `viewProps.xml`.

**Acceptance (Chromium):**

- View › Ruler shows a horizontal and a vertical ruler along the slide, in inches (centimetres
  in metric locales) with 0 at the slide's centre, as PowerPoint's; Ruler again hides them.
- While editing text, the horizontal ruler shows the paragraph's first-line indent, hanging
  indent and left indent markers and its tab stops, over the text's box; dragging a marker sets
  `marginLeft` and `indent` for the paragraphs the caret's range touches, as one undo step.
- View › Gridlines draws the grid every 1/12 inch's multiple the deck's spacing gives (default
  0.083 in), under the selection's handles; View › Guides shows the deck's guides, a horizontal
  and a vertical through the centre in a new deck.
- Dragging a guide moves it and shows its distance from the centre; dragging it off the slide
  removes it. Grid and Guides › Add Vertical Guide and Add Horizontal Guide add one at the
  centre.
- Grid and Guides › Snap to Grid, Display Grid, Display Guides, Smart Guides and the grid's
  spacing are kept in the deck's view settings, and after Download as PowerPoint and opening the
  file again they are the same.

### SLIDES-EDIT-007: Editing text

Typing on a selected shape, a double-click on it, or Enter starts editing its text. A click in
a placeholder's prompt starts editing it. The engine's layout places the caret and selection
(SLIDES-RENDER-001), and the browser's input goes through a hidden text field, so IME,
dictation, spelling and accessibility work. Every key in a word joins one undo step. Keys are
PowerPoint's: ⌘B, ⌘I, ⌘U, ⌘E/⌘L/⌘R/⌘J for alignment, Tab and Shift-Tab for list level at the
start of a paragraph, Shift-Enter for a line break, ⌘⇧> and ⌘⇧< to grow and shrink, and the
formatting the Home tab shows.

While editing, the object keeps its handles with a dashed outline, an empty placeholder shows
no prompt, and AutoFit follows the text as it changes (SLIDES-TEXT-006, measured as the slide
is drawn). A click outside, or Escape, ends editing and selects the object.

**Acceptance (Chromium):**

- A double-click in "Hello world" between "Hello" and " world" puts the caret there, on the
  engine's line, at the click's x; a click on a placeholder's prompt starts editing it with the
  prompt gone and the caret at the body's alignment.
- Typing on a selected shape starts editing it at the end of its text with the typed letter.
- Typing "Hello", a space and "there" then ⌘Z takes "there" away, and ⌘Z again "Hello ";
  ⌘⇧Z puts them back; each typing burst is one undo step, ended by a pause, a move of the
  caret, or formatting.
- Shift with the arrows, Home, End, ⌘ with the arrows (words, and the text's start and end),
  a drag, a double-click (a word) and a triple-click (a paragraph) select text, drawn as
  PowerPoint's selection over the engine's lines; typing replaces the selection.
- Enter starts a paragraph and Shift-Enter a line break; Backspace and Delete remove a
  character, a whole grapheme cluster, or the selection, and join paragraphs at their ends.
- Tab at the start of a bulleted paragraph makes it one level deeper, and Shift-Tab one level
  shallower; elsewhere Tab types a tab.
- Text typed through an IME (Japanese) lands as typed, with the composition underlined while
  it goes on.
- ⌘B, ⌘I and ⌘U toggle bold, italic and underline over the selection, or for the next typing at
  a caret; ⌘E, ⌘L, ⌘R and ⌘J align the paragraphs; ⌘⇧> and ⌘⇧< grow and shrink the font.
- Font, Font Size, Bold and the rest on Home show the formatting at the caret or over the
  selection (`deck.textFormat`), with the font box empty and the size box empty where it
  differs; choosing one sets it on the selection only.
- ⌘C and ⌘X copy the selected text as plain text and as HTML with its formatting; ⌘V pastes
  this app's copied text with its formatting, and other text as plain text taking the
  formatting at the caret; ⌘A selects all of the body's text.
- Typing past a shrink-on-overflow placeholder's bottom shrinks the text so it fits, as one undo
  step with the typing; a text box with Resize shape to fit text grows a line taller with each
  new line.
- Escape ends editing and selects the shape; clicking another shape ends editing and selects it.

### SLIDES-EDIT-008: The Format pane

Format Shape and Format Picture, as PowerPoint's pane: Fill and Line, Effects, Size and
Properties, Picture, and the text's Fill, Outline, Effects and Text Box options. Each control is
one batch, sliders joining a step.

It opens at the right, 320 px wide, from the Shape tab's Format Pane, the right-click menu's
Format Shape…, or Size and Position…, with Shape Options (Fill and Line, Effects, Size and
Properties) and Text Options (Text Fill and Outline, Text Effects, Text Box) as icon tabs, each
section collapsible. It follows the selection; with nothing selected it formats the slide's
background (Format Background).

**Acceptance (Chromium):**

- Fill › No fill, Solid fill, Gradient fill, Picture or texture fill (a picture from the
  device), Pattern fill and Slide background fill set the selection's fill as one undo step;
  Solid shows Color and Transparency.
- Line › No line, Solid line and Gradient line, with Color, Transparency, Width, Compound type,
  Dash type, Cap type, Join type and the arrows' Begin and End type and size.
- Effects: Shadow, Reflection, Glow and Soft Edges with their presets and values.
- Size and Properties: Height, Width, Rotation, Scale, Lock aspect ratio, Position (Horizontal,
  Vertical, from the top left corner), and Alt Text.
- Text Box: Vertical alignment, Text direction, Do not Autofit / Shrink text on overflow /
  Resize shape to fit text, the four margins, Wrap text in shape, and Columns.
- Dragging the transparency slider updates the shape as it moves and is one undo step; typing
  a width and pressing Enter sets it.
- With nothing selected, Format Background's Solid fill sets the slide's background, and Apply
  to All sets every slide's.

### SLIDES-EDIT-009: Slide Sorter

All slides as a grid of thumbnails by section, as PowerPoint for the web shows them. Select,
drag to move, cut, copy, paste, duplicate, hide and delete as in the thumbnails pane.

View › Slide Sorter and the status bar's Slide Sorter show it in place of the thumbnails pane,
the slide and the notes pane. The thumbnails are 248 px wide and wrap in rows across the window,
32 px apart, each with its slide number under its bottom left corner, counted from the deck's
first slide number (`firstSlideNum`, so a deck that starts at 0 numbers 0, 1, 2…). The selected
slides are outlined and their numbers coloured in the accent; a hidden slide is dimmed. A deck
with sections shows each section's name in bold on a row of its own above its first slide. The
zoom is off there: View's Notes, Zoom and Fit To Window, and the status bar's zoom, are
disabled, and the status bar has no Notes.

The menus are PowerPoint for the web's (`68-sorter-menu.jpg`, `69-sorter-section-menu.jpg`):

- A slide: Cut, Copy, Paste | New Slide, Duplicate Slide, Delete Slide | Hide Slide | Link to
  this Slide | Add Section, acting on the selected slides. Link to this Slide puts the slide's
  address (SLIDES-TAB-004) on the clipboard. The web's Open in Immersive Reader is left out
  (Immersive Reader is Not planned).
- A section's name: Rename Section, Remove Section, Move Section Up, Move Section Down. A click
  or right-click on it selects its slides.

**Acceptance (Chromium, 1512 × 862):**

- A deck of six slides shows six thumbnails in order, numbered 1 to 6, 248 px wide, with the
  shown slide selected and its number in the accent; a hidden slide is dimmed and its number is
  not struck through.
- After `setFirstSlideNumber { number: 0 }` the numbers are 0 to 5.
- Click, Shift-click and ⌘-click select as in the thumbnails pane; the arrow keys move the
  selection, Up and Down by a row; ⌘A selects every slide.
- Dragging the fifth before the second moves it there, with a vertical line where it will go;
  one undo puts it back.
- Delete removes the selected slides (never the last one); ⌘D duplicates them; ⌘C then ⌘V puts
  copies after the selection; each is one undo step.
- The slide menu has PowerPoint's items in its order and acts on the selected slides; the
  section menu has its four.
- A deck with sections shows each section's name above its first slide, without a count or an
  arrow; a click on it selects its slides; Move Section Down moves it and its slides after the
  next section.
- A double-click on a thumbnail, or Enter, shows that slide in Normal view.
- Zoom, Fit To Window, Notes and the status bar's zoom are disabled.

### SLIDES-EDIT-010: Outline view

Not planned: PowerPoint for the web has no such view.

### SLIDES-EDIT-011: Notes Page and Reading view

Not planned: PowerPoint for the web has no such view. Notes pages are still printed by File ›
Print › Print slides with notes (SLIDES-TAB-005), and the status bar's third view button is
PowerPoint for the web's Slide Show from the current slide (SLIDES-TAB-007).

### SLIDES-EDIT-012: The clipboard

Copying objects or slides writes the app's own format (the objects and their assets, resolved
formatting, and the source theme), HTML of their text, and a PNG. Pasting offers PowerPoint's
choices: Use Destination Theme, Keep Source Formatting, Picture, and Keep Text Only. Pasted text
from other apps follows Keep Text Only by default, pictures become pictures, and a sheet range
becomes a table (SLIDES-TABLE-005).

After a paste, a Paste Options button (the clipboard icon with ⌄) sits at the bottom right of
what was pasted until the next gesture; its menu has the choices that apply, and choosing one
puts back the paste as that choice in the same undo step. ⌘⇧V pastes as Keep Text Only.

**Acceptance (Chromium):**

- Copying a shape and pasting it on another slide adds it at the same place, selected, with
  the Paste Options button by it; its menu lists Use Destination Theme, Keep Source Formatting,
  Picture and Keep Text Only, with Use Destination Theme checked.
- Paste Options › Picture replaces the pasted shape with a picture of it (a PNG drawn by the
  painter at twice the slide's scale), at its place and size, as one undo step with the paste.
- Paste Options › Keep Text Only replaces it with a text box holding the shape's text.
- Keep Source Formatting keeps the colours, fonts and effects the shape showed on its slide
  (its resolved formatting) when the destination slide's theme differs; Use Destination Theme
  keeps the theme colours as theme colours, so they follow the destination's theme.
- Pasting a PNG or JPEG from another app (or a file) adds a picture in the middle of the slide,
  at its own size fitted to the slide, selected.
- Pasting text from another app adds a text box of the plain text in the deck's body font in
  the middle of the slide; pasting HTML takes its text only. While editing text, it is typed at
  the caret.
- Pasting tab-separated text or an HTML table (a sheet range, SLIDES-TABLE-005) adds a table
  with those cells.

### SLIDES-EDIT-013: Slide Master view

View › Slide Master shows the masters and their layouts in the thumbnails pane and a Slide
Master ribbon tab, as PowerPoint for the web has them (`70-slide-master.jpg`, `71-insert-placeholder-menu.jpg`), and edits them
with the same tools.

The pane lists each master, numbered and 176 px wide, then its layouts under it, 124 px wide and
indented, hanging from the master on a dotted tree line. Each is drawn as it shows (its
background, the master's objects when it shows them, and its own objects with the placeholders'
text). A layout's tooltip is its name and place, "Title and Content Layout, Layout 2 of 11"; a
master's is "Office Theme Slide Master, Slide Master 1 of 1". The right-click menu is the
slides' (SLIDES-EDIT-009), every item off (`72-master-pane-menu.jpg`; the web leaves Paste on,
which has nothing to paste into a layout list here). The stage is Normal view's, with the same selecting,
handles, moving, text editing and Insert tab, on the chosen layout or master: `deck.slide` and
`deck.displayList` take a layout's or master's id. The tab row puts Slide Master before Home and
shows it; the other tabs stay. The notes pane is hidden. The status bar keeps "Slide 3 of 8",
has no Notes, and its view buttons are off; its zoom works on the stage.

The Slide Master tab is Insert Placeholder ⌄ | Background ⌄ | Close Master View:

- **Insert Placeholder** ⌄ (Content, Text) adds a content or text placeholder to the chosen
  layout, half the slide's width and height in its middle, and selects it
  (`addShape { kind: 'placeholder' }`, SLIDES-SHAPE-001). It is off while the master is chosen.
- **Background** ⌄ is off, as it is in PowerPoint for the web's Slide Master tab.
- **Close Master View** goes back to Normal view at the slide shown before, with Home's tab.

**Acceptance (Chromium):**

- Slide Master on a new presentation shows "Slide Master" selected before Home, the pane lists
  one master and its eleven layouts, and the shown slide's layout is chosen.
- The Slide Master tab has exactly Insert Placeholder, Background and Close Master View;
  Background is off; Insert Placeholder is off on the master.
- A text box drawn on the Title and Content layout, after Close Master View, shows on every
  Title and Content slide; one undo takes it away.
- Insert Placeholder › Text on the Title Only layout adds a text placeholder there, selected;
  a new slide on that layout has it; one undo takes it away.
- Close Master View shows Normal view at the slide shown before, with Home's tab.

### SLIDES-EDIT-014: Comments

The Comments pane shows threads, newest first, by slide. A slide comment's marker sits where it
was placed; an object's sits by the object. New Comment adds one on the selection.

The pane is a task pane at the right, 320 px wide, titled Comments, opened by the tab row's
Comments button, Review › Show Comments and New Comment. Each thread is a card: the author's
initials in a circle, name, time, the text, its replies, and a "Reply" box; its ⋯ menu has Edit
comment, Delete thread and Resolve thread (Reopen thread when resolved). A resolved thread is
drawn greyed with "Resolved". A comment's marker on the slide is PowerPoint's speech bubble,
24 px, at its point, or at the top right of its object; clicking it selects its card.

**Acceptance (Chromium):**

- New Comment with a shape selected opens the pane with a new card whose box has the focus;
  typing "Check this" and ⌘Enter (or the send button) posts it (`addComment` with the shape),
  as one undo step; its marker shows at the shape's top right.
- New Comment with nothing selected posts a slide comment, its marker at the slide's top left.
- Typing "Done" in a card's Reply box and Enter adds a reply (`replyComment`) under it.
- ⋯ › Resolve thread greys the card and marks it Resolved; ⋯ › Reopen thread opens it again.
- ⋯ › Delete thread removes the card and its marker; one undo puts both back.
- Edit comment turns the text into a box; Enter saves it (`editComment`).
- Clicking a marker selects its card and scrolls to it; clicking a card shows its slide and
  selects its object.
- Review › Previous and Next go through the deck's threads in slide order, showing each one's
  slide and card; Delete ⌄ has Delete, Delete All Comments on Slide and Delete All Comments in
  This Presentation; Show Comments ⌄ has Comments Pane and Show Markers.
- The pane shows the shown slide's threads first, newest first, then the other slides' under
  each slide's number.

### SLIDES-EDIT-015: Viewing mode

In Viewing mode, nothing changes the deck: the editor shows the slides and notes, and the show
and exports work.

**Acceptance (outline):** in Viewing mode, typing, dragging, the ribbon's editing commands and
the thumbnails' menu change nothing, and the show, Download as PowerPoint and PDF work.
