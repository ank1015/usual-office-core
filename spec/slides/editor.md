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
- Crop handles (later round).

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

All slides as a grid of thumbnails by section, with zoom. Select, drag to move, cut, copy,
paste, duplicate, hide and delete as in the thumbnails pane.

View › Slide Sorter and the status bar's Slide Sorter show it in place of the thumbnails pane,
the slide and the notes pane. The thumbnails wrap in rows across the window, each with its
number under its bottom left corner (struck through when hidden). The status bar's zoom sets
their size: at 100% a thumbnail is 240 px wide, from 10% (60 px at the least) to 400%, and Fit
Slide to Current Window goes back to 100%.

**Acceptance (Chromium, 1512 × 862):**

- A deck of six slides shows six thumbnails in order, numbered 1 to 6, with the shown slide
  selected; at 100% they are 240 px wide, and at 50% 120 px wide and more to a row.
- Click, Shift-click and ⌘-click select as in the thumbnails pane; the arrow keys move the
  selection, Up and Down by a row; ⌘A selects every slide.
- Dragging the fifth before the second moves it there, with a vertical line where it will go;
  one undo puts it back.
- Delete removes the selected slides (never the last one); ⌘D duplicates them; ⌘C then ⌘V puts
  copies after the selection; each is one undo step.
- The right-click menu is the thumbnails pane's, and its commands act on the selected slides.
- A deck with sections shows each section's name and slide count above its first slide, on a
  row of its own; a click on it selects its slides, and its arrow collapses and expands them.
- A double-click on a thumbnail, or Enter, shows that slide in Normal view.

### SLIDES-EDIT-010: Outline view

Each slide's title and body text as an outline (SLIDES-TEXT-008), editable. Tab and Shift-Tab
change a line's level; a line at the top level is a slide title, so promoting a body line makes
a new slide, as PowerPoint's outline does.

View › Outline shows the outline pane, 320 px wide, in place of the thumbnails pane, with the
slide and the notes pane at the right. Each slide is its number, a slide icon and its title,
then the paragraphs of its first body, content or subtitle placeholder, indented by level. Each
edit is engine operations on those placeholders, one undo step per typing burst or command.

**Acceptance (Chromium):**

- A deck of a title slide "Plan" and a Title and Content slide "Steps" with the lines "One"
  and "Two" (the second one level deeper) shows "Plan", "Steps", "One" and "Two", "Two"
  indented one step more than "One".
- Clicking in a line shows its slide at the right; typing there changes that title or
  paragraph on the slide, and one undo takes the burst back.
- Enter at the end of a title adds a slide after it with New Slide's layout and puts the caret
  in its title; Enter in a body line starts a paragraph after it at its level.
- Tab on a body line makes it one level deeper (to level 9) and Shift-Tab one shallower.
- Shift-Tab on a first-level body line makes it the title of a new slide after its slide, with
  the lines after it one level shallower in the new slide's body; one undo puts it back.
- Tab on the title of any slide but the first makes it a first-level line at the end of the
  slide before, its own lines one level deeper after it, and deletes its slide; one undo puts
  it back.
- Backspace at the start of an empty body line removes it, and the caret goes to the end of
  the line before.

### SLIDES-EDIT-011: Notes Page and Reading view

Notes Page shows each slide's notes page (the slide picture and notes body) as it prints.
Reading view plays the show in the editor's window, with the status bar's previous and next.

**Notes Page.** View › Notes Page shows every slide's notes page, at the deck's notes size
(720 × 960 px unless the file says otherwise), one under another on the backdrop, fitted to
the window's width at most 100%, scrolled to the shown slide. Each page is
`deck.notesPage(slide)` drawn by the painter, the same drawing as PDF's notes pages
(SLIDES-RENDER-006). A click on a page shows its slide; a double-click goes to Normal view with
the notes pane. Page Up and Page Down go to the slide before and after.

**Reading view.** View › Reading View and the status bar's Reading View show the shown slide
fitted to the space under the ribbon (the header, tab row, ribbon and status bar stay), on a
dark backdrop, without handles. A click, Space, Enter, →, ↓ and Page Down go to the next slide
that is not hidden; ←, ↑, Page Up and Backspace to the one before; Home and End to the first
and last. After the last comes a black page, "End of slide show, click to exit."; going on
from it, or Escape, goes back to the view Reading view was opened from, at the slide shown.
The status bar shows "Slide 2 of 3", Previous and Next.

**Acceptance (Chromium):**

- Notes Page on a deck of two slides, the first with the notes "Say hi", shows two portrait
  pages; the first has the slide's picture in its upper half and "Say hi" under it.
- Page Down shows the second slide's page and the status bar says "Slide 2 of 2".
- Reading View on the first of three slides shows it without the thumbnails pane or handles;
  → and a click show slides 2 and 3, skipping a hidden one; Previous goes back one.
- After the last slide, → shows "End of slide show, click to exit.", and → again goes back to
  Normal view at the last slide; Escape at any slide goes back to Normal view at that slide.

### SLIDES-EDIT-012: The clipboard

Copying objects or slides writes the app's own format (the objects and their assets, resolved
formatting, and the source theme), HTML of their text, and a PNG. Pasting offers PowerPoint's
choices: Use Destination Theme, Keep Source Formatting, Picture, and Keep Text Only. Pasted text
from other apps follows Keep Text Only by default, pictures become pictures, and a sheet range
becomes a table (SLIDES-TABLE-005).

**Acceptance (outline):** copying a shape and pasting it into another workbook's deck keeps its
look, with Use Destination Theme and Keep Source Formatting giving the two looks; pasting text
from a web page gives plain text in the deck's font; pasting a sheet range gives a table.

### SLIDES-EDIT-013: Slide Master view

View › Slide Master shows the masters and their layouts in the thumbnails pane, a Slide Master
ribbon tab (Insert Slide Master, Insert Layout, Delete, Rename, Preserve, Master Layout, Insert
Placeholder ⌄, Title, Footers, Themes, Colors, Fonts, Effects, Background Styles, Hide
Background Graphics, Slide Size, Close Master View), and edits them with the same tools.

The pane lists each master, numbered, then its layouts below it, smaller and indented; each is
drawn as it shows (its background, the master's objects when it shows them, and its own
objects with the placeholders' text). A layout's tooltip says its name and which slides use it
("Title Slide Layout: used by slide 1"). The stage is Normal view's, with the same selecting,
handles, moving, text editing and Insert tab, on the chosen layout or master: `deck.slide` and
`deck.displayList` take a layout's or master's id. The tab row puts Slide Master before Home
and shows it. The notes pane is hidden, and the status bar says "Slide Master".

The Slide Master tab: Insert Slide Master · Insert Layout | Delete · Rename · Preserve |
Hide Background Graphics | Close Master View. Master Layout, Insert Placeholder, Title, Footers,
Themes, Colors, Fonts, Effects, Background Styles and Slide Size are later rounds (Design's
themes and slide size work on the deck meanwhile).

- **Insert Slide Master** adds a master with a new deck's eleven layouts after the last
  (`addMaster`), named "Custom Design", and shows it.
- **Insert Layout** adds "Custom Layout" after the chosen layout in its master, a copy of the
  master's Title Only layout (`addLayout`), and shows it.
- **Delete** deletes the chosen layout (`deleteLayout`), or the chosen master with its layouts
  (`deleteMaster`). It is off while a slide uses it, or for a master's last layout or the last
  master, with the reason as its tooltip.
- **Rename** opens Rename Layout (or Rename Master) with the name selected; Rename sets it
  (`updateLayout`, `updateMaster`).
- **Preserve** keeps the chosen master when no slide uses it (`updateMaster { preserve }`),
  shown pressed when set.
- **Hide Background Graphics** hides the master's objects on the chosen layout
  (`updateLayout { showMasterShapes }`), shown pressed when hidden.
- **Close Master View** goes back to Normal view at the slide shown before.

**Acceptance (Chromium):**

- Slide Master on a new presentation shows "Slide Master" selected before Home, and the pane
  lists one master and its eleven layouts, the Title Slide layout chosen.
- A text box drawn on the Title and Content layout, after Close Master View, shows on every
  Title and Content slide; one undo takes it away.
- Insert Layout adds "Custom Layout" after the chosen layout with a title placeholder, and
  shows it; Rename to "Agenda" renames it; Delete deletes it; each is one undo step.
- Delete is off on the Title Slide layout while slide 1 uses it.
- Preserve shows pressed after a click, and the master keeps `preserve` after a reload.
- Hide Background Graphics on a layout hides the master's own objects there.
- Close Master View shows Normal view at the slide shown before, with Home's tab.

### SLIDES-EDIT-014: Comments

The Comments pane shows threads, newest first, by slide. A slide comment's marker sits where it
was placed; an object's sits by the object. New Comment adds one on the selection.

**Acceptance (outline):** a comment added on a shape shows its marker by the shape and its thread
in the pane; a reply joins the thread.

### SLIDES-EDIT-015: Viewing mode

In Viewing mode, nothing changes the deck: the editor shows the slides and notes, and the show
and exports work.

**Acceptance (outline):** in Viewing mode, typing, dragging, the ribbon's editing commands and
the thumbnails' menu change nothing, and the show, Download as PowerPoint and PDF work.
