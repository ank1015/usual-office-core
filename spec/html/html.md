# HTML tabs

An HTML tab is one web page of the workbook's own: HTML with its styles and scripts, shown across
the whole tab as a browser shows it, and edited in place as a canvas frame is (decision 0036).
It is a canvas (spec/canvas) with exactly one page and one frame. Everything this file does not
change is the canvas's: element ids and operations (CANVAS-EL), editing in the frame
(CANVAS-EDIT), assets and fonts (CANVAS-MODEL-016, -017), tokens (CANVAS-TOKEN), comments
(CANVAS-COMMENT), frame versions (CANVAS-MODEL-018, -019), data links and anchors (CANVAS-LINK),
and what agents read and write (CANVAS-AGENT). Requirement IDs here start with `HTML-`.

## The page

### HTML-MODEL-001: A page canvas

`Canvas.createHtml(context)` makes a **page canvas**: one page `p1` "Page 1", and one frame
`f1` named "Page", 1280 × 800 at 0, 0, whose source is
`<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>`. `canvas.kind`
reads `'canvas'` or `'html'`.

A page canvas always has exactly that one page and that one frame. These are refused with
`invalid_value`:

- `addPage`, `deletePage`, `duplicatePage`, `addFrame`, `deleteFrame`, `duplicateFrames`, and
  `moveFrames` to another page;
- a frame change of `x`, `y`, `rotation`, `hidden` or `standalone`;
- adding a ruler guide, an interaction (CANVAS-PROTO), a component definition or a library
  publication (CANVAS-COMP-001, -028).

`width` (320 to 30,000) and `height` (200 to 100,000) can change. They are the page's **viewport
where there is no window**: in exports, thumbnails, and agents' screenshots and measures
(CANVAS-AGENT-028, -029). The editor shows the page at the window's size (HTML-VIEW-001).
Everything else that a canvas allows is allowed. `lock` on the frame locks the whole page.

**Acceptance:**

- `Canvas.createHtml(context)` then `frames()` gives one frame `f1`, 1280 × 800.
- `addFrame` on a page canvas is refused with `invalid_value`, and the canvas is unchanged.
- `updateFrame` with `width: 390` succeeds; with `x: 10` it is refused.

### HTML-MODEL-002: In the file

The native file is CANVAS-MODEL-002's with `kind: 'html'` after `version`. A canvas file without
`kind` is a canvas. `fromJson` refuses with `invalid_file` a page canvas that does not have
exactly one page and one frame at 0, 0, or that has guides, interactions, components or a
publication.

**Acceptance:**

- A page canvas round-trips through `toJson` and `fromJson` with `kind: 'html'` and an equal
  second `toJson`.
- A file with `kind: 'html'` and two frames is refused with `invalid_file`.

## In the workbook

### HTML-TAB-001: An HTML tab

- **New HTML Page** is in File › New after New Canvas, and in the tab bar's Add menu after New
  Canvas. It adds an HTML tab after the last tab, named "HTML N" with the smallest N ≥ 1 that no
  tab of the workbook has (ignoring case), and shows it in Edit mode at Desktop width.
- Its tab shows an HTML icon. Rename, Duplicate, Move Left and Right, Tab Color, Move to Group and
  Delete work as for a canvas (CANVAS-IO-001). It cannot be hidden.
- **Stored** as a canvas tab is (CANVAS-IO-001), with `kind: "html"` on the tab record and the
  page canvas's file as `content`. Its assets are `canvas-asset` records. Saving, flushing and
  other browser tabs are CANVAS-IO-001's.
- **Address**: `#/book/<workbook>/<tab>`, with `?at=<anchor>` to pick an anchored element and
  scroll it into view, and `?present` for Present (HTML-VIEW-004).

**Acceptance (Chromium):**

- File › New › New HTML Page on a workbook with "Canvas 1" adds "HTML 1" and shows an empty page.
- An HTML tab with a picture keeps it after a reload, in one `canvas-asset` record.
- Duplicating "HTML 1" gives "HTML 1 (2)" with an equal page.

### HTML-TAB-002: Open as HTML Tab

"Open as HTML Tab", in a canvas frame's right-click menu and in the Object menu with one frame
selected, makes an HTML tab from a copy of that frame. The frame stays on the canvas. The new tab
is added after the canvas's tab, is named after the frame (made unique as tab names are), and is
shown. Its page canvas holds:

- the frame's source, with component instances detached (CANVAS-COMP-022) and interactions
  removed (CANVAS-PROTO). Element ids are kept;
- the frame's `width` and `height` (brought within HTML-MODEL-001's ranges);
- every asset the copied source names, and every font face whose family the source or a token
  names, with the same ids;
- all of the canvas's tokens and themes, as they are (CANVAS-TOKEN-005), so every `var()` the
  source uses still resolves;
- every data link that the copied source names, with its reference and cached value. A link reads
  the same source in the new tab.

Comments, versions, anchors, approval and `locked` are not copied. Editing the tab afterwards
does not change the frame, and editing the frame does not change the tab. A locked frame can be
copied. A standalone frame (a lone picture or shape) cannot: the item is disabled.

**Acceptance (Chromium):**

- "Open as HTML Tab" on a frame with a picture, a canvas font, a token colour and a linked cell
  gives a tab that shows the same page. The frame is unchanged.
- Changing the heading in the new tab leaves the frame's heading as it was.
- A frame using a component instance gives a page with that instance's markup and no
  `data-uo-instance`.

## Showing and editing

### HTML-VIEW-001: Like a browser

The page fills the tab's area between the top bar and the status bar, in one iframe, sandboxed as
a canvas frame is (decision 0035). It scrolls inside itself as a browser window does: the
iframe's size is the visible area, so `100vh`, `100svh` and `100dvh` are that area's height and
`position: fixed` sticks to it. The page is never cut off at the frame's `height`.

- **Width.** Desktop (as wide as the area), Tablet (768) and Phone (390), centred on the app's
  backdrop when narrower than the area. They are at the end of the floating toolbar. The choice
  is kept for the session per tab. It is not stored, and it does not change the
  frame's `width`.
- **Zoom.** Desktop shows the page at 100%. ⌘+, ⌘− and ⌘0 zoom the page between 25% and 400%, as
  a browser does: the viewport is the area's size divided by the zoom.
- Switching tabs keeps the page running (as canvas tabs are kept, CANVAS-IO-001). An edit
  updates the page in place where CANVAS-EDIT-004 updates a frame without a reload; a changed
  script runs again in the same window.

**Acceptance (Chromium):**

- A page with a `min-height: 100svh` hero and 3,000 px below it shows the hero as tall as the
  area and scrolls to the rest.
- Phone shows a 390-px-wide page centred, and `innerWidth` in it is 390.
- A page's `setInterval` counter keeps counting across a switch to another tab and back.

### HTML-VIEW-002: Edit and Interact

The floating toolbar has two modes:

- **Edit** (V), the default. Clicks pick elements and double-clicks edit text, as in a selected
  canvas frame (CANVAS-EDIT). Picking outlines, the element overlay, drag-to-move, resize grips,
  crop and the path editor follow the page's scroll and zoom. Wheel and trackpad scroll the page.
  Scripts keep running, but they receive no pointer or keyboard events from the person.
- **Interact** (I). The page receives clicks, keys and scrolling as in a browser. Nothing is
  picked. Esc returns to Edit.

The toolbar also has Text (T) and Rectangle (R), which add an element where the person clicks,
as these tools do inside a canvas frame (CANVAS-STAGE-008), and Image, which is Insert ›
Picture…. In an HTML tab, Insert › Picture… and Video… and a pasted picture or video put it in the
page's flow, after the picked element or at the end of the body, as wide as its own size and at
most the page's width. A pasted HTML document pastes its body into the page. A drop on the page is
a drop on a frame (CANVAS-EDIT, `edit/fileDrop`).

Elements that a script made have no id. In Edit mode, clicking one picks its nearest ancestor
that has an id. These elements are changed through the code (HTML-VIEW-003) or by an agent.

**Acceptance (Chromium):**

- In Edit mode, clicking a button picks it, and its `onclick` does not run. In Interact mode it
  runs.
- Dragging a picked card's corner grip resizes it, and Undo restores its size.
- After scrolling the page 2,000 px, a picked element's outline sits on the element.

### HTML-VIEW-003: The chrome

An HTML tab uses the canvas's chrome (CANVAS-STAGE-001), less what a stage needs:

- the menubar: File, Edit, View, Insert, Text, Arrange and Help, without stage-only items
  (pages, frames, zoom to fit, prototype, components). There is no Object menu;
- no left sidebar: no Pages, Layers, Assets or Tokens, and View has no Pages and Layers item;
- at the right, Design and HTML (CANVAS-EDIT). There is no Prototype pane. With nothing picked,
  the Design pane shows the page's own fields: the frame's `width` and `height` (as "Export
  size"), its fill and its theme. The sidebar shows and hides with the Right Sidebar button
  before Present, or View › Right Sidebar (⌥2). Whether it shows is kept per browser for HTML
  tabs, apart from the canvas's;
- the floating toolbar of HTML-VIEW-002, with the width choice at its end;
- Present (the menubar's play button) and Comments, as on a canvas.

**Acceptance (Chromium):**

- An HTML tab shows no left sidebar and no Prototype tab, and View › Rulers shows the rulers.
- Hiding the right sidebar in an HTML tab widens the page at Desktop width, and a canvas tab's
  right sidebar still shows.
- Editing the body's background in the HTML pane and applying it shows the new background.

### HTML-VIEW-004: Present

Present shows the page alone over the whole browser window in Interact mode, at the chosen width,
without the app's chrome. "Exit" at the top right, or Esc, returns to the editor without
reloading the page, with the tool chosen before Present.

**Acceptance (Chromium):**

- Present, then Esc, leaves a page's script-made state as it was.

Present also starts from the end of the floating toolbar. Viewing Mode (View › Viewing Mode) is
the page in Interact mode inside the editor: clicks reach the page and nothing is picked. While
the page is in Interact mode, in Present or in Viewing, no element outline, hover outline or
size badge shows.

### HTML-VIEW-005: Full Screen

Full Screen (the status bar's button, or View › Full Screen) shows the page and the floating
toolbar alone: no menubar, sidebar, tabs, status bar or rulers. Present hides the rulers too. Editing works as ever. The ✕ at the top
right, or Esc with nothing picked, returns to the editor.

**Acceptance (Chromium):**

- In Full Screen an HTML tab shows the floating toolbar, and picking and editing a heading's text
  works.

### HTML-VIEW-006: Edits keep the page running

An edit updates the page in place (CANVAS-EDIT-004): what the page's scripts set, while it loaded
or since, stays. A class, a data attribute, a canvas's size or a picture's source that a script
set is not put back to the stored form by an edit to another element.

**Acceptance (Chromium):**

- A page whose script adds `is-ready` to an element as it loads still has it after a heading's
  text is changed.

## Data

### HTML-DATA-001: Linked elements

An element of the page shows a data link exactly as a canvas element does (CANVAS-LINK-001 to
-005), and the page can be a link's source through anchors (CANVAS-LINK-006 to -008). Live
updates follow LINK-RESOLVE-002: the links in a shown HTML tab are live.

**Acceptance (Chromium):**

- A heading linked to `Summary!B4` changes within one second when B4 changes in its sheet.

### HTML-DATA-002: Reading from scripts

The page's scripts read the workbook through `window.usual.links`, which the frame runtime defines
before the page's own scripts run. The same API is in canvas frames.

- `usual.links.get(reference)` returns a promise of the reference's current value
  (LINK-VALUE-001).
- `usual.links.watch(reference, onChange)` calls `onChange(value)` with the current value, then
  again each time the value changes (within one second, LINK-RESOLVE-002), and never twice with
  the same value. It returns a function that stops watching.
- `reference` is a link text form (LINK-REF-002): `Summary!B4:D20`, `'Cost plan'!B4`,
  `Summary#Totals`, `'Q3 report'#Revenue summary`. Its names are looked up when `get` or `watch`
  is called; a watch then follows that place as a link does (LINK-REF-003), through renames. A
  Sheet Table read by its name follows its rows.
- A failure rejects the promise, or calls `onChange(null, error)`, with
  `{ code, message }`. `code` is LINK-ERROR-001's (`missingFile` for a tab name not in the
  workbook, `missingAddress` for a place not in that tab, `cycle`), `invalid_reference` for text
  that is not a reference, `too_large` or `too_many` past the limits. The message is LINK-ERROR-002's wording.
- Read-only. There is no way for a script to change a cell, a document or the page's own stored
  source.
- Limits: a value is at most 100,000 table cells or 1 MB of text (`too_large`), at most 200
  watches per page, and at most 50 `get` calls in flight.
- In a view-only workbook, reads work. While the tab is hidden, watches pause. Showing the tab
  again delivers the values that changed meanwhile.

What a script writes into the DOM is not stored. Saving, exports and agents read the stored
source (HTML-IO-001).

**Acceptance (Chromium):**

- A script that writes `(await usual.links.get('Summary!B4')).text` into a paragraph shows
  `$1,200.00`.
- A chart drawn from `usual.links.watch('Sales!A1:C13', draw)` redraws within one second of a
  change in C5.
- `usual.links.get('Nope!A1')` rejects with `missingFile`, and `get('A1:')` with
  `invalid_reference`.
- A page watching `Sheet1!B3`, hidden while B3 changes from 7 to 42, shows 42 when shown again.

## Export

### HTML-IO-001: Exports

File › Export of an HTML tab offers:

- **HTML**: CANVAS-IO-007's file of the frame. Scripts are kept. A page whose source names
  `usual.links` gets it defined in the file, with every read failing as `unavailable`: the file
  has no workbook beside it.
- **PDF**, **Print**, **PNG**, **JPG** and **SVG**: CANVAS-IO's, of the frame at its export size
  (HTML-VIEW-003's Export size).

In a workbook file (`.uoffice`, CANVAS-IO-011) an HTML tab is written as a canvas tab is, with its
`kind`.

**Acceptance (Chromium):**

- An exported page with a picture and a script that reads `Summary!B4` opens from a `file:` URL,
  showing the picture, and the script's read rejects with `unavailable`.
