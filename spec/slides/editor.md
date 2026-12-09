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

### SLIDES-EDIT-002: The thumbnails pane

Each slide's number (with a hidden slide's number struck through), its thumbnail, and its
section headers (with collapse, rename and the section menu). Click, Shift-click and ⌘-click
select slides. Dragging moves them, and between sections. Enter adds a slide after the selected
one, with the layout PowerPoint picks (the next slide's, or Title and Content after the title
slide). Delete and Backspace delete. The right-click menu is PowerPoint's
(`24-slide-menu.jpg`): Cut, Copy, Paste, New Slide, Duplicate Slide, Delete Slide, Slide
Layout ›, Hide Slide, Link to this Slide, Add Section, New Comment.

### SLIDES-EDIT-003: Selecting objects

A click selects the frontmost object under the pointer (SLIDES-SHAPE-017), a second click on a
group selects the child, and a drag on the empty slide draws a selection rectangle. Shift-click
adds and removes. Tab and Shift-Tab go through the objects in stacking order. Escape selects the
parent, then nothing. ⌘A selects every object on the slide, or all text while editing text.
Hidden and locked objects are selected only from the Selection pane.

### SLIDES-EDIT-004: Handles

A selected object shows PowerPoint's handles: eight round resize handles, a rotate handle above,
and a yellow handle for each adjust value its geometry has. Shift keeps the aspect ratio (and
is the default for pictures and with `lockAspect`), Alt or Option resizes from the centre, and
Shift while rotating snaps to 15°. Lines and connectors show their two ends. Gluing a
connector's end shows the other shape's connection sites. A crop mode shows crop handles over
the faded whole picture.

### SLIDES-EDIT-005: Moving and nudging

Dragging moves objects, with smart guides (edges, centres and equal spacing to other objects
and the slide) and snapping to the grid when it is on. Arrow keys move by 1 px with snapping
off, or to the next grid line; Alt or Option with an arrow moves by 1 px always. Alt or Option
while dragging turns snapping off. ⌘D duplicates in place offset as PowerPoint offsets;
dragging with Alt or Option duplicates. Shift while dragging moves along one axis.

### SLIDES-EDIT-006: Rulers, gridlines and guides

View › Ruler shows rulers, with the text's indents and tabs while editing text. Gridlines and
drawing guides (View, and the right-click menu's Grid and Guides) are kept per deck in its view
settings, which a .pptx keeps in `viewProps.xml`.

### SLIDES-EDIT-007: Editing text

Typing on a selected shape, a double-click on it, or Enter starts editing its text. A click in
a placeholder's prompt starts editing it. The engine's layout places the caret and selection
(SLIDES-RENDER-001), and the browser's input goes through a hidden text field, so IME,
dictation, spelling and accessibility work. Every key in a word joins one undo step. Keys are
PowerPoint's: ⌘B, ⌘I, ⌘U, ⌘E/⌘L/⌘R/⌘J for alignment, Tab and Shift-Tab for list level at the
start of a paragraph, Shift-Enter for a line break, ⌘⇧> and ⌘⇧< to grow and shrink, and the
formatting the Home tab shows.

### SLIDES-EDIT-008: The Format pane

Format Shape and Format Picture, as PowerPoint's pane: Fill and Line, Effects, Size and
Properties, Picture, and the text's Fill, Outline, Effects and Text Box options. Each control is
one batch, sliders joining a step.

### SLIDES-EDIT-009: Slide Sorter

All slides as a grid of thumbnails by section, with zoom. Select, drag to move, cut, copy,
paste, duplicate, hide and delete as in the thumbnails pane.

### SLIDES-EDIT-010: Outline view

Each slide's title and body text as an outline (SLIDES-TEXT-008), editable. Tab and Shift-Tab
change a line's level; a line at the top level is a slide title, so promoting a body line makes
a new slide, as PowerPoint's outline does.

### SLIDES-EDIT-011: Notes Page and Reading view

Notes Page shows each slide's notes page (the slide picture and notes body) as it prints.
Reading view plays the show in the editor's window, with the status bar's previous and next.

### SLIDES-EDIT-012: The clipboard

Copying objects or slides writes the app's own format (the objects and their assets, resolved
formatting, and the source theme), HTML of their text, and a PNG. Pasting offers PowerPoint's
choices: Use Destination Theme, Keep Source Formatting, Picture, and Keep Text Only. Pasted text
from other apps follows Keep Text Only by default, pictures become pictures, and a sheet range
becomes a table (SLIDES-TABLE-005).

### SLIDES-EDIT-013: Slide Master view

View › Slide Master shows the masters and their layouts in the thumbnails pane, a Slide Master
ribbon tab (Insert Slide Master, Insert Layout, Delete, Rename, Preserve, Master Layout, Insert
Placeholder ⌄, Title, Footers, Themes, Colors, Fonts, Effects, Background Styles, Hide
Background Graphics, Slide Size, Close Master View), and edits them with the same tools.

### SLIDES-EDIT-014: Comments

The Comments pane shows threads, newest first, by slide. A slide comment's marker sits where it
was placed; an object's sits by the object. New Comment adds one on the selection.

### SLIDES-EDIT-015: Viewing mode

In Viewing mode, nothing changes the deck: the editor shows the slides and notes, and the show
and exports work.
