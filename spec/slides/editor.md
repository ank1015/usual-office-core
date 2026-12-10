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

The notes are rich text: the engine lays them out at the pane's width (`deck.notesText`,
SLIDES-RENDER-006) and the painter draws them, and they are edited in place as a slide's text is
(SLIDES-EDIT-007), through the text operations on `<slide>:notes`. Home's font and paragraph
commands apply to them, Bold, Italic, Underline, Highlight, Font Color, More Font Options,
Bullets, Numbering and Align among them; Font Size, Grow Font and Shrink Font are off there, as
in PowerPoint for the web (`194-notes-selection-ribbon.png`). Their right-click menu is edited
text's (`195-notes-menu.png`). The notes master is kept from the file (SLIDES-MODEL-012) and has
no view, as in PowerPoint for the web.

**Acceptance (Chromium, 1512 × 862):**

- A new presentation shows the thumbnails pane at the left, 220 to 240 px wide, the slide in
  the middle fitted to the space with at least 16 px around it, and the status bar's zoom at the
  fitted percent.
- Making the window narrower fits the slide again, and the zoom follows it until a zoom is
  chosen; Fit Slide to Current Window fits it again.
- Notes on shows the notes pane under the slide with "Click to add notes"; typing "Say hi"
  there sets the slide's notes to "Say hi" as one undo step, kept after a reload. Dragging its
  top edge makes it taller and the slide smaller. Notes off hides it.
- Selecting "hi" in the notes and pressing Bold, then Bullets, makes it bold and the paragraph
  bulleted (`deck.textFormat('<slide>:notes', 4, 6)` bold); Font Size is off while the notes
  are edited.
- The thumbnails pane's collapse button hides it and gives the slide the width; its expand
  button shows it again.

### SLIDES-EDIT-002: The thumbnails pane

Each slide's number (with a hidden slide's number struck through), its thumbnail, and its
section headers (renamed in place, with the section menu; no collapse and no count, as
PowerPoint for the web's). Click, Shift-click and ⌘-click
select slides. Dragging moves them, and between sections. Enter adds a slide after the selected
one, with the layout PowerPoint picks (the next slide's, or Title and Content after the title
slide). Delete and Backspace delete. The right-click menu is PowerPoint's
(`24-slide-menu.jpg`): Cut, Copy, Paste | New Slide, Duplicate Slide, Delete Slide | Slide
Layout › | Hide Slide | Link to this Slide | Add Section (New Comment comes with comments).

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
  the slide and Slide Layout › Two Content changes its layout; New Comment starts a comment on
  the slide.
- A deck with sections shows each section's name above its first slide; clicking it selects
  its slides and a double-click renames it in place.
- Add Section on the second slide adds a section "Untitled Section" starting there, its name a
  field to type over; typing "Middle" and Enter renames it. Before it, the slides above are in
  "Default Section".
- The header's right-click menu has Rename Section, Remove Section, Move Section Up and Move
  Section Down, each one undo step.
- Dragging a slide onto a section's name moves it to the top of that section
  (`moveSlides`'s `section`); dropped between slides, it joins the section of the slide before.
- Tab goes through the slide's objects in stacking order and Shift-Tab back; Escape selects
  nothing; ⌘A selects every object on the slide.
- A click on a group selects the group, and a second click the child under the pointer, with
  the group's box shown dashed; Escape then selects the group, and again nothing.
- Dragging a child moves only it; a resize of the group scales its children.
- The right-click menu on objects is PowerPoint's: Cut, Copy, Paste | Layers (the Selection
  Pane), Group ›, Change Shape ›, Format Options, Arrange › (Bring to Front, Bring Forward, Send
  Backward, Send to Back) | Alt Text | Set Proofing Language | New Comment (⌘⇧M)
  (`171-shape-with-text-context-menu.png`; Open in Immersive Reader is Not planned). While editing text: a misspelled
  word's Spelling › (`152-text-spelling-menu.png`), then Cut, Copy, Paste | Bullets ›,
  Numbering ›, Paragraph Options | Insert Link (⌘K) | Set Proofing Language | New Comment. On
  the empty slide: Paste | Slide Layout ›, Background › | Ruler | New Comment
  (`206-slide-context-menu-background.jpg`; Designer is P5). Add Animation comes with
  Phase 4.
- The mini toolbar (`160-`, `161-`, `163-mini-toolbar-*.png`) shows over text selected with a
  drag (Font, Font Size, Grow Font Size, Shrink Font Size, Bold, Italic, Underline, Font Color ⌄
  | Format Painter, Align ⌄ | New Comment), by an object selected with a click (a shape's Quick
  Styles ⌄, Shape Fill ⌄, Shape Outline ⌄, Arrange ⌄; a picture's Crop, Change Picture ⌄,
  Arrange ⌄; then | New Comment), and with the right-click menu, above it in text and below it
  on objects. A click elsewhere, a key or a scroll takes it away; its commands act as the
  ribbon's.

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
- Picture › Crop ⌄ › Crop (`137-picture-crop-mode.png`) enters crop mode: the cropped-away parts
  of the whole picture drawn faded (darkened) around the cropped box, and eight black crop
  handles on the cropped box (corners as L-shapes, sides as bars). Dragging a crop handle 40 px
  in crops that side by 40 px of the box, with the faded picture staying where it is; dragging
  inside moves the picture under the crop.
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

### SLIDES-EDIT-006: Rulers

View › Ruler (and the slide's right-click menu) shows rulers, with the text's indents and tabs
while editing text. PowerPoint for the web has no gridlines or drawing guides, so there are
none (catalogue's Not planned); a .pptx's grid and guide settings in `viewProps.xml` are kept.

**Acceptance (Chromium):**

- View › Ruler shows a horizontal and a vertical ruler along the slide, in inches, with 0 at
  the slide's top left, or where the edited text starts; Ruler again hides them.
- While editing text, the horizontal ruler shows the paragraph's first-line indent, hanging
  indent and left indent markers and its tab stops, over the text's box; dragging a marker sets
  `marginLeft` and `indent` for the paragraphs the caret's range touches, as one undo step. A
  click on the ruler adds a tab stop there; dragging one moves it, and off the ruler removes it.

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

### SLIDES-EDIT-008: The Format Options pane

PowerPoint for the web's Format Options pane, at the right, 320 px wide, from the object's
right-click menu or Rotate › More Rotation Options.... Its sections collapse: Shape Options
(Width, Height, Rotation Angle, Lock Aspect Ratio), Text Options (Do not Autofit, Shrink text on
overflow, Resize shape to fit text; Left, Right, Top and Bottom Margin), Shadow (Add Shadow,
Color, Transparency, Blur, Angle, Distance) and Reflection (Add Reflection, Transparency, Size,
Blur, Distance). Each control is one batch, sliders joining a step. Fill and line are the
ribbon's; the slide's background is Design › Background.

**Acceptance (Chromium):**

- Typing a width and pressing Enter sets it; Lock Aspect Ratio keeps the ratio as the height
  changes.
- Add Shadow gives PowerPoint's outer shadow (60%, 5 pt blur, 45°, 3 pt); dragging Transparency
  updates the shape as it moves and is one undo step.
- Add Reflection draws the mirrored, fading copy under the shape; turning shadow and reflection
  on and off keeps the shape's glow and soft edges.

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
  one undo puts it back. Dropped on a section's name, with a line under it, the slides go to the
  top of that section.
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

Copying objects or slides keeps them in the app and puts their text on the system clipboard,
so a paste tells them from another app's copy. From another app, as PowerPoint for the web
(`162-paste-options.png`): pictures become pictures; text on the slide becomes a text box half
the slide wide, from the slide's middle, keeping the source's formatting; text pasted into
edited text takes the text's formatting. After an HTML paste, Paste Options "(Ctrl) ⌄" shows
under it (Ctrl on its own opens it): Keep Source Formatting, Merge Formatting (bold, italic and
underline only) and Paste Text Only, each replacing the paste as one undo step. An HTML table
(a sheet range, SLIDES-TABLE-005, or a web page's) becomes a table as wide as the slide, in its
middle, with no table style, each cell keeping its text's formatting, fill and borders, and no
Paste Options (`173-paste-html-table.jpg`); tab-separated text stays text in a text box
(`172-paste-tab-separated-text.jpg`).

Slides and objects copied in one slides tab paste into another as PowerPoint pastes into
another presentation (`pasteFrom`): Copy keeps what they are, with their pictures and charts,
so they paste even after the first tab changes or closes. A slide takes the other deck's
layout of the same name, else of the same kind, else its first, keeping its content, notes,
transition and animations; objects land where they were, a placeholder as a plain object.

**Acceptance (Chromium):**

- Copying a shape and pasting it on another slide adds it at the same place, selected.
- Copying a slide with a picture in one slides tab and pasting it in another adds the slide
  after the shown one, picture and all; objects pasted there land where they were.
- Pasting a PNG or JPEG from another app (or a file) adds a picture in the middle of the slide,
  at its own size fitted to the slide, selected.
- Pasting HTML with bold, a colour and a size from another app adds a text box keeping them,
  selected, with Paste Options under it; Paste Text Only makes it plain text, and one undo takes
  the paste away.
- While editing text, pasted HTML goes in at the caret in the text's formatting; Keep Source
  Formatting gives it the source's.
- Pasting an HTML table (a sheet range, SLIDES-TABLE-005) adds a table with those cells,
  selected, as one undo step; pasting tab-separated text adds a text box.

### SLIDES-EDIT-013: Slide Master view

View › Slide Master shows the masters and their layouts in the thumbnails pane and a Slide
Master ribbon tab, as PowerPoint for the web has them (`70-slide-master.jpg`, `71-insert-placeholder-menu.jpg`), and edits them
with the same tools.

The pane lists each master, numbered and 176 px wide, then its layouts under it, 124 px wide and
indented, hanging from the master on a dotted tree line. Each is drawn as it shows (its
background, the master's objects when it shows them, and its own objects with the placeholders'
text). A layout's tooltip is its name and place, "Title and Content Layout, Layout 2 of 11"; a
master's is its name, or "Slide N" for a master without one, and its place: "Slide 1 Slide
Master, Slide Master 1 of 1" (`78-master-tooltip.jpg`). The right-click menu is the slides'
(SLIDES-EDIT-009), every item off but Paste (`72-`, `81-master-pane-menu*.jpg`), which pastes
objects cut or copied in the app on the chosen layout or master, as ⌘V on the stage does.
The stage is Normal view's, with the same selecting,
handles, moving, text editing and Insert tab, on the chosen layout or master: `deck.slide` and
`deck.displayList` take a layout's or master's id. The tab row puts Slide Master before Home and
shows it; the other tabs stay. The notes pane is hidden. The status bar keeps "Slide 3 of 8",
has no Notes, and its view buttons are off; its zoom works on the stage.

The Slide Master tab is Insert Placeholder ⌄ | Background ⌄ | Close Master View:

- **Insert Placeholder** ⌄ (Content, Text) makes the next drag on the chosen layout draw a
  content or text placeholder; a click without a drag puts one 2 inches square with its corner
  there (`79-insert-placeholder-drawn.jpg`, `80-insert-placeholder-click.jpg`). The new
  placeholder is selected (`addShape { kind: 'placeholder' }`, SLIDES-SHAPE-001); Escape gives
  up. It is off while the master is chosen.
- **Background** ⌄ is off, as it is in PowerPoint for the web's Slide Master tab.
- **Close Master View** goes back to Normal view at the slide shown before, with Home's tab.

**Acceptance (Chromium):**

- Slide Master on a new presentation shows "Slide Master" selected before Home, the pane lists
  one master and its eleven layouts, and the shown slide's layout is chosen.
- The Slide Master tab has exactly Insert Placeholder, Background and Close Master View;
  Background is off; Insert Placeholder is off on the master.
- A text box drawn on the Title and Content layout, after Close Master View, shows on every
  Title and Content slide; one undo takes it away.
- Insert Placeholder › Text and a drag on the Title Only layout draw a text placeholder there,
  selected, the size dragged; a new slide on that layout has it; one undo takes it away.
- Close Master View shows Normal view at the slide shown before, with Home's tab.

### SLIDES-EDIT-014: Comments

The Comments pane (`126-comments-pane.jpg` to `128-comment-draft.jpg`) is a task pane at the
right, 320 px wide, titled Comments, opened by the tab row's Comments button, Review › Show
Comments ⌄ › Comments Pane and New Comment. Under its New button each thread is a card: the
author's initials in a circle and name, the text, the time (on the selected card), its replies,
and an "@mention or reply" box. The card's ⋯ menu has Link to comment, Edit comment, Resolve
thread and Delete thread, and a Like button sits by it. A resolved thread's card is headed
"✓ Resolved" with Link to comment, Reopen and Delete buttons. A new comment is a card with the
author, ×, an "@mention or comment" box and a send button; other cards' reply boxes read
"Another comment is in progress" meanwhile. Selecting a thread outlines its object on the slide
(or the slide) and shows a speech-bubble marker at the object's top right; a slide with
comments shows a speech bubble under its number in the thumbnails pane. @mentions, likes and
Link to comment need accounts and are left out.

**Acceptance (Chromium):**

- New Comment with a shape selected opens the pane with a new card whose box has the focus;
  typing "Check this" and ⌘Enter (or the send button) posts it (`addComment` with the shape),
  as one undo step; × drops the draft.
- New Comment with nothing selected posts a slide comment.
- Typing "Done" in a card's reply box and Enter adds a reply (`replyComment`) under it.
- ⋯ › Resolve thread folds the card under "✓ Resolved"; its Reopen button opens it again.
- ⋯ › Delete thread (or a resolved card's Delete) removes the card; one undo puts it back.
- Edit comment turns the text into a box; Enter saves it (`editComment`).
- Clicking a card selects it, shows its slide, outlines its object and shows the marker.
- Review › Previous and Next go through the deck's threads in slide order, showing each one's
  slide and card; Delete ⌄ has Delete, Delete All Comments on Slide, Delete All Comments in
  Presentation and Delete All Resolved Comments in Presentation; Show Comments ⌄ has Comments
  Pane (Show Markup and Show Advanced Markup are left out).

### SLIDES-EDIT-015: Viewing mode

In Viewing mode, nothing changes the deck: the editor shows the slides and notes, and the show
and exports work.

The mode menu is at the tab row's end, as PowerPoint for the web's (`190-mode-menu.png`):
Editing (Make any changes) and Viewing (View the file, but make no changes); Open in Desktop is
left out. A tab opens in Editing. While Viewing, the ribbon's commands are off; a click on the
slide selects nothing; the notes are read only; a click on a thumbnail or a Slide Sorter slide
shows it, the arrow keys move between slides, and nothing is dragged; the thumbnails' menu has
only Copy and Link to this Slide on (`191-viewing-thumbnail-menu.png`). Undo, Replace and Slide
Master view are off; the status bar's views and zoom, the show and File work.

**Acceptance (Chromium):** in Viewing mode, typing, dragging, Delete, Enter and ⌘Z on the slide
and the thumbnails change nothing, the thumbnails' menu has only Copy and Link to this Slide on,
the notes take no typing, and Slide Sorter and the show work; Editing again edits.
