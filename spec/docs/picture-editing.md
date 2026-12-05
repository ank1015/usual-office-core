# Editing inline pictures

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

### DOCS-PIC-103: Clicking a live cell field

Clicking the left or right half of the displayed value places the caret immediately before
or after the field. Typing, arrows and deletion work immediately, even inside a long value.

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
