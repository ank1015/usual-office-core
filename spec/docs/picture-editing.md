# Pictures and drawing objects

### DOCS-PIC-101: A visible insertion point beside a picture

Inserting a picture leaves the document focused with a text-height caret at its trailing
edge. Moving to its leading edge also shows a text-height caret. Clicking beside a picture
or in the blank paper below returns to the nearest insertion point. Typing there preserves
the picture, including when it is the only content in the paragraph.

### DOCS-PIC-102: Keyboard editing of a selected picture

Escape collapses a picture selection immediately after the picture. Enter with exactly one
picture selected keeps it and starts a paragraph after it. Typing replaces the selected
picture. Left and Right cross the picture in one step, and Shift with either arrow selects
it as one character.

### DOCS-PIC-104: Resizing and preview

Dragging a side changes just its dimension. Corners and Shift-dragged sides preserve the
starting proportions. During the drag the opposite edge or corner stays fixed. The preview
and release use the same size, constrained to the available text width and page text height.
Each dimension stops at 15 points (20 pixels at 100% zoom) so adjacent handles remain usable.
A smaller original dimension can stay at its starting size. Resizing is one undoable edit.

### DOCS-PIC-105: Picture options

Right-click or double-click opens Picture options. Edit Alt Text changes the description.
Size sets width and height in points. Replace Picture chooses a local file and keeps the
current size and description. Rotate Right turns the picture clockwise a quarter turn.
Crop trims a percentage from each chosen edge, keeping at least some of each dimension.
Crop and rotation save the visible result as a static image. Each command is one undoable
edit in place and preserves the surrounding text.

### DOCS-PIC-106: Picture commands

Selecting a picture exposes the Picture ribbon, Layout Options and an object menu.
Height and Width in the ribbon and Size dialog initially keep proportions. Picture Styles,
Border, Reset Picture, Change Picture, Alt Text and Mark as decorative apply to the selection.
Crop has on-picture handles and a percentage dialog. Rotate supports quarter turns in either
direction, flips and a free rotation handle. Changes use the document undo history.

### DOCS-PIC-107: Picture placement

An inline picture occupies one text position. Dragging it moves that position to the drop
caret. Floating pictures stay on their anchor's page. Square allows words on both sides of a
centered picture and respects the Word drawing’s distance from text. Tight and Through may
use the same rectangular boundary. Top and Bottom reserves the full line width. Behind Text
and In Front of Text leave text flow unchanged. Position, alignment, stacking and dragging
set the placement. An anchor may move with its paragraph or be positioned relative to the page.
The editor and print use the anchor section’s paper, margins and columns for placement and wrapping.

### DOCS-PIC-108: Word drawings

The version 1 native format optionally stores drawing position, wrap and appearance.
Word export preserves paragraph and table order, writes inline extents in EMUs and gives
each drawing its own document property ID. Floating drawings retain their anchor and wrap.
Keep native metafile bytes for export and display a named placeholder when a browser
cannot display an image. Inserted basic shapes and text boxes export as DrawingML.
Text box paragraphs belong to the box and remain editable after import.
