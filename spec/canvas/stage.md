# Canvas: the stage

The editor of a canvas tab, at the level of frames and pages: its chrome, the camera, the tools,
selecting, moving, resizing, rotating and duplicating frames, snapping, rulers and guides,
measuring, arranging, the frame rows of the Layers tab, the Pages list, find and replace, view
options, presenting, menus and shortcuts. Picking and editing elements inside a frame, the
frame runtime and the Design pane are CANVAS-EDIT's. Every change here is an operation of
CANVAS-MODEL or CANVAS-EL; each requirement names them and says which form one batch, which is
one undo step.

The look is a design tool's, in the app's theme: the app's top bar, menus, dialogs, fields, motion
and status bar (DOCS-BOOK-004), with a small menubar where the other tabs have their tab row and
ribbon, a floating toolbar at the foot of the stage, and docked sidebars on both sides of it, as in
doop's docked layout and Figma's.
The canvas's accent is `#7719aa` (OneNote's purple) where Word has blue and Excel green (the chosen
tool, the chosen sidebar tab, the primary button, selection, handles and snap lines). Positions
are CSS pixels; "screen px" are at the current zoom, "design px" are the canvas's own (README).

Stored data: none in the canvas file. View state (camera, rulers, pixel grid, sidebar widths,
export settings) is per browser or per session, as each requirement says.

**The look.** Quiet and roomy, as Figma's panels are: white sidebars with hairline dividers
between sections; each section a 40 px header row with its title (semibold, 12 px) and its
actions as 24 px icon buttons at the right (+ to add, ⋯ for more); fields 28 px tall with a light
grey fill and no border until hovered or focused, labels and units inside them; 16 px icons, 8 px
grid spacing, and hover fills rather than outlines. Tabs in a sidebar header are text, the chosen
one in a light grey pill. Nothing in the chrome explains itself in prose.

## The editor

### CANVAS-STAGE-001: Layout

Top to bottom:

- **Top bar** (48 px): logo, workbook name, save status and the search box, shared by every tab.
- **Menubar** (32 px), in the place of the tab row: at its left the menus File, Edit, View,
  Insert, Object, Text, Arrange and Help as plain text buttons (CANVAS-STAGE-002); at its right
  Present (▷, CANVAS-STAGE-030). There is no ribbon. With a menu open, moving the pointer onto
  another menu's name opens that one, as a desktop menubar does; ← and → move between open menus.
- **Body**, side by side, as columns flush with each other, each column's edge a 1 px line:
  - **The left sidebar**, 240 px wide, resizable from 200 to 400 px by its right edge: the Pages
    list (CANVAS-STAGE-026) above, then a tab list of Layers (CANVAS-STAGE-025), Assets
    (CANVAS-COMP) and Tokens (CANVAS-TOKEN). The split between them is dragged; Pages is at least
    62 px and the tabs at least 144 px; ↑ and ↓ on the focused splitter move it 10 px. The width
    and split are kept per browser. (doop: `src/lib/pagesSplit.ts`.)
  - **The stage**: the rest, at least 320 px. Its ground is the page's background
    (CANVAS-MODEL-005), else `#f5f5f5`.
  - **The toolbar** floats over the stage, centred 12 px above its foot: a white, rounded bar
    (12 px corners, a hairline edge and a soft shadow) of 32 px icon buttons. Left to right:
    Select (with Hand in its ⌄ menu), Frame, Shapes (Rectangle and Ellipse in its ⌄ menu; the
    button shows the last one chosen), Pen, Text, Comment. The chosen tool's button is filled
    with the accent and its icon is white; a ⌄ beside a button opens that group's menu, each
    item with its letter. Each button's tooltip gives its name and letter. Comment carries the
    page's count of active threads as a badge (CANVAS-COMMENT-010). Fitting and flying
    (CANVAS-STAGE-004) keep clear of it.
  - **The right sidebar**, 280 px, resizable from 240 to 400 px by its left edge, kept per
    browser. Its header holds the tabs **Design**, **Prototype** and **HTML**; below them is the
    chosen tab's pane: the Design pane (CANVAS-EDIT-011, CANVAS-STAGE-027), the Prototype pane
    (CANVAS-PROTO-020) or the HTML pane (CANVAS-EDIT-011). In Comment mode the Comments pane
    (CANVAS-COMMENT-010) takes the sidebar's place under the same header, with Comments as the
    chosen tab.
- **Status bar** (32 px): the workbook tabs at the left (DOCS-BOOK-004); at the right the zoom:
  "Zoom Out", the percentage, its ⌄ menu, "Zoom In" (CANVAS-STAGE-003), then Full Screen
  (CANVAS-STAGE-029).

The editor has four modes. **Editing** is the default. **Prototype** is chosen by the right
sidebar's Prototype tab (CANVAS-PROTO-020); Design or HTML returns to Editing. **Comment** is
chosen by the toolbar's Comment tool or C (CANVAS-COMMENT-008). **Viewing** is View › Viewing Mode.
It changes nothing: the tools are Select and Hand only, and every command that would apply a
batch is shown off; selecting, zooming, presenting, finding and exporting work. A workbook opens
in Editing.

The editor fills the window from 800 × 600. Below 1100 px wide the right sidebar closes; the
selected frame's or picked element's sidebar opens over the stage's right edge when it is chosen
and closes with Escape. The page never scrolls.

**Acceptance (Chromium, 1512 × 806):**

- A canvas tab shows File, Edit, View, Insert, Object, Text, Arrange and Help in the menubar and
  no ribbon; Select is chosen on the toolbar, filled with the accent.
- The left sidebar is 240 px wide with Pages above the Layers, Assets and Tokens tabs; dragging
  its edge to 600 stops at 400; the width is the same after a reload.
- The right sidebar shows Design chosen; choosing Prototype shows the Prototype pane, and
  choosing Design again returns to it.
- In Viewing, Delete and ⌘D do nothing, the Frame tool is off, and ⇧1 still fits the page.

### CANVAS-STAGE-002: The menus

| Menu    | Items, in sections                                                                                                                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| File    | Opens the workbook's File view, as on every tab (DOCS-BOOK-007)                                                                                                                                                                                                                |
| Edit    | Undo, Redo · Cut, Copy, Paste, Paste Over, Paste to Replace, Copy as PNG, Copy Link · Duplicate, Delete · Find, Replace · Select All, Select None, Select Inverse                                                                                                              |
| View    | Zoom In, Zoom Out, 100%, Zoom to Fit, Zoom to Selection · Rulers, Pixel Grid, Outlines, Pages and Layers, Right Sidebar · Previous Page, Next Page, Previous Frame, Next Frame · Viewing Mode · Present, Full Screen                                                           |
| Insert  | New Frame, Picture…, Video…, Import… (CANVAS-IO), Storybook… (CANVAS-IO), then what CANVAS-COMP and CANVAS-LINK add                                                                                                                                                            |
| Object  | The element commands of CANVAS-EDIT-044 and CANVAS-COMP that are not in another menu: Group, Frame Selection, Ungroup · Add Auto Layout, Remove Auto Layout · Flip Horizontal, Flip Vertical · Copy Properties, Paste Properties · Create Component and the component commands |
| Text    | Bold, Italic, Underline, Strikethrough · Bulleted List, Numbered List · Link · Align Left, Center, Right, Justify · Font Size Up, Down · Case ›                                                                                                                                |
| Arrange | Bring to Front, Bring Forward, Send Backward, Send to Back · six aligns, Distribute ›, Tidy Up, Pack › · Rotate 90° Left, Rotate 90° Right, Rotate 180° · Hide, Hide Others, Lock · Move to Page › · Round to Pixel                                                            |
| Help    | Keyboard Shortcuts · Search Commands (puts the keyboard in the top bar's search box)                                                                                                                                                                                           |

Other files add items to these menus where they say so. Each item shows its shortcut
(CANVAS-STAGE-033, CANVAS-EDIT-044) at its right; a toggle is a checked item; an item that cannot
apply to the selection is shown off. Every item is found by the search box (SHEETS-CHROME-009).
Alt (or F10) puts the keyboard on the menubar: ← and → move, ↓ or Enter opens, and the
underlined letter of a menu opens it.

**Acceptance:**

- The menus hold the items above in order, sections divided by lines.
- Searching "tidy" finds Arrange › Tidy Up and runs it on the selection.
- With one frame selected, Align Left is off; with two it is on.
- With the Edit menu open, moving the pointer onto View opens View and closes Edit.

## The camera

### CANVAS-STAGE-003: Zoom

The camera is `{ x, y, zoom }`: design point `p` is drawn at screen `stage origin + (x, y) + p ×
zoom`. Zoom is 0.08 to 16 (8% to 1,600%).

- Zoom In and Zoom Out multiply or divide by 1.25 about the stage's centre, to the limits.
- 100% sets zoom 1 about the centre.
- The status bar's percentage is a text box: typing "150", "150%" or "33.3 %" and Enter zooms
  there about the centre, within the limits; anything else puts the old value back. It shows
  whole percents. Its ⌄ menu: Zoom In, Zoom Out, Zoom to Fit, Zoom to Selection, 50%, 100%,
  200%, and Rulers (checked when shown). (doop: `src/components/ZoomControls.tsx`.)
- The camera of each page is kept for the session, for the last 64 pages shown, and is the
  page's view when it is shown again. A page shown for the first time is fitted
  (CANVAS-STAGE-004), unless an address names a frame (CANVAS-IO).
- No zoom or camera is stored in the canvas or applies a batch.

**Acceptance:**

- From 100%, Zoom In twice shows 156%; Zoom Out at 8% stays 8%.
- Typing "33.3 %" shows 33%; typing "abc" puts the old value back.
- Switching from page 1 to page 2 and back shows page 1 as it was left.

### CANVAS-STAGE-004: Fit and fly-to

Fitting fits a box into the stage area not covered by the panes, with 80 screen px on every side.
The box of a frame includes a strip 30 design px above it for its name label.

- **Zoom to Fit** (⇧1) fits the page's visible frames, at most zoom 1.25. An empty page shows the
  design origin 80 px from the stage's top-left at zoom 1.
- **Zoom to Selection** (⇧2) fits the selected frames (or picked elements, CANVAS-EDIT), at most
  zoom 16.
- **Entering a page** for the first time fits its frames at most at zoom 1. When the fitted
  height is more than twice the stage's height (a tall column of frames), it fits the frames'
  width instead and shows their top.
- **Fly-to** (stepping frames, choosing a find result, Enter on a layer row) fits the target at
  most at zoom 1, animating over 700 ms with a cubic ease in and out (none with reduced motion).

(doop: `src/lib/viewFit.ts`.)

**Acceptance:**

- Frames spanning 3,000 × 1,000 design px in a 1,000 × 1,000 stage area fit at zoom
  (1000 − 160) / 3000.
- In a 1,000 × 800 stage area, one 100 × 100 frame fits at 1.25 with Zoom to Fit, and at
  (800 − 160) / 130 with Zoom to Selection.
- A page of ten 400 × 900 frames in one column enters showing the column's top at its width.

### CANVAS-STAGE-005: Panning and zooming by hand

- **Wheel.** A plain wheel pans; Shift+wheel pans sideways; ⌘+wheel (Ctrl+wheel elsewhere) and a
  trackpad pinch zoom about the pointer by `exp(−delta × 0.01)`, each event's delta clamped to
  ±40. Events add up and apply once per animation frame. A pane or menu with its own scrolling
  scrolls instead. (doop: `src/lib/wheelScroll.ts`.)
- **Touch.** Two fingers pinch about their midpoint and pan; one finger on the ground pans.
- **Hand.** The Hand tool (H), Space held, and the middle mouse button in any tool pan by drag.
- **Zoom tool.** Holding Z: a click zooms ×2 about the point, ⌥-click ÷2; a drag of 4 screen px or
  more draws a box that is fitted exactly on release (no margin); Escape drops the box; releasing
  Z returns to the tool before. (doop: `src/lib/zoomTool.ts`.)

**Acceptance:**

- A wheel event with delta 100 under ⌘ zooms by `exp(−0.4)` about the pointer, the point under it
  staying put.
- With Space held, dragging on a frame pans and selects nothing.
- Holding Z and dragging a box fits that box; releasing Z restores the Frame tool if it was on.

## Frames on the stage

### CANVAS-STAGE-006: How frames are drawn

- Each frame is its render form (CANVAS-EL-009) in an iframe sandboxed with `allow-scripts` and
  without `allow-same-origin`, at the frame's size in design px, placed at its position, turned
  by its rotation about its centre, and stacked by CSS `z-index` in its page's order. An iframe
  stays where it is in the DOM for as long as its frame is on the shown page, so restacking or
  moving never reloads it. Its source is sent to the frame runtime (CANVAS-EDIT), which updates
  the document in place without a reload.
- Only the shown page's frames are mounted. Hidden frames are not drawn.
- A frame that is not standalone has a white backdrop; a standalone one has none and may paint
  past its box (CANVAS-EDIT).
- **Name label.** Above each non-standalone frame's top-left, its name in 12 px chrome font,
  `#616161`, `#7719aa` while selected, at a constant screen size, cut with an ellipsis at the
  frame's screen width, with a lock icon before it when locked. Pressing it selects the frame and
  starts a move; double-clicking it renames the frame in place (Enter keeps, Escape or an empty
  name keeps the old; one `updateFrame { name }` batch). No label while the frame is less than 24
  screen px wide.
- **Size badge.** Under one selected frame, or under the picked elements' box: "W × H" in whole
  design px, white 11 px text on the accent, at a constant screen size. It fades to 15% while
  its box moves with the size unchanged (a drag or a nudge, and 800 ms after) and while the
  pointer is within 16 screen px of it, so what lies under it shows.
- The world is laid out at a whole-number CSS zoom where iframes take zoom as pixel density, the
  transform carrying the rest, so text stays sharp at every zoom. (doop: `src/lib/layoutZoom.ts`.)

**Acceptance (Chromium):**

- `restackFrames` on a mounted page leaves every iframe's `contentWindow` the same object.
- A frame whose script sets `parent.document.title` fails with a security error; the app's title
  is unchanged.
- A selected 640 × 480 frame shows "640 × 480" under it; at zoom 0.02 of a 1,000 px frame (20
  screen px) it shows no label.

## Tools

### CANVAS-STAGE-007: Tools

Select (V), Hand (H), Frame (F), Rectangle (R), Ellipse (O), Pen (P) and Text (T) are on the tool
toolbar (CANVAS-STAGE-001); Zoom is Z held (CANVAS-STAGE-005); C chooses Comment mode (CANVAS-COMMENT-008). A letter
chooses its tool only with no modifier and not while typing. Escape returns to Select. After a
shape, a text or a frame is drawn, the tool returns to Select. The cursor shows the tool: an
arrow, a hand (closed while dragging), a crosshair, a pen nib, an I-beam.

What a press does, in order (doop: `src/lib/tools.ts` `resolvePointerAction`): the middle
button, Space or Hand pans; Z zooms; a drawing tool draws (CANVAS-STAGE-008, -009); with Select,
on the ground it starts a marquee (a touch pans), and on a frame it selects and starts a move
(CANVAS-STAGE-010, -013).

**Acceptance:**

- Pressing R in the stage chooses Rectangle; pressing R in the page name field types "r".
- After drawing a rectangle, Select is chosen.

### CANVAS-STAGE-008: Drawing shapes, text and frames

A drawing tool's **target** is the frontmost visible, unlocked, non-standalone frame under the
press whose `body` is not locked, else the bare page. The Frame tool always draws on the page.

- A drag draws a box from the press to the pointer; Shift makes it square (the ellipse a circle);
  dragging back from the press works. A click without a drag places the default size with its
  top-left at the press: frame 640 × 480, rectangle and ellipse 120 × 120, text 240 × 40 (in a
  frame, a clicked text has no width or height, so it hugs its text). Points
  snap to ruler guides (CANVAS-STAGE-018) unless ⌥ is held, and land on whole design px.
- **Into a frame:** one `insertElements` with the markup of CANVAS-EDIT-025, the box mapped into
  the frame's design px through its rotation. The new element is picked.
- **On the bare page:** one `addFrame` with `standalone: true`, the box as its position and size,
  named as CANVAS-EDIT-025 names the layer ("Rectangle", "Ellipse", "Text", "Vector"), in front.
  Its source is the **shell**
  `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body>…</body></html>`
  holding CANVAS-EDIT-025's element with `inset: 0` in place of `left`, `top`, `width` and
  `height`. Its ink is `#f2f2f2` on a page whose tone is dark (CANVAS-MODEL-005).
- **Text** opens text editing at once (CANVAS-EDIT-026) in a box at the place. On the bare page
  the batch is applied when editing ends with text in it, Escape included, and nothing is made
  when it ends empty; the frame's height is then the text's measured height, in whole px.
- **Frame:** one `addFrame` named "Frame N" (CANVAS-MODEL-008) whose source is
  `<!doctype html>\n<html><head></head><body style="margin: 0; background: #ffffff;"></body></html>`.
  Standalone frames wholly inside its box that are unlocked and unrotated go into it in the same
  batch: for each, an `insertElements` of its body's children wrapped in a
  `div data-uo-drawing="group"` placed absolutely at its box in the new frame, then its
  `deleteFrame`. The new frame is selected.

(doop: `src/components/CanvasDrawing.tsx`, `src/lib/drawing.ts`.)

**Acceptance:**

- Dragging a rectangle from (10, 20) to (110, 70) inside a frame at (0, 0) adds one element with
  `left: 10px; top: 20px; width: 100px; height: 50px`, in one undo step.
- The same on the bare page adds one standalone frame "Rectangle" at (10, 20), 100 × 50, whose
  element has `inset: 0`.
- Drawing on a locked frame draws on the page instead.
- A Frame drawn around two standalone rectangles holds both as groups, and one Undo brings the
  rectangles back as standalone frames.
- A text box on the bare page left empty with Escape adds nothing and no undo step.

### CANVAS-STAGE-009: The pen

With Pen, each click adds an anchor and a drag from it sets its handles (mirrored; ⌥ breaks
them). Shift keeps a segment at a multiple of 45°. Within 8 screen px, a point snaps to the path's
own anchors first, then to ruler guides. Clicking the first anchor closes the path. Enter,
double-click or "Finish Path" on the tool's hint bar ends it; Backspace removes the last anchor;
Escape drops the whole draft. A path of fewer than two anchors makes nothing.

The path becomes CANVAS-EDIT-025's Path, into a frame or on the bare page as a shape does
(CANVAS-STAGE-008): `d` in absolute `M`, `L`, `C` commands relative to its box, ending in `Z`
when closed, numbers with at most 2 decimals. One batch. (doop: `src/lib/svgPath.ts`.)

**Acceptance:**

- Three clicks and a click on the first anchor make one path whose `d` ends in `Z`, one undo
  step.
- Escape with three anchors makes nothing.

### CANVAS-STAGE-010: Selecting frames

The selection is a set of frames of the shown page, or picked elements of one frame
(CANVAS-EDIT). Selected frames have a 1 screen px accent outline (2 px while hovered).

- A press on a frame that is not selected goes into it, as Figma's top-level frames: it picks the
  element under it (CANVAS-EDIT-008) and a drag moves that element. On the frame's empty part
  (where no element is hit) a click selects the frame alone and a drag is a marquee over its
  layers (CANVAS-STAGE-011). Pressing its name label selects it and starts a move. While the
  pointer is over an element of a frame a press goes into, only that element is outlined, not the
  frame; over the frame's empty part the frame is.
- ⇧-press on a frame adds it to or takes it from the selection while no element is picked; with
  elements picked it is CANVAS-EDIT-008's ⇧+click. A press on one of several selected frames
  keeps them and starts a move. A standalone frame not selected is selected by a press, and a
  drag moves it; a second press within the double-click interval is a double-click on it
  (CANVAS-EDIT-009). What a press does inside the one selected frame is CANVAS-EDIT's.
- A locked frame is not selected by a press on the stage: the press acts as on the ground. It is
  selected from the Layers tab.
- Hidden frames cannot be selected on the stage.
- Select All (⌘A) selects the page's unlocked visible frames; Select Inverse (⇧⌘A) the unlocked
  visible frames not selected; Select None (Escape) clears. With elements picked, Select All and
  Select Inverse pick among their siblings (CANVAS-EDIT-008).
- With only frames selected, the Design pane shows their name, X, Y, W, H and rotation
  (CANVAS-EDIT); with nothing selected, the page's Background (CANVAS-STAGE-027).

**Acceptance:**

- Click A's label, ⇧-click B: both selected; ⇧-click A: B alone.
- With nothing selected, a click on a paragraph of frame A picks the paragraph; a click on A's
  empty part selects A.
- ⌘A with a locked frame on the page selects every other visible frame.
- A click on a locked frame clears the selection.

### CANVAS-STAGE-011: The marquee

A drag on the ground with Select starts a marquee once it has moved 3 screen px (|dx| + |dy|). It
selects every visible, unlocked frame whose box (the turned frame's axis-aligned box) meets the
rectangle; with ⇧ held from the press it adds them to the selection. Releasing ends it; Escape
cancels it. A click on the ground without a drag clears the selection.

A drag from a frame's empty part is a marquee inside the frame, unless the frame itself is the
selection (then the drag moves it, CANVAS-STAGE-013). It picks the frame's own layers (the
`body`'s visible, unlocked children) whose boxes meet the rectangle, as Figma picks a frame's
direct children; with ⇧ held from the press it adds them to the elements already picked in that
frame. Meeting none, nothing is selected. Escape or a lost pointer puts back what was selected
before the press.

**Acceptance:**

- A marquee touching one corner of frame A selects A.
- A marquee over a locked frame and a hidden frame selects neither.
- A drag from the empty part of frame A (not selected) across two of its layers picks both, and
  A does not move.

### CANVAS-STAGE-012: Stepping through frames

- **N** and **⇧N** select the next and previous frame in reading order (CANVAS-MODEL-021, hidden
  and standalone frames left out), round at the ends, and fly to it.
- **End** and **Home** do the same without changing zoom, centring the frame.
- **Tab** and **⇧Tab** select the next and previous frame in the Layers order (front first), round
  at the ends. **Enter** goes into the selected frame and **⇧Enter** out of a picked element
  (CANVAS-EDIT).
- **PageDown** and **PageUp** show the next and previous page, not round.

**Acceptance:**

- On a page of frames in reading order A B C with B selected, N selects C and ⇧N then selects B;
  N on C selects A.
- PageDown on the last page does nothing.

## Changing frames by hand

### CANVAS-STAGE-013: Moving

Dragging a selected frame (from its empty part, CANVAS-STAGE-011), or its label, moves every
selected unlocked frame by the dragged frame's snapped delta (CANVAS-STAGE-018), on whole design px. Releasing applies one batch: an
`updateFrame { x, y }` per moved frame. Escape, or a lost pointer, puts them back and applies
nothing. A drag shorter than 3 screen px is a click. Ctrl held during the drag (on a Mac too)
moves without snapping.

**Acceptance:**

- Dragging A and B by (13, 7) moves both, and one Undo puts both back.
- Escape mid-drag leaves both where they were and adds no undo step.

### CANVAS-STAGE-014: Nudging

With frames selected and no element picked, the arrow keys move the unlocked selected frames 1
design px, and with Shift 10. Each press applies one batch of `updateFrame { x, y }`. The editor
joins presses on the same selection with less than 1,500 ms between them into one undo step.
Picked elements are nudged as CANVAS-EDIT says. (doop does not nudge frames; this adds it.)

**Acceptance:**

- Pressing → five times quickly moves a frame 5 px; one Undo puts it back.
- Two presses 2 seconds apart are two undo steps.

### CANVAS-STAGE-015: Resizing

One selected unlocked frame has eight grips: 6 px square corners with a 14 px hit area, and
edges grabbable 8 px wide, at a constant screen size. On a frame less than 28 screen px on a
side the hit areas lie outside it (the squares still on the corners), so a press inside it moves
it. Dragging one resizes:

- The opposite edge or corner stays; Shift keeps the ratio (an edge grip then grows the other axis
  about its centre); ⌥ resizes about the centre. Sizes are whole design px, at least 1.
- The dragged edges snap (CANVAS-STAGE-018); a snap that would make the size less than 1 is not
  taken; with Shift the snapped axis leads and the other follows the ratio. Ctrl or ⌥ held drops
  snapping.
- A turned frame keeps the corner opposite the grip where it is on the page, and does not snap.
- Releasing applies one `updateFrame { x, y, width, height }`; Escape cancels. The source is not
  scaled.

(doop: `src/lib/frameResize.ts`.)

**Acceptance:**

- Dragging the left edge of a frame at x 100, width 200 to x 50 gives x 50, width 250.
- With Shift, dragging the right edge of a 200 × 100 frame to width 300 gives 300 × 150, centred
  on its old middle row.
- A frame turned 90° and resized from its bottom-right grip keeps its top-left corner on screen.

### CANVAS-STAGE-016: Rotating

Just outside each corner grip of one selected unlocked frame is a 14 screen px rotate zone that
never reaches into the frame (the cursor shows a curved arrow over it and only there). Dragging
turns the frame about its centre; Shift snaps to 15° steps. Releasing
applies one `updateFrame { rotation }`; Escape cancels.

Arrange's Rotate items turn each selected unlocked frame by −90°, 90° or 180° about its own centre, one
batch. With elements picked they run the element's Rotate items (CANVAS-EDIT-012).

**Acceptance:**

- Rotate 90° Right on a frame at 100° gives −170°; one Undo gives 100°.
- With Shift, a drag ending at 37° gives 30°.

### CANVAS-STAGE-017: Duplicating

- **Duplicate** (⌘D) applies one `duplicateFrames` of the selected frames, each copy 40 design px
  right of and below its frame, and selects the copies. ⌘D on the copies the last ⌘D made puts
  the next copies at the offset those copies now have from their frames (given positions), as
  Figma's duplicate repeats a move.
- **⌥-drag**: holding ⌥ while dragging selected frames shows a doubled cursor and leaves copies
  where the frames were; releasing with ⌥ held applies one batch: `duplicateFrames` with the copies
  at the drop (positions given) and the originals where they were. Released without ⌥, it is a
  move. The copies are selected. Locked frames are copied in place of moved. (doop:
  `src/lib/frameClipboard.ts` `duplicateFrames`.)

**Acceptance:**

- ⌘D on "Hero" at (0, 0) selects "Hero copy" at (40, 40); one Undo removes it.
- ⌘D on "Hero" at (0, 0), moving the copy to (1500, 0), then ⌘D puts the next copy at (3000, 0).
- ⌥-dragging A by (300, 0) and releasing leaves A and adds "A copy" at A's x + 300.

## Snapping, rulers, guides and measuring

### CANVAS-STAGE-018: Snapping and smart guides

While moving or resizing, the moving box snaps within 8 screen px. Its left, centre and right
lines snap to the same lines of every other visible frame of the page not being moved (locked
ones included) and to the page's vertical ruler guides while rulers show; likewise its top,
middle and bottom. On each axis the nearest snap wins. A snapped line is drawn as a 1 screen px
accent line from the moving box to the far side of the frame it snapped to, or across the moving
box for a ruler guide. Drawing tools snap points to ruler guides only. There are no equal-spacing
guides. (doop: `src/lib/snap.ts`.)

**Acceptance:**

- Dragging a frame so its left is 5 screen px from another's centre line at zoom 1 puts it on the
  line and draws one accent line.
- At zoom 2 the same 5 screen px is 2.5 design px and still snaps; 9 screen px does not.

### CANVAS-STAGE-019: Rulers

Rulers (⇧R, View) are 20 px bands along the stage's top and left, off by default and
remembered per browser. Labels are at least 56 screen px apart, at a step of 1, 2 or 5 × 10ⁿ
design px, never below 1; minor ticks divide a step in tenths (1-steps), quarters (2-steps) or
fifths (5-steps), or halves where those would crowd, and none closer than 5 screen px or 1 design
px. The origin is the selection's top-left, else the design origin. The selection's extent is
shaded on each ruler with its two edge values. Labels are whole px and never "−0". (doop:
`src/lib/rulerTicks.ts`.)

**Acceptance:**

- At zoom 1 the top ruler labels every 100 px; at zoom 0.1 every 1,000.
- With a frame at (250, 40) selected, the top ruler reads 0 at x 250.

### CANVAS-STAGE-020: Ruler guides

While rulers show, the page's ruler guides (CANVAS-MODEL-015) are drawn as 1 screen px accent
lines across the stage, and:

- dragging out of a ruler makes a guide, applied on release as one `addGuide` (a vertical guide
  from the left ruler, a horizontal one from the top);
- dragging a guide moves it, one `moveGuide` on release; dropping it on its ruler removes it, one
  `removeGuide`;
- a guide snaps to frame edges and centres while dragged unless ⌥ is held, and is on whole design
  px; a badge shows its place relative to the selection's top-left (or the origin);
- a guide is grabbed within 3 screen px, after a 3 px drag; a click selects it, and Delete or
  Backspace removes it; Escape mid-drag puts it back.

Guides are not shown, nor snapped to, while rulers are hidden. (doop: `src/lib/guides.ts`.)

**Acceptance:**

- Dragging from the top ruler to y 300 adds a horizontal guide at 300; one Undo removes it.
- Dragging that guide back onto the ruler removes it; one Undo brings it back with its id.

### CANVAS-STAGE-021: Measuring

Holding ⌥ (alone, not in a text field) with something selected shows red (`#c50f1f`) lines from
the selection's box to the frame under the pointer, each labelled with its length in design px to
at most 2 decimals. Boxes apart are measured across each gap, with a dashed extension of the
target's edge when it does not reach the line; overlapping boxes, or one inside the other, edge
to matching edge through the middle of their overlap. Lengths under 0.005 are left out. It is
redrawn once per animation frame and applies nothing. A bare Alt release does not open key tips
while measuring. (doop: `src/lib/measure.ts`.)

**Acceptance:**

- Frames at x 0–100 and 160–260, same rows: ⌥ over the second shows one line labelled 60.
- A frame inside another shows four lines, one to each edge.

## Arranging

### CANVAS-STAGE-022: Align and distribute

These act on the selected unlocked frames (locked ones are left out), by their unrotated boxes,
and apply one batch of `updateFrame { x, y }` for the frames that move, on whole px. With elements
picked they act on elements (CANVAS-EDIT).

- **Align Left, Center, Right, Top, Middle, Bottom** (2 or more frames): to the selection's
  bounds.
- **Distribute › Horizontal Spacing, Vertical Spacing** (3 or more): equal gaps, the first and
  last staying.
- **Distribute › Left Edges, Centers, Right Edges, Top Edges, Middles, Bottom Edges** (3 or more):
  those lines evenly spaced, the ends staying.

(doop: `src/lib/actions/arrange.ts`.)

**Acceptance:**

- Align Left on frames at x 10, 40 and 90 puts all at 10, one undo step.
- Distribute Horizontal Spacing on boxes 0–100, 150–200, 400–500 puts the middle one at 225–275.

### CANVAS-STAGE-023: Tidy up, pack and round

- **Tidy Up** (2 or more): rows by vertical middles; a grid with as many columns as the widest
  row, each column as wide as the widest box and each row as tall as the tallest; the gap is the
  average current gap, rounded, or 40 when the boxes overlap; from the bounds' top-left.
- **Pack › Horizontal, Vertical** (2 or more): side by side with no gap from the first, in
  order of `x` (or `y`).
- **Round to Pixel**: each selected unlocked frame's x, y, width and height rounded, sizes at
  least 1.

Each is one batch of `updateFrame`. With elements picked they act on the elements' boxes in the
frame with geometry edits (CANVAS-EDIT-021); Round to Pixel rounds an element's size only where
its own style gives it in px. (doop: `src/lib/actions/arrange.ts`.)

**Acceptance:**

- Tidy Up of four overlapping 100 × 100 frames at the same `y` gives one row with 40 px gaps.
- Tidy Up of frames in two rows of 3 and 2 gives a grid of 3 columns, the second row starting at
  the first column.
- Pack Horizontal of 0–100 and 300–350 puts the second at 100–150.
- Round to Pixel of x 10.4, width 0.6 gives x 10, width 1.

### CANVAS-STAGE-024: Order, hide, lock and pages

On the selected frames, each one batch:

- **Bring to Front, Bring Forward, Send Backward, Send to Back**: `restackFrames` `front`,
  `forward`, `backward`, `back` with the unlocked ones.
- **Hide** (⇧⌘H): when every selected frame is hidden, shows them, else hides them all:
  `updateFrame { hidden }` each. **Hide Others**: hides the page's other visible frames.
- **Lock** (⇧⌘L): when every selected frame is locked, unlocks them, else locks them all:
  `updateFrame { locked }` each. The label reads Unlock when all are locked.
- **Move to Page ›** lists the other pages; choosing one applies `moveFramesToPage` with the
  unlocked selected frames and shows that page with them selected.
- **Delete** (⌫, ⌦): `deleteFrame` for each unlocked selected frame.

Labels count several frames: "Delete 3 Frames", "Hide 2 Frames".

**Acceptance:**

- ⇧⌘H on a hidden and a shown frame hides both; again shows both.
- Delete with a locked and an unlocked frame selected deletes the unlocked one.
- Move to Page › Page 2 shows Page 2 with the frames selected in front; one Undo puts them back
  on Page 1.

## Panes

### CANVAS-STAGE-025: The Layers tab: frames

The Layers tab lists the shown page's frames front first, each a row that opens into its
elements (CANVAS-EDIT); a standalone frame is one row and does not open.

- A row: an arrow (opens and closes), the kind's icon, the name, and at its right an eye (Hide or
  Show) and a lock (Lock or Unlock), shown on hover, and always while set.
- Click selects the frame; ⌘-click (Ctrl-click) adds or removes it; ⇧-click selects the range from
  the last clicked row. Locked frames can be selected here.
- Double-click on the name renames it in place: Enter keeps, Escape or an empty name keeps the
  old; one `updateFrame { name }`. Not while locked.
- Keys in the list: ↑ ↓ move between rows; → opens and ← closes a row; Enter flies to the frame;
  ⌫ and Delete delete the selection; ⌥↑ and ⌥↓ apply `restackFrames forward` and `backward`;
  ⌥L closes every row.
- Dragging a frame row (after 4 px) between frame rows applies one `placeFrames` to put the
  selected frames there. A drop line shows the place.
- A search box at the top filters rows by name, ignoring case, keeping the frames of matching
  elements.
- A row's right-click menu is the frame's (CANVAS-STAGE-031).
- The eye and lock apply `updateFrame { hidden }` and `{ locked }`, one batch per click.

**Acceptance:**

- On a page with A behind B, the list reads B, A.
- Dragging A's row above B's applies one `placeFrames` and the stage shows A in front.
- Clicking B's lock locks it, and a press on B on the stage then selects nothing.

### CANVAS-STAGE-026: The Pages list

The Pages list shows the canvas's pages in order, the shown one highlighted, with **+** in its
heading.

- **+** applies `addPage` with the next "Page N" after the last page and shows it. Off at 100
  pages.
- Clicking a row shows its page. Double-click renames in place, up to 100 characters: Enter or
  leaving keeps, Escape or an empty or unchanged name keeps the old; a used name is refused with
  "There is already a page named X." and the field stays open.
- Dragging a row (after 4 px) moves the page: one `movePage`, the drop line above or below a row
  by its middle.
- Right-click menu: Rename; Duplicate Page (off at 100 pages): one `duplicatePage` with new ids
  for its frames and guides, showing the copy; Copy Link to Page (CANVAS-IO); Delete Page (off for
  the only page). Deleting a page with frames asks first, "Delete X and its N frames?", then
  applies one batch: a `deleteFrame` for each frame and the `deletePage`. A page with a locked
  frame says "Unlock the frames on X first." and deletes nothing.
- With the left sidebar hidden, PageUp and PageDown still change page.

**Acceptance:**

- - on a canvas with "Page 1" and "Page 3" adds "Page 2" after "Page 3" and shows it.
- Renaming a page to the name of another, in another case, shows the refusal and keeps the field
  open.
- Deleting a page with 3 frames asks, then one Undo brings back the page and its frames.

### CANVAS-STAGE-027: The page in the Design pane

With nothing selected, the Design pane shows **Page** with **Background**: the app's colour
picker (theme and standard colours, More Colors…, No Color). Choosing applies one
`setPageBackground`; No Color applies `null`. While a custom colour is being picked the stage
shows it without applying; Cancel puts it back.

**Acceptance:**

- Choosing a dark colour applies one batch, and shapes then drawn on the bare page use ink
  `#f2f2f2`.
- No Color shows the `#f5f5f5` ground.

## Find, view and present

### CANVAS-STAGE-028: Find and replace

Find (⌘F) and Replace (⌥⌘F on a Mac, Ctrl+H elsewhere) open the floating "Find and Replace"
dialog on its Find or Replace tab, over the stage without dimming it, as a sheet's
(SHEETS-FIND-001). Opened with text selected in a frame, it searches for that text.

- **Find what**, and on Replace **Replace with**; **Within**: Page (the default) or Canvas; Match
  case; Whole words only (no letter, digit or `_` just before or after).
- It searches the text nodes of visible frames, pages in order and frames in reading order, by
  `canvas.search(query, { form: 'source', in: 'text', caseSensitive, page?, maxResults: 1000 })`
  (CANVAS-AGENT-012). It keeps the results with `where: 'text'` in `body` and outside `noscript`,
  `title` and `textarea` (CANVAS-EDIT-032); the editor checks whole words. Hidden frames are left
  out.
- **Find Next** (Enter) and **Find Previous** (⇧Enter) pick the match's element and fly to it,
  showing its page, round the ends. **Find All** lists each match: page, frame, and the text 24
  characters either side. "N of M results" counts them.
- **Replace** replaces the current match and finds the next: one `setText` (CANVAS-EL-017) of its
  text node with the match replaced, one batch. **Replace All** applies one batch of `setText`
  over every frame, one per text node, and says "All done. We made N replacements."; matches in
  locked frames or elements are left and the message adds "N were in locked layers."
- Matches never span text nodes. The highlight of the current match is drawn by the frame runtime
  (CANVAS-EDIT).

(doop: `src/lib/actions/findText.ts`.)

**Acceptance:**

- "sign up" finds "Sign Up" in two frames; with Match case it finds none.
- Replace All of "Acme" with "Apex" over three frames is one undo step; one inside a locked frame
  is left and counted.
- Text inside a `<script>` is not found.

### CANVAS-STAGE-029: View options

- **Rulers** (⇧R): CANVAS-STAGE-019.
- **Pixel Grid** (⇧'): a hairline on every design px from zoom 3, fading in to full at zoom 5,
  `#000000` at 8% opacity. On by default, remembered per browser.
- **Outlines** (⌘Y, Mac only): frames drawn as 1 px outlines with their labels, and their
  elements as outlines too (the outline sheet, CANVAS-EDIT-001).
  Not remembered.
- **Pages and Layers** (⌥1) and **Right Sidebar** (⌥2): show or hide the left and right sidebars,
  remembered per browser.
- **Full Screen** (⌘. or ⌘\, Ctrl+. or Ctrl+\ elsewhere; View; the status bar's last button): the
  top bar, menubar, sidebars, toolbar and status bar are hidden and the stage fills the window, as a
  sheet's Full Screen (SHEETS-CHROME-010), sharing its workbook state. A ✕ "Exit Full Screen" at
  the top right, or Escape with nothing else to cancel, brings them back.

**Acceptance:**

- At zoom 4 the pixel grid shows at half strength; at 2 it does not show.
- Full Screen hides the menubar, sidebars and status bar; the tools' letters still work; Escape brings them
  back.

### CANVAS-STAGE-030: Present

**Present** (▷ on the menubar, View › Present, ⌥⌘↩, Ctrl+Alt+Enter elsewhere) opens the
prototype player (CANVAS-PROTO-019) full screen over the editor, on the one selected frame, else
on the page's flow start. Keys go to the player, not the editor; Escape closes it and the stage is
as it was.

**Acceptance:**

- With frame B selected, Present starts on B; Escape returns with B still selected.

## Menus, commands and undo

### CANVAS-STAGE-031: Context menus

Right-click (or the Menu key, or Shift+F10) opens, beside the pointer or the selection, the app's
menus (DOCS-MENU-002):

- **On the ground**: Paste (here), New Frame (here), Select All, Zoom to Fit.
- **On a frame** (all selected frames when it is one of them, else it alone, selected): Cut, Copy,
  Paste, Paste Over, Paste to Replace, Duplicate | Copy as PNG, Copy Link to Frame, Export… |
  Order › (four orders), Move to Page › | Rename, Hide or Show, Lock or Unlock | Version History…
  (one frame) | Delete. Labels count several frames.
- **On a page row**: CANVAS-STAGE-026.
- **On an element**: CANVAS-EDIT.

A locked frame's menu offers only Copy, Copy as PNG, Copy Link to Frame, Export…, Unlock and
Version History….

**Acceptance:**

- Right-clicking a selected frame of three reads "Delete 3 Frames".
- Paste from the ground menu puts the copied frames' top-left at the click.

### CANVAS-STAGE-032: Version History

File › Version History (one frame selected) and the frame menu's Version History… open the
"Version History" dialog for that frame:

- At the left, a list: "Current version" first, then each version (CANVAS-MODEL-019) newest first,
  with its label (when it has one), who saved it, when (today's as a time, else a date and time),
  and W × H.
- At the right, the chosen one's preview: its render form in an iframe with `sandbox=""` (no
  scripts), at its own size, scaled to fit 696 px wide. Its `asset:` references and the fonts it
  uses are given as the frame host gives them (CANVAS-MODEL), so pictures and videos show.
- **Save Version…** asks for an optional name and applies `saveVersion`. **Restore This
  Version** applies `restoreVersion`, one undo step, and closes. Not for a locked frame, or in
  Viewing.

**Acceptance:**

- After two replaces of a frame, the dialog lists the current version and two versions.
- Restore puts the chosen source back; one Undo gives the source before restoring.
- A script in a version's preview does not run.

### CANVAS-STAGE-033: Commands and shortcuts

⌘ is Ctrl and ⌥ is Alt off a Mac unless a row says. Single letters work only with the keyboard in
the stage (not in a field, a pane's list, or text editing); keys with ⌥ match by the physical key.
Every command is in the search box and the Keyboard Shortcuts dialog (DOCS-HELP-001) under the
group named here.

| Group   | Command                                                              | Keys                               |
| ------- | -------------------------------------------------------------------- | ---------------------------------- |
| Tools   | Select, Hand, Frame, Rectangle, Ellipse, Pen, Text; Comment mode     | V, H, F, R, O, P, T; C             |
| Tools   | Zoom (held); Hand (held)                                             | Z; Space                           |
| Edit    | Undo; Redo                                                           | ⌘Z; ⇧⌘Z, and Ctrl+Y off a Mac      |
| Edit    | Cut; Copy; Paste; Paste Over; Paste to Replace (CANVAS-IO)           | ⌘X; ⌘C; ⌘V; ⇧⌘V; ⇧⌘R               |
| Edit    | Duplicate; Delete                                                    | ⌘D; ⌫ or ⌦                         |
| Edit    | Copy as PNG; Copy Link (CANVAS-IO)                                   | ⇧⌘C; ⌘L                            |
| Edit    | Find; Replace                                                        | ⌘F; ⌥⌘F on a Mac, Ctrl+H elsewhere |
| Edit    | Select All; Select None; Select Inverse                              | ⌘A; Escape; ⇧⌘A                    |
| View    | Zoom In; Zoom Out; Zoom to 100%                                      | ⌘= or ⌘+; ⌘−; ⌘0                   |
| View    | Zoom to Fit; Zoom to Selection                                       | ⇧1; ⇧2                             |
| View    | Rulers; Pixel Grid; Outlines                                         | ⇧R; ⇧'; ⌘Y (Mac only)              |
| View    | Pages and Layers; Right Sidebar                                      | ⌥1; ⌥2                             |
| View    | Full Screen                                                          | ⌘. or ⌘\                           |
| View    | Previous Page; Next Page                                             | PageUp; PageDown                   |
| View    | Next Frame; Previous Frame; Next without zoom; Previous without zoom | N; ⇧N; End; Home                   |
| View    | Present                                                              | ⌥⌘↩                                |
| Arrange | Bring to Front; Bring Forward; Send Backward; Send to Back           | ] or ⌥⌘]; ⌘]; ⌘[; [ or ⌥⌘[         |
| Arrange | Align Left, Center, Right, Top, Middle, Bottom                       | ⌥A, ⌥H, ⌥D, ⌥W, ⌥V, ⌥S             |
| Arrange | Distribute Horizontal Spacing; Vertical Spacing; Tidy Up             | ⌃⌥H; ⌃⌥V; ⌃⌥T (Mac only)           |
| Arrange | Hide or Show; Lock or Unlock                                         | ⇧⌘H; ⇧⌘L                           |
| Arrange | Nudge; Nudge 10 px                                                   | arrows; ⇧ arrows                   |
| Insert  | Picture… (CANVAS-IO)                                                 | ⇧⌘K                                |
| File    | Export… (CANVAS-IO); Print                                           | ⇧⌘E; ⌘P                            |
| Layers  | Restack one step; Close all rows                                     | ⌥↑ ⌥↓; ⌥L (in the Layers list)     |
| Help    | Keyboard Shortcuts; Search                                           | ⌘/ or ⌃⇧/; ⌥Q or ⌘K                |

The shortcuts the browser would take (⌘D, ⌘L, ⌘0, ⌘=, ⌘−, ⌘[, ⌘], ⌘P) are taken from it while the
keyboard is in the editor. doop's main menu is the menubar, its command palette is the search box
(⌘K puts the keyboard in it), and its shortcuts sheet is the Keyboard Shortcuts dialog (⌃⇧/ also
opens it on a canvas). New Canvas has no shortcut (CANVAS-IO-001).

**Acceptance:**

- Each row's keys run its command with the keyboard in the stage; with the keyboard in the page
  name field, V types "v".
- The Keyboard Shortcuts dialog's search for "tidy" shows Tidy Up with ⌃⌥T on a Mac.
- ⌘D on a selected frame duplicates it and adds no browser bookmark.

### CANVAS-STAGE-034: Undo steps

Each canvas tab keeps its own undo stack of reverse batches, as CANVAS-EDIT-045 says (at most 100
steps, join keys, settling frames first). One stage action is one batch and one step:

| Action                                                               | One batch                                           |
| -------------------------------------------------------------------- | --------------------------------------------------- |
| A move, resize or rotate drag; an ⌥-drag duplicate                   | every frame it changes or adds                      |
| An arrange, order, hide, lock, rotate, round or Move to Page command | every frame it changes                              |
| Duplicate, Delete, Cut, a paste, an import                           | every frame, element and asset it adds or removes   |
| Drawing a shape, path, text or frame                                 | the new frame or element, and what a frame takes in |
| Replace; Replace All                                                 | one text node; every text node it changes           |
| Adding, moving or removing a guide; any page command                 | that guide; that page with its frames and guides    |
| Renaming; a Design pane field committed                              | that change                                         |
| Restoring a version                                                  | the restore                                         |

Frame nudges join with the key `nudge:frames:<ids>` (CANVAS-STAGE-014); CANVAS-EDIT-045 lists
every join key, and an agent's stream is one step (CANVAS-AGENT-019). A batch with an empty reverse (`saveVersion`) adds no step. A batch from an
agent or another browser tab does not join this tab's steps. Undo shows the page the step changed,
and selects the frames it changed when they are on it. The history is cleared when the canvas is
reloaded from storage (CANVAS-IO).

**Acceptance:**

- Aligning five frames, then one Undo, puts all five back.
- Nudging three times within a second, then once after two seconds, is undone in two steps.
- Undoing a move on page 2 while page 1 shows switches to page 2 with the frames selected.

### CANVAS-STAGE-035: Elements onto the bare page

- **Dragging** picked elements out of every frame onto the bare page (CANVAS-EDIT-024) applies one
  batch: an `addFrame` with `standalone: true` at the dragged elements' box (as the frame runtime
  measures it, CANVAS-AGENT-028) at the drop, its source the shell of CANVAS-STAGE-008 holding
  the elements' source form, each placed with `position: absolute` at its offset in the box, and
  their carried CSS (CANVAS-EDIT-039) as its carried CSS block (CANVAS-EL-030); then
  `removeElements` in their
  frame. One element keeps its layer name as the frame's name; several are named "Group".
- **Pasting** copied elements (CANVAS-EDIT-039) with no frame selected and no element picked
  applies one batch: an `addFrame` named "Frame N", 640 × 480, centred on the stage, with the
  Frame tool's source (CANVAS-STAGE-008), and the paste into it as CANVAS-EDIT-039 pastes into a
  frame. With exactly one frame selected, the elements go at the end of its `body`.
- **Pasting plain text** that is not HTML (CANVAS-IO-016) with nothing selected makes a
  standalone "Text" frame at the stage's centre as the Text tool does, holding the text.

**Acceptance:**

- Dragging a 200 × 80 button out of its frame to the bare page makes a 200 × 80 standalone frame
  holding it and removes it from the frame, one undo step.
- Pasting two copied paragraphs with nothing selected makes "Frame N" holding both.
