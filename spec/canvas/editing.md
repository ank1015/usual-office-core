# Canvas: editing inside a frame

How a person edits a frame's elements in the editor: the frame runtime that runs in each
frame's iframe and its protocol with the editor, hit testing and element selection, the design
panel, geometry, moving layers, text, pictures, paths, the clipboard, the element level of the
layers panel, the context menu and the shortcuts. Each gesture ends in engine operations
(CANVAS-EL), and this file says which operations, which batch, and which undo step. The stage
(camera, tools, frame selection, snapping, rulers, arrange, measuring, find) is CANVAS-STAGE's.

Positions here are design pixels relative to the frame's top-left corner, as in the README.
"Cmd" means Ctrl outside macOS, and "Option" means Alt. A **layer** is an element the layers
panel lists (CANVAS-EDIT-041). The **picked** elements are the element selection of
CANVAS-EDIT-008.

Where doop's code is worth adapting (AGPL), a note names the doop file.

### CANVAS-EDIT-001: The frame runtime

Each frame on screen is an `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) whose
`srcdoc` is the frame's render form (CANVAS-EL-009). Its runtime slot is one
`<script data-uo-runtime>` holding the **frame runtime**: one self-contained script, built
from `src/canvas/frame-runtime/` into a single function with nothing on `window`. The design's
own scripts run as they would on the web.

The runtime runs first in the head. Before the rest of the document loads it:

1. pins what it needs from built-ins (`MessagePort.prototype.postMessage`, `Reflect.apply`,
   the `Event`, `KeyboardEvent` and `MessageEvent` getters), so a design script that replaces
   them later cannot forge keys or commits;
2. when the port arrives (CANVAS-EDIT-002), sets the `data-uo-id` of each element listed in
   its `unmarked` (CANVAS-EL-009), and does the same after every `uo:render`;
3. installs its listeners in the capture phase, and adopts its own stylesheets (never in the
   DOM, so never serialized):
   - no overscroll chaining, and no scrollbars on `html` and `body`;
   - hiding for `[data-uo-rt-path-hidden]` and `[data-uo-rt-crop-hidden]`, and
     `background-image: none` for `[data-uo-rt-crop-bg-hidden]`;
   - `overflow: visible` for `svg[data-uo-drawing=path]`;
   - the **still sheet** `@layer uo-still { * { transition: none !important } }`, held while an
     edit or render is applied (a nesting count) so edits do not animate;
   - the **outline sheet** while outline view is on (CANVAS-STAGE): every `body *` gets a 1 px
     outline `rgba(1, 119, 211, .6)`, backgrounds and shadows are off, and media are at
     opacity 0.25;
   - the **cursor sheet** `* { cursor: <c> !important }` while a stage tool other than Select
     is active and no text is being edited.
4. posts `{ type: 'uo:ready' }` with its port to `parent` at once, before any design script can
   run, and starts the port once the document has parsed.

The runtime's timers all go through one module. It marks elements only with `data-uo-rt-*`
attributes, and with `contenteditable` while it edits text. It never serializes the document.

**Bleed.** For a standalone shape frame (CANVAS-MODEL-007), the iframe is enlarged on every side so
wide strokes are not cut. The bleed is half the largest stroke width, times the miter limit for
miter joins (√2 for square caps), mapped through the element's transform, rounded up to a
multiple of 16 px, and at most 1,024 px. It is recomputed on DOM mutation and resize, once per
animation frame. `body` is pinned with `position: fixed; inset: <bleed>px`, and every
coordinate in the protocol has the bleed removed.

Doop: `src/frame-runtime/main.ts`, `channel.ts`, `sheets.ts`, `bleed.ts`, `timers.ts`,
`vitePlugin.ts`.

**Acceptance:**

- A frame whose design script sets `MessagePort.prototype.postMessage = …` and posts
  `uo:commit` to `parent` changes nothing in the engine.
- With outline view on, every element of the body shows an outline, and no outline style is
  in `canvas.frameHtml(f)`.
- A standalone path with `stroke-width: 40` is drawn without clipping.

### CANVAS-EDIT-002: The trusted channel

The runtime makes a `MessageChannel` and posts `{ type: 'uo:ready' }` to `parent` with one of
its ports transferred. On `uo:ready` from a frame's iframe (checked by `event.source`), the
editor takes that port and sends `{ type: 'uo:port', unmarked, basis }` as its first message on
it. From then on, every message either way goes over that port, and nothing comes in on the
window, where a design script can listen (and `document.open()` removes every listener). A design
script has no reference to the port. It can only post to the window, and the editor listens there
for `uo:ready` alone.

The editor takes one `uo:ready` per load of an iframe: the runtime's, which comes first. A design
script can replace the document in the same window (a navigation, a reload, `document.open()`),
so a later `uo:ready` from that window is ignored. A second `load` of the iframe, or the
runtime's `uo:unload` (on `pagehide`), is such a replacement: the editor drops the connection
and loads the frame again from its render form. A design that does this more than 5 times in
10 s is left disconnected.

Requests carry a `reqId`, and replies echo it. The editor waits 2,000 ms for a reply
(15,000 ms for `uo:snapshot`). After that, the reply counts as `null`, and the gesture that
asked for it does nothing.

Doop: `src/frame-runtime/channel.ts`, `protocol.ts`, `src/lib/frameBridge.ts`.

**Acceptance:**

- A design script that calls `parent.postMessage({ type: 'uo:commit', … }, '*')` has no
  effect.
- A frame whose scripts block the main thread for 5 s: hover and click answers time out, and
  the editor stays responsive.
- A design script that stops `DOMContentLoaded` and then navigates its iframe, or replaces its
  document with `document.open()`, gets no port: its forged keys delete nothing.
- A frame that reloads is loaded again and answers requests.

### CANVAS-EDIT-003: The protocol

Messages from the editor to the runtime. Those with a reply answer with `<type>-result`:

| Message            | Fields                                                                  | Reply                                    |
| ------------------ | ----------------------------------------------------------------------- | ---------------------------------------- |
| `uo:render`        | `html` (render form), `unmarked`, `basis`                               | `{ applied }`                            |
| `uo:hit`           | `x, y, mode: 'click' \| 'context' \| 'move' \| 'hover'`, `picked: [id]` | `HitInfo \| null` (CANVAS-EDIT-006)      |
| `uo:inspect`       | `elements: [id]`                                                        | `[ElementInfo]` (CANVAS-EDIT-005)        |
| `uo:computed`      | `elements, properties: [name], fromTextRun`                             | `[{ id, values }]`                       |
| `uo:locate`        | `elements`                                                              | `[{ id, rect, box, rotation, sizable }]` |
| `uo:inspect-frame` | `elements?, selectors?`                                                 | `inspect`'s result (CANVAS-AGENT-028)    |
| `uo:style`         | `gesture, phase, targets` (CANVAS-EDIT-019)                             | `{ infos, ops? }`                        |
| `uo:geometry`      | `gesture, phase, edit, elements` (CANVAS-EDIT-021)                      | `{ ops? }`                               |
| `uo:move-target`   | `elements, x, y`                                                        | `{ free } \| { drop }` (CANVAS-EDIT-024) |
| `uo:edit`          | `x, y, element?, selectAll, text?`                                      | `{ element } \| null` (CANVAS-EDIT-026)  |
| `uo:edit-end`      | —                                                                       | `{ ops? }`                               |
| `uo:format`        | `command, elements?`                                                    | `{ ops? }` (CANVAS-EDIT-028)             |
| `uo:image`         | `element`                                                               | `ImageFill \| null` (CANVAS-EDIT-033)    |
| `uo:crop`          | `element, phase, crop?`                                                 | `{ ops? }` (CANVAS-EDIT-034)             |
| `uo:path`          | `element`                                                               | `PathInfo \| null` (CANVAS-EDIT-036)     |
| `uo:settle`        | —                                                                       | `{}` after pending commits are sent      |
| `uo:snapshot`      | `element?`                                                              | for exports (CANVAS-IO)                  |
| `uo:view`          | `outline?, cursor?`                                                     | —                                        |

Messages from the runtime to the editor (no reply):

| Message            | Fields                       | Meaning                                                                                                                                         |
| ------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `uo:commit`        | `ops, basis, join, discrete` | Operations to apply (CANVAS-EDIT-004)                                                                                                           |
| `uo:frame-updated` | —                            | A font, image or stylesheet loaded, or the document or any scroller in it scrolled or resized (at most once per animation frame): measure again |
| `uo:key`           | `key, code, modifiers`       | A key pressed in the frame (CANVAS-EDIT-007)                                                                                                    |
| `uo:wheel`         | `dx, dy, x, y, modifiers`    | A wheel the stage handles (zoom, or pan while editing text)                                                                                     |
| `uo:text-state`    | `element, commands, style`   | Toolbar and panel state while editing text                                                                                                      |
| `uo:edit-ended`    | `reason`                     | Text editing ended in the frame (click outside, Escape)                                                                                         |
| `uo:esc`           | —                            | Escape pressed with no text editing                                                                                                             |
| `uo:follow`        | `href`                       | Cmd+click on a link (CANVAS-EDIT-006)                                                                                                           |
| `uo:unload`        | —                            | The document goes, after its pending text is sent                                                                                               |

Doop: `src/frame-runtime/protocol.ts`, `commands.ts`.

**Acceptance:**

- Every request in the table gets its `-result` within 2,000 ms from an idle frame.
- A `uo:hit` on empty body returns `null`.

### CANVAS-EDIT-004: Commits and updates

The runtime never stores anything itself. When a gesture inside the frame finishes, it sends
`uo:commit` with the operations that record it. They name elements only by their
`data-uo-id`. The editor:

1. accepts only `setStyle`, `setAttribute`, `setClass`, `setText`, `replaceChildren` and
   `replaceElement` for that frame, and drops any other commit whole;
2. applies the operations as one batch, with the person as author;
3. records the undo step (CANVAS-EDIT-045);
4. posts `uo:render` with the new render form and a `basis` one higher than the commit's.

`basis` counts the runtime's own commits. The runtime ignores a `uo:render` whose `basis` is
older than its latest commit, so a slow echo never undoes newer live work. When the batch is
refused (for example the element was locked meanwhile), the editor posts the current render,
and the live DOM goes back to the stored state. The same holds for every batch made from a
runtime reply to changes it already made live (a gesture's or a style's commit, a format, a
crop, a path, a nudge, a drag): refused, the frame gets the current render again.

**Updating a running frame.** On `uo:render`, the runtime parses `html` with `DOMParser` and
morphs the live document, holding the still sheet:

- `html` and `body` attributes are synced;
- children are matched by `data-uo-id`, else by position and node type. Matched elements
  update their attributes and then their children, and unmatched nodes are inserted or removed;
- `style`, `textarea`, `iframe` and foreign-namespace subtrees are replaced whole;
- a `script` runs again only when its text or `src` changed. A fresh `script` node is made for
  it and marked `data-uo-rt-ran`;
- **script-made nodes** (nodes the runtime did not insert from a render) are kept, after the
  same rendered sibling as before;
- the element being text-edited, and its subtree, are left alone;
- when a morph throws, the runtime replaces the whole document from the render instead.

While an agent stream is open (CANVAS-AGENT-016), the editor posts at most one render every 150 ms.

Doop: `src/frame-runtime/morph.ts`.

**Acceptance:**

- Changing one word in the design panel's HTML tab updates the iframe without a reload: a
  script-made `canvas` and the scroll position survive.
- A commit refused with `locked` leaves the live DOM equal to the stored state.
- A font family the canvas refuses (a value over the length limit), chosen in the Design pane,
  is taken off the live element too.
- No `uo:commit` ever contains a whole document.

### CANVAS-EDIT-005: Inspection

`uo:inspect` returns an `ElementInfo` for each element, from the live layout:

```
{ id, tag, classes, htmlId, parent: { id, tag, display, flexDirection, writingMode },
  layoutParent, index, count, inline: { [property]: { value, important } }, hasText,
  rect, box, rotation, scaleX, scaleY, geometry: { enabled, canAlign, sizable },
  position, display, flexDirection, flexWrap, justifyContent, alignItems, writingMode,
  direction, width, height, widthValue, heightValue, flexGrow, boxSizing, boxExtras,
  aspectRatio, naturalAspectRatio, minWidth, maxWidth, minHeight, maxHeight,
  rowGap, columnGap, padding: [t, r, b, l], margin: [t, r, b, l], opacity, visibility,
  clipsContent, backgroundColor, image, borderWidths: [t, r, b, l], borderStyle,
  borderColor, radii: [tl, tr, br, bl], radiusUnits, boxShadow, filter, backdropFilter, mixBlendMode,
  vector, color, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, textAlign,
  textDecorationLine, textTransform, textMixed, fontFamilies }
```

- `layoutParent` skips `display: contents` ancestors. `index` and `count` are 1-based among
  element siblings.
- `inline` holds every inline longhand, plus the shorthands `border-radius`, `border-color`,
  `border-width`, `padding`, `margin` and `gap` when they are set inline, so `var()` survives.
- `rect` is the rendered bounding box in design pixels. `box` is the layout box before the
  element's own turn.
- `width` and `height` are pixels rounded to 2 decimals. `widthValue` and `heightValue` keep
  `%`, `auto` and the `*-content` keywords (Typed OM).
- `boxExtras` is the sum of padding and border on each axis.
- `alignItems` reads `flow-start` as `flex-start`.
- `borderStyle` and `borderColor` are the first drawn side's, in the order top, right, bottom,
  left.
- `clipsContent` is true when `overflow-x` and `overflow-y` are both `hidden` or `clip`.
- `image` is the ImageFill (CANVAS-EDIT-033).
- `vector` is true for `svg`, `g` and SVG shapes.
- The text fields are those of the selected run while text is edited, else of the first text
  run. `textMixed` flags which of them differ across runs.
- `fontFamilies` lists the families `document.fonts` holds.

**Geometry enabled** when the element is not locked, is an `HTMLElement` or an `svg`, and is
not inline. Replaced elements are the exception: `img`, `video`, `iframe`, `canvas`, `object`,
`embed` and `svg` may be inline. It must not be `display: contents` or `none`. Its transform
must be a 2D matrix, its `rotate` `none` or `Ndeg`, and its `scale` at most two values. No
ancestor may have `perspective`, a 3D transform, or a `rotate` other than `Ndeg`. `canAlign`
also needs a parent other than `body` or `html`.

**Sizable** when the box takes a width and height: not `contents` or `none`; inline only for
replaced elements and `input`, `select`, `textarea`, `button`; no ancestor with perspective, a
3D matrix, a scale of 0 or less, three scale values, unequal scales, a rotation or a skew; and
its own rotation a plain 2D turn. `rotation` is the `rotate` property plus the transform's angle
when the transform is a plain turn (scale allowed). Skew, flip and 3D give `null`.

**Frame inspection** (`uo:inspect-frame`) answers CANVAS-AGENT-028's `inspect`, with the
result shape and rules defined there, from an open frame or an off-screen iframe loaded with the
same render form.

Doop: `src/frame-runtime/inspect.ts`, `geometry.ts`, `server/screenshot.ts` (`inspectFrame`).

**Acceptance:**

- `uo:inspect` of a `div` with `style="padding: var(--p)"` returns `inline.padding.value`
  `var(--p)`.
- An element inside a `perspective` parent has `geometry.enabled: false`.
- `uo:inspect-frame` with no arguments returns at most 64 elements, each with a `data-uo-id`
  or `null`.

### CANVAS-EDIT-006: Hit testing

`uo:hit` resolves a point to an element. It uses `elementsFromPoint` and walks the list:

- Locked elements are skipped, so the click falls through to what is beneath. Reaching `body`
  or `html` means nothing was hit.
- An element without `data-uo-id` (script-made) resolves to its nearest ancestor that has one.
- A hit inside a `[data-uo-drawing]` other than a `group` resolves to that drawing. So a click
  on a shape inside an imported SVG picks the SVG.
- **Group level** (`click` and `hover`): the hit resolves to the outermost unlocked
  `[data-uo-drawing=group]` around it, unless an element inside that group is picked. Then it
  resolves at that element's level. Ordinary `div`s are not groups. Double-click enters a
  picked group one level (CANVAS-EDIT-009).
- A standalone shape frame is one target until it is entered.
- `context`: a hit on or inside a picked element returns that picked element. Otherwise the
  closest locked ancestor (so the menu can unlock it), else what `click` picks there (group
  level, as Figma's right-click), else the closest drawing, the closest `svg`, the element.
- `move`: a picked ancestor if any, else the group level. Then it climbs to the first element
  whose geometry is enabled, so inline text moves with its box and SVG children with their
  `svg`. It adds `snapRects`: the parent's rect (unless `body`) and its visible element
  siblings' rects (except `[data-uo-defs]`), at most 80.
- `hover` is throttled to one per animation frame. It also reports the `a[href]` under the
  point (`href`, `linkRect`).

`HitInfo` is `{ id, tag, text, snippet, rect, box, rotation, sizable, locked, snapRects?,
href?, linkRect? }`. `text` is at most 80 characters with whitespace collapsed. `snippet` is
the outer HTML cut to 397 characters plus `...`.

**Following links.** Cmd+click on a link sends `uo:follow`; on the stage, where clicks do not
reach the frame, Cmd+click follows the `href` a `hover` hit reports. A link to an address of this canvas
(CANVAS-IO-002) shows that page or frame. `#anchor` scrolls the frame smoothly to that anchor.
`http:`, `https:` and `mailto:` open outside the app. Any other scheme (`javascript:`,
`data:`, `blob:`, `file:`, …) is never followed.

Doop: `src/frame-runtime/hit.ts`, `src/lib/elementLink.ts`.

**Acceptance:**

- A click on a locked element over another element picks the one beneath.
- A click inside a group picks the group, and a second click after double-clicking it picks
  the child.
- Cmd+click on `<a href="javascript:alert(1)">` does nothing.

### CANVAS-EDIT-007: Keys and wheels inside a frame

Keys pressed inside a frame are relayed with `uo:key` and replayed on the stage, so canvas
shortcuts work while the frame has focus. Keys are not relayed while text is being edited,
while a form field of the design has focus, or while a prototype plays. Cmd+C, Cmd+X,
Backspace and Delete are never relayed, so the design keeps its own clipboard and fields.
The runtime calls `preventDefault` for Space (no scroll) and for every canvas Cmd chord (so
Ctrl+D, Ctrl+K, zoom and Cmd+[ do not reach the browser). Escape ends text editing
(`uo:edit-ended`), or else sends `uo:esc`. Before relaying an app chord (Cmd+1–9, Cmd+,, Cmd+N),
the runtime sends any pending commit. A key that is part of an input method's composition
(`isComposing`, or the key `Process`) belongs to the input method: nothing is relayed, and
Escape cancels the composition without ending text editing.

Wheels with Cmd or Ctrl, and every wheel while text is edited, are relayed in design pixels so
the stage zooms or pans. Shift turns a vertical wheel sideways. A wheel over a scrollable
element of the design that can still scroll that way is not relayed.

Doop: `src/frame-runtime/keyRelay.ts`, `wheelRelay.ts`.

**Acceptance:**

- With an element picked and focus in the frame, Cmd+D duplicates it.
- Inside a design's `<input>`, Backspace deletes a character and no layer.

### CANVAS-EDIT-008: Picking elements

The element selection is editor state, never stored: one frame, a list of picked element ids,
and a primary (the last picked). Picking an element deselects frames (CANVAS-STAGE).

- **Click** on a frame's content picks the hit element, whether or not the frame was selected
  (CANVAS-STAGE-010). The click waits for the double-click
  interval (500 ms), so a double-click can act instead. **Shift+click** adds or removes the hit
  element. Picks must be in one frame: Shift+click in another frame starts a new pick there.
  Presses are answered in order, each from the pick the one before left, so a quick
  Shift+click adds to the pick a click just made. A press let go before its hit is answered
  still counts: a click as a click, a drag as the whole drag.
- Keys pressed on the stage while a press is being answered wait for it, then act on the pick
  it made, in the order they were pressed. Keys relayed from a frame (CANVAS-EDIT-007) wait the
  same way.
- **Keyboard walk**, in the layers panel's order (front first, CANVAS-EDIT-041):
  - Enter goes to the first child layer, or to the frame's first layer when a frame is
    selected.
  - Shift+Enter goes to the parent layer. From a root layer it goes to the frame.
  - Tab and Shift+Tab go to the next and previous sibling layer, wrapping.
  - Cmd+A (and Edit › Select All) picks every unlocked sibling layer of the picked ones: the
    children of each picked layer's parent. The primary stays primary. With nothing picked it
    selects frames (CANVAS-STAGE).
  - Shift+Cmd+A picks the inverse: the other unlocked siblings, or none when all are picked.
  - Option+Cmd+A **selects matching**: every unlocked element of the frame with the same tag
    and the same set of classes as the primary, when there are at least 2.
  - Escape picks nothing.
- Picks of removed elements drop out after each batch. When nothing is left, the frame stays
  selected.

Doop: `src/lib/selectionKeys.ts`, `src/lib/actions/edits.ts`.

**Acceptance:**

- Pick a `li`, press Tab three times in a 3-item list: the first item is picked again.
- Option+Cmd+A on a `.card` `div` picks every `div.card` in the frame and no `div.card.wide`.

### CANVAS-EDIT-009: Double-click

Double-click on a picked element does the first that applies:

1. enter the group one level (when it is a `[data-uo-drawing=group]`);
2. open the path editor, for an editable path (CANVAS-EDIT-036);
3. open crop, for an `img` or an element whose only background image is one `url()`, when it
   holds no text (CANVAS-EDIT-034);
4. edit text, with the hit text root active and all its text selected (CANVAS-EDIT-026).

Double-click on an element not yet picked picks it and then applies the same rule. Whatever
was picked or selected before, a double-click on text edits that text: after rule 1 enters a
group, a text root under the point (CANVAS-EDIT-026) at any depth of groups is edited at once.
A double-click on a shape in nested groups enters one level each time.

**Acceptance:**

- Double-click on a paragraph starts text editing with its whole text selected.
- With nothing selected, and again with its frame selected, a double-click on a text inside two
  nested groups starts editing that text.
- Double-click on an `img` opens crop.

### CANVAS-EDIT-010: Locked and hidden layers on the stage

A locked element is not hovered, not picked on the stage, and not moved, resized or styled.
It can still be picked in the layers panel, and the context menu reaches it, so it can be
unlocked. Design panel controls are disabled for it. With a multi-element pick that is partly
locked, the panel edits the unlocked ones and reads "n of m layers editable". Locking or
hiding the element being text-edited ends text editing.

**Acceptance:**

- Arrow keys with a locked element picked in the layers panel do not move it.
- With 3 elements picked and 1 locked, changing opacity changes 2. The panel reads
  "2 of 3 layers editable".

### CANVAS-EDIT-011: The design panel

With elements picked, the design panel shows the sections below for the primary's frame. It
reads `uo:inspect` 120 ms after the pick changes, and keeps showing the previous values for up
to 400 ms while it waits. A write in that time goes to the current pick: one worked out from
each element's values reads them first, and Crop acts on the current element. Align for
several and the 90° turns, which work from the shown values, are off until the read lands.
With several elements picked, a field whose values differ reads
"Mixed". Setting it sets all of them in one batch.

Each field commits in one of these ways:

- **Typed**: Enter, Tab or leaving the field commits one batch. Escape restores the field.
  A bare number is pixels where the field takes a length. Clearing a field removes the
  declaration.
- **Scrub** (dragging a field's label or a grip): a style gesture (CANVAS-EDIT-019), which is
  one batch at release.
- **Slider or stepper**: each change commits a batch, and the editor joins them (key
  `style`, CANVAS-EDIT-045).
- **Menus and toggles**: one batch.

Every write is a `setStyle` on each picked unlocked element, with `important` from the
runtime's rescue (CANVAS-EDIT-019), unless a section says otherwise. Every length or colour
field can bind a token (CANVAS-TOKEN), which writes `var(--name)`. On a vector, a colour token
also sets `fill-opacity: 1`.

The panel is the right sidebar's Design tab; the HTML tab beside it is the HTML pane, and the
Prototype tab is CANVAS-PROTO-020's (CANVAS-STAGE-001). The sidebar remembers the last tab used.

The look is Figma UI3's grid: each row has two equal field columns and a 24 px column for the
row's icon button. Paired fields (X and Y, W and H, Gap, Padding, Margin, Opacity and Blend)
take the two columns, a field alone in a row (Rotation, Corner radius) the first. A field that
can bind a token is as wide as any other; its token button shows over its right end on hover.
Choices (Display, Blend) open the app's menus, not the system's. The radius slider is a thin
track with a small knob.

**Acceptance:**

- With two paragraphs of sizes 14 and 16 picked, Font size reads "Mixed". Typing 18 gives
  both `font-size: 18px` in one batch and one undo step.
- X, W, Gap, Padding, Margin, Opacity and Blend fields are all the same width.

### CANVAS-EDIT-012: Position

- **Align in parent:** six buttons (left, horizontal centre, right, top, vertical centre,
  bottom) send the geometry edit `align` (CANVAS-EDIT-021). They are enabled when `canAlign`.
  With several elements picked they arrange them instead (CANVAS-STAGE).
- **X and Y** (relative to the parent's box): geometry edit `position`.
- **Rotation** (degrees, -180 to 180, wrapping): geometry edit `rotate`. The menu has Rotate
  180°, Rotate 90° left and Rotate 90° right.
- **Flip horizontal and vertical:** geometry edit `flip`.
- **Position type:** `static`, `relative`, `absolute`, `fixed` or `sticky` → `position`.
- **Order:** "n of count" among element siblings, read only, counted as the layers panel lists
  them: 1 is the front.

**Acceptance:**

- Typing X = 40 on an absolutely placed `div` writes its `left` so that its box is 40 px from
  its parent's left edge.

### CANVAS-EDIT-013: Size

- **Width and height,** each with a mode. W and H read the rendered size, the border box (as
  the grips take it, CANVAS-EDIT-022): a `content-box` element's `width` plus its padding and
  border, so adding a stroke grows W with the box.
  - `fixed` writes `Npx` (≥ 0, 2 decimals), less the padding and border for a `content-box`
    element, so that the box renders N px.
  - `fill` writes `100%`, or `calc(100% - Xpx)` for a content box with padding and border
    X. On the flex main axis it writes `auto` and
    `flex-grow: 1; flex-shrink: 1; flex-basis: 0px; min-<width|height>: 0px` instead.
  - `hug` writes `fit-content`.
  - `auto` writes `auto`.

  The mode is read from `widthValue`: `auto` or empty is auto; `fit-content`, `max-content`
  and `min-content` are hug; `100%` or `calc(100% - Npx)` is fill; anything else is fixed. On
  the flex main axis, `flex-grow` above 0 is fill. Writing fixed or auto on the flex main axis
  also writes `flex-grow: 0; flex-shrink: 0; flex-basis: auto`.

- **Keep ratio** (a link toggle): turning it on writes `aspect-ratio: W / H` and `auto` on the
  axis that is not fill. Turning it off writes `aspect-ratio: auto` and fixes `auto` and hug
  axes at their current pixel size. While it is on, a typed size on one axis writes the other
  as the ratio gives (fixed) or `auto`. An `auto N / M` ratio uses the natural ratio when there
  is one.
- **Min and max:** `min-width`, `max-width`, `min-height` and `max-height` (lengths; clearing
  removes).

Doop: `src/lib/cssValues.ts` (`sizeMode`, `aspectRatio`, `lengthValue`).

**Acceptance:**

- Fill on the width of a flex row's child writes
  `width: auto; flex-grow: 1; flex-shrink: 1; flex-basis: 0px; min-width: 0px`.
- With Keep ratio on at 200 × 100, typing width 300 writes `width: 300px` and `height: auto`
  with `aspect-ratio: 200 / 100`.
- A 300 px wide `div` given a 1 px stroke reads W 302; typing 250 renders it 250 px wide.

### CANVAS-EDIT-014: Layout

- **Display:** `block`, `flex`, `grid`, `inline-block`, `inline-flex`, `inline` or `none`.
- **Gaps** (when not flex): `row-gap` and `column-gap`, at least 0 px.
- **Auto layout** (when `flex` or `inline-flex`):
  - **Direction:** row or column, keeping `-reverse`. A reverse toggle adds or drops it.
  - **Wrap:** `flex-wrap: wrap | nowrap`.
  - **Alignment:** a 3 × 3 grid writes `align-items` and `justify-content`, mapped through the
    writing mode, direction and reverse so the grid matches what is seen. `justify-content` is
    left alone while a `space-*` distribution is set.
  - **Cross-axis:** `flex-start`, `center`, `flex-end`, `stretch` or `baseline`. Other values
    show as they are.
  - **Spacing mode:** fixed (`justify-content: flex-start`), `space-between`, `space-around`
    or `space-evenly`.
  - **Gaps:** the main gap writes `column-gap` for a row or `row-gap` for a column, and the
    cross gap writes the other.
- **Add auto layout** (Shift+A), **Remove auto layout** (Option+Shift+A): CANVAS-EDIT-038.

Doop: `src/components/FlexLayoutControls.tsx`, `src/lib/flexLayout.ts` (`flexAxes`).

**Acceptance:**

- In a `flex-direction: row-reverse` box, the top-left alignment cell writes
  `justify-content: flex-end; align-items: flex-start`.

### CANVAS-EDIT-015: Spacing

- **Padding:** all sides, the vertical and horizontal pairs, or each side (`padding-top`, …),
  at least 0 px. The panel reads back the shortest form that holds the values.
- **Margin:** the same, for `margin-*`. Negative values and `auto` are allowed.

**Acceptance:**

- Typing 8 in the horizontal padding pair writes `padding-left: 8px; padding-right: 8px`.

### CANVAS-EDIT-016: Typography

Shown when the element has text.

- **Font family**, from a font picker (a search field over the list, drawing only the rows in
  view; arrows move, Enter picks) grouped as tokens (`var(--x)`), the canvas's custom fonts
  (CANVAS-MODEL; only their uploaded weights are offered), fonts the frame declares with
  `@font-face`, Google Fonts (the app's module), and device fonts (`system-ui, sans-serif`,
  `ui-monospace, monospace`). Choosing a Google font writes the family as
  `"Family", sans-serif|serif|monospace`. Nothing else is written: the render form composes
  the faces (CANVAS-MODEL-017). The frame host gives `renderFrame` the faces of the app's fonts
  that the frame names, inline as `data:` sources: a Google family once loaded (naming it asks
  for it), or a font the app bundles. Frames render again when a family's faces are ready.
- **Weight** (100–900, or a token), **size** (`Npx`, at least 1), **line height** (unitless,
  `Npx` or `N%`; a bare number takes the unit the field shows), **letter spacing** (`Npx` or
  `Nem`), and **colour** (CANVAS-EDIT-017).
- **Align:** left, center, right or justify → `text-align`.
- **Decoration:** underline and strikethrough toggles → `text-decoration-line`.
- **Case:** none, upper, lower or title → `text-transform` (none removes it).

While text is being edited with part of it selected, these fields apply to the selected run
(CANVAS-EDIT-029). Otherwise they apply to the layer with the layer-wide rule.

**Acceptance:**

- Choosing Inter writes `font-family: "Inter", sans-serif`, and the text renders in Inter once
  the font loads.
- Choosing Space Mono gives the frame's document a Space Mono face once the font loads.
- Typing "mono" in the font picker, then Down and Enter, writes the second family that matches;
  the list draws fewer than 100 rows of the more than 1,000 families.

### CANVAS-EDIT-017: Fill

- **Box fill:** `background-color`, as a hex colour, or `rgba(…)` when there is alpha. A colour
  in another space keeps it, written as `rgb(from <colour> r g b / <alpha>)`.
- **Vector fill** (an `svg`, `g` or shape): `fill` and `fill-opacity`. They are written on each
  shape (`path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`) inside the
  element, one `setStyle` per shape. `defs`, `clipPath`, `mask`, `symbol`, `pattern`, `marker`,
  gradients, `filter`, `foreignObject`, `text` and `[data-uo-defs]` are skipped. Fill and
  stroke read "Mixed" when the shapes do not share them. A `currentColor` paint reads as the
  colour drawn: the shape's computed `color`.
  Doop: `src/frame-runtime/vector.ts`.
- **Image fill:** CANVAS-EDIT-033.
- **Video:** CANVAS-EDIT-033.
- **Remove fill** (Option+/): `background-color: transparent; background-image: none`
  (vectors: `fill: none`).
- **Frame fill** (a frame selected, nothing picked): the root that paints the frame. That is
  `body`, unless `html` is painted and `body` is not, or `body` covers less than half the
  viewport. Writing it also removes a `background` shorthand that held a token, and sets
  `background-image: none` when a gradient lay over the colour.

**Acceptance:**

- Fill on an imported SVG icon gives each of its `path` elements a `fill` and leaves its
  `defs` alone.

### CANVAS-EDIT-018: Stroke, effects and appearance

- **Stroke** on a box: colour → `border-color`, width → `border-width: Npx`, style
  (`solid`, `dashed`, `dotted`) → `border-style`. A colour or a width above 0 on a box with no
  style also writes `border-style: solid`. A **sides** menu (all, top, right, bottom, left)
  writes the side longhands instead. The panel shows a hint when sides differ ("1px right").
  On a vector: `stroke` (`none` when cleared) and `stroke-width`, per shape as for fill.
- **Effects:** a list read from `box-shadow`, `filter` and `backdrop-filter`.
  - A **drop shadow** or **inner shadow** is one `box-shadow` entry
    (`[inset] x y blur spread colour`), with fields x, y, blur (≥ 0), spread and colour.
    "+" adds `0px 4px 4px 0px #00000040`. The whole `box-shadow` list is written on each
    change.
  - A **layer blur** is `blur(Npx)` in `filter`, and a **background blur** is `blur(Npx)` in
    `backdrop-filter`. Other functions in those properties are kept.
  - "−" removes an effect.
- **Corner radius:** one value → `border-radius: Npx` (slider 0–100; typed values may be
  larger), or per corner (`border-top-left-radius`, …). A corner written as a percentage reads
  with `%` (an ellipse's `50%`), and a value typed there is written as a percentage
  (ElementInfo `radiusUnits`).
- **Opacity:** 0–100 % → `opacity: 0–1`.
- **Blend:** `normal`, `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`,
  `color-burn`, `hard-light`, `soft-light`, `difference`, `exclusion`, `hue`, `saturation`,
  `color` or `luminosity` → `mix-blend-mode`. `normal` removes it.
- **Visible:** `visibility: visible | hidden`. This is not the layer eye (CANVAS-EL-027).
- **Clip content:** `overflow: hidden | visible`.

**Acceptance:**

- Adding a drop shadow and then an inner shadow writes
  `box-shadow: 0px 4px 4px 0px #00000040, inset 0px 4px 4px 0px #00000040`.
- A layer blur of 4 on `filter: saturate(2)` writes `filter: saturate(2) blur(4px)`.
- An ellipse's corner radius reads `50` `%`; typing 25 writes `border-radius: 25%`.

### CANVAS-EDIT-019: Style gestures and the `!important` rescue

A **style gesture** previews in the iframe and stores once. `uo:style` takes `targets`
(`[{ element, styles?, geometry? }]`) and `phase`:

- `read`: replies with each editable target's ElementInfo.
- `begin`: sends any pending commit, snapshots each target's `style` text, and holds the still
  sheet.
- `preview`: applies the patch to the live DOM only.
- `apply`: a one-shot preview, then commit. While another gesture runs (a scrub), `apply`
  stores on its own and that gesture goes on; its cancel keeps what `apply` stored.
- `commit`: replies with the operations, which the editor applies as one batch.
- `cancel`: restores each touched declaration with its priority, and the followers' and
  shapes' original `style`.

**Rescue.** When an author rule that matches the element marks a property `!important`, the
inline value is written with `!important` too, so the edit shows. This covers the edited
longhands, `all`, and the logical equivalents (inline and block sizes, margins, paddings,
borders and insets, logical radii). Media-gated rules and `@import`ed sheets count. The
runtime's own sheets and cross-origin sheets do not. Going back to a gesture's original value
restores its original priority, the values compared as the browser serializes them (`#fff` is
`rgb(255, 255, 255)`). Rescued properties go in the operation's `important` list.

**Followers.** In a multi-element geometry gesture, the other picked elements move by the same
design-pixel delta. These are the ones that are movable, unlocked, and not inside or around the
pressed one. A picked parent carries its picked descendants.

Doop: `src/frame-runtime/styles.ts`, `cssValues.ts`.

**Acceptance:**

- With a stylesheet rule `.x { color: red !important }`, setting the colour of `.x` to blue
  writes `color: #0000ff !important`, and the text shows blue.
- Writing `#fff` over an inline `color: #ffffff !important` leaves it as it was, `!important`.
- A colour applied during an opacity scrub is stored, the scrub's preview stays, and cancelling
  the scrub leaves the colour.
- Scrubbing opacity from 100 to 40 and pressing Escape restores the old `style` bytes, and no
  batch is applied.

### CANVAS-EDIT-020: The HTML tab and the frame code editor

- **HTML tab:** a text editor holding the primary element's outer HTML in source form. Typing
  commits 700 ms after the last key, and on leaving the tab, as `replaceElement` (identity
  keeps the element and unchanged descendants, CANVAS-EL-007). Commits join (key
  `html:<frame>:<element>`, the element it was opened on). A change from elsewhere replaces
  the text unless the field is being typed in. A commit that changes the tag gives the element
  a new id: the pick and the editor follow it, and the editor stays as it is, focus and caret
  included. Text still waiting to commit when the editor goes is committed then.
- **Frame code editor** (a frame selected, the HTML tab): the frame's whole source form,
  committed 700 ms after the last key as `setDocument` (join key `code:<frame>`). Copy HTML
  copies the source form. Export is CANVAS-IO.
- Both wrap long lines at the panel's edge; the text is not reformatted.

A refused commit leaves the text as typed, shows the refusal's message under the editor, and
tries again on the next key.

**Acceptance:**

- Changing a class in the HTML tab keeps the element's id and its comments' anchors.
- Typing a `<div>` into a `<p>` in the HTML tab shows the `invalid_structure` message, and the
  frame does not change.
- Retyping a `<p>` as an `<h2>` and going on typing keeps the field focused, and one undo
  brings the `<p>` back.

### CANVAS-EDIT-021: Geometry edits

`uo:geometry` with `edit` one of the kinds below computes values in the live layout. On
`commit` it returns `setStyle` operations. It is refused for `html`, for locked elements, and
when geometry is not enabled.

| Edit       | Fields                                     | Result                                                                                                     |
| ---------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `position` | `axis, value`                              | The box's edge at `value` from the parent box's edge                                                       |
| `move`     | `x, y`                                     | The rendered box's top-left at `x, y`                                                                      |
| `nudge`    | `dx, dy`                                   | The box moved by `dx, dy`                                                                                  |
| `align`    | `axis, edge: 'start' \| 'center' \| 'end'` | The box at `parent.start + (parent.size − box.size) × 0, .5 or 1`. A `body` child's parent is the viewport |
| `rotate`   | `value`                                    | `rotate: (current rotate + value − own rotation)deg`, so the total turn is `value`                         |
| `flip`     | `axis`                                     | `scale: (−sx) sy` or `sx (−sy)`                                                                            |
| `size`     | `width?, height?`                          | CANVAS-EDIT-022                                                                                            |

**How a move is written.**

- By default as `translate`. The runtime probes the element's local basis: it sets
  `translate` to `0`, then `100px 0`, then `0 100px` (as `!important`, with transitions off),
  measures each, solves the 2 × 2 system (|det| ≥ 1e-6), and restores the style in the same
  task. So moves are right under scaled or rotated ancestors and with percentage translates.
  A third (z) component is kept.
- An element with `position: absolute` or `fixed` (not `body`) whose `right` and `bottom` are
  `auto` is moved by rewriting `left` and `top` (px, 2 decimals) through the same probe.

Doop: `src/frame-runtime/move.ts`, `geometry.ts`.

**Acceptance:**

- Moving a child of `<div style="transform: scale(2)">` by 10 screen px at zoom 1 writes a
  `translate` that moves it 10 px on screen.
- Align left on an absolutely placed element writes `left` so its box touches its parent's
  left edge.

### CANVAS-EDIT-022: Resize and rotate grips

A sizable picked element shows 4 corner grips (6 screen px) and 4 grabbable edges (6 px), and
a 12 screen px rotate zone just outside each corner grip. A locked one (or one under a locked
parent) shows none.

- A press inside the element's outline never rotates it: the rotate zones never reach into it,
  and a press there moves the element (CANVAS-EDIT-024). On an element less than 24 screen px
  on a side, the grips' hit areas lie outside it too (the corner squares still drawn on the
  corners) and its rotate zones 10 px beyond them. The rotate cursor (a curved arrow) shows
  exactly over the zones.
- A press that travels less than 2 screen px is a click.
- The drag is turned into the element's own axes and divided by the render scale.
- Size = computed size + delta, rounded to whole pixels, at least 1. Pulling a west or north
  grip still grows the box, and flow layout keeps its left or top.
- The `size` edit carries the rendered border box. The runtime divides out the render scale,
  then takes away padding and border when `box-sizing` is `content-box`, so a padded box grows
  by the drag alone. The scale is the rendered box over the unrounded layout box (not the
  whole-pixel offset size), so a box left at a fractional width by one preview scales right in
  the next.
- Shift keeps the ratio. On a corner, the larger move leads.
- Edges snap to ruler guides and smart guides (CANVAS-STAGE). Option frees them.
- A badge shows `W × H`. Escape restores and applies nothing.
- The commit writes only the axes that moved (`width` and `height` in px). On the flex main
  axis it also writes `flex-grow: 0; flex-shrink: 0; flex-basis: auto`.
- Rotation turns about the bounds' centre. Shift snaps to 15°. The grips turn with the element.

Each grip gesture is one batch and one undo step.

Doop: `src/components/ElementResizeHandles.tsx`, `src/lib/elementResize.ts`,
`src/lib/elementRotate.ts`.

**Acceptance:**

- Dragging the east edge of a 100 px wide `img` by 50 screen px at zoom 2 writes `width: 125px`.
- Shift-dragging a corner of a 200 × 100 box keeps 2:1.
- Dragging the east edge of a `width: 100px; padding: 20px` content box by 30 px writes
  `width: 130px`; under a `scale(2)` ancestor a 40 px drag adds 20 px.

### CANVAS-EDIT-023: Nudging

Arrow keys move every picked movable element by 1 px, and Shift+arrow by 10 px. When both a
parent and its child are picked, only the parent moves. Each press is a geometry `nudge` for
all of them, committed as one batch. Presses join into one undo step (key
`nudge:<frame>:<ids>`). Presses run one after another, each after the last is stored, so quick
presses and a held key (its repeats count) lose no step.

**Acceptance:**

- Ten Right presses in 1 s give one undo step that moves the element back 10 px.

### CANVAS-EDIT-024: Moving layers by dragging

Dragging a picked element (after 3 screen px) moves it and its followers. Locked layers do not
move: pressing one starts no drag, and the locked layers of a pick stay out of the move and the
drop's `moveElements`. On each pointer move,
`uo:move-target` answers with a free move or a drop:

- **Free:** a translate or left/top move (CANVAS-EDIT-021). The pointer's travel is turned into
  the frame's own axes first, so in a turned frame the layer follows the pointer. Shift holds
  one axis, positions land on whole design pixels, and Ctrl snaps to ruler guides.
- **Drop:** a new parent and place, with a placement.
  - **Containers** are HTML elements that are unlocked, not dragged or inside a dragged one,
    and not `display: contents`. Drawings count only when they are a `group`. `ul` and `ol`
    take only `li`, and `dl` only `dt` and `dd`. Otherwise the container is one of `body`,
    `div`, `section`, `main`, `article`, `aside`, `header`, `footer`, `nav`, `form`,
    `fieldset`, `li`, `dt`, `dd`, `td`, `th`, `figure` or `figcaption`.
  - Within min(12 px, 20 % of its size) of a container's edge, along the outer container's
    axis, the drop goes beside it, in the outer container.
  - **Slot:** the axes come from `flex-direction`, `grid-auto-flow`, writing mode, direction and
    reverse. Candidates are the in-flow visible children. The score is
    |main − edge| + 4 × cross distance, and the lowest wins. A line is drawn across the full
    cross length (the item's length when wrapped or in a grid). An empty container takes the
    drop at its content start, with a line of at least 20 px. A skewed or rotated layout gives
    free moves only.
  - **Freeform containers** have no flex or grid and nothing else in flow, and are `body`, a
    canvas group, or already hold a placed layer. They take an absolute drop: after the last
    layer, at `left` and `top` rounded from the position that keeps the dragged box's centre,
    measured from the containing block's padding corner, less margins and transform shift.
  - Outside the frame, a floating element moves freely. Dropping on another frame's layer
    transfers it (below).

**Placement on commit**, as `setStyle` with the move:

- An **absolute** drop removes `inset`, `right`, `bottom`, `translate`, `order`, `flex-shrink`
  and `float`, and writes `position: absolute; left; top`.
- **From flow to flow** removes `translate` and sets or removes `order`.
- **From inline placement into flow** removes `position`, `inset`, `left`, `top`, `right`,
  `bottom`, `translate`, `float` and `z-index`. It writes `position: relative` when the element
  holds placed layers, the order, and `flex-shrink: 0` in a flex container.
- **Placed by a stylesheet** writes `position: relative; inset: auto; inset-block: auto;
inset-inline: auto; translate: none; float: none; order; grid-area: auto`, all `!important`.
- A remaining rotate or scale is kept in `transform`, as `!important` when given.

The commit is one batch: `moveElements`, the placement `setStyle`s, and `removeElements` of a
canvas group the move left empty. It is one undo step. A drop the engine refuses
(`invalid_structure`) shows no line during the drag, because the runtime checks the content
rules of CANVAS-EL-014 first.

**Option-drag duplicates:** while Option is held, the originals stay and copies move. The batch
is `duplicateElements`, then `moveElements` and placement of the copies (`{ new: n }`). Locked
elements are not copied.

**Moving to another frame:** one batch of `insertElements` in the destination (the elements'
source form, `renameIds: 'clashes'`), `setHeadBlock` with the carried CSS (CANVAS-EDIT-039),
and `removeElements` in the source. Then the destination places them as a layers-panel drop
would (`uo:placements`), a floating element at the page position it was let go at (or, for
rows, where it showed), in a second batch joined into the same undo step. The moved elements
get new ids in the destination, and comments anchored to them stay with the old ids
(CANVAS-COMMENT). Dragging out of every frame
onto the canvas makes a standalone frame (CANVAS-STAGE).

Doop: `src/frame-runtime/drop.ts`, `src/lib/layers.ts` (`placeInFlow`), `src/lib/layerEdits.ts`.

**Acceptance:**

- Dragging the first of three flex row items past the third gives one `moveElements` and an
  `order` cleanup in one batch. Undo restores both.
- Dragging a `div` over a `p` shows no drop line inside the `p`.
- Option-dragging an element leaves the original and adds a copy where it is dropped, in one
  undo step.
- Dropping a pick of a layer and a locked sibling past the last item moves the layer alone.
- Dragging an absolute box into another frame and letting go 50, 60 px from its corner gives
  `left: 50px; top: 60px` there.

### CANVAS-EDIT-025: Drawing inside a frame

The stage's drawing tools draw into the target frame CANVAS-STAGE-008 names. The new element is
appended to `body` with `insertElements`, one batch and one undo step,
and is picked. Common attributes are `data-uo-drawing="<kind>"`, `data-uo-name`, and
`style="position: absolute; left: Xpx; top: Ypx; width: Wpx; height: Hpx; margin: 0;"`, in whole
pixels from the body's placement origin. A text placed by a click, not a drag, has no `width` or `height`, so its
box hugs its text.

| Tool      | Markup                                                                                                                                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rectangle | `<div>`, name "Rectangle", plus `box-sizing: border-box; background-color: #d9d9d9` (a stroke stays inside the box)                                                                                                                       |
| Ellipse   | the same, name "Ellipse", plus `border-radius: 50%`                                                                                                                                                                                       |
| Text      | `<p>`, name "Text", plus `font: 24px/1.4 Arial, sans-serif; color: #202124; white-space: pre-wrap; overflow-wrap: anywhere`. Text editing starts in it                                                                                    |
| Path      | `<svg viewBox="0 0 W H" preserveAspectRatio="none">` holding `<path d fill="none" stroke="#202124" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`, name "Vector". The box is padded by 2 px and grown to whole pixels |

On a dark page (CANVAS-MODEL-005) the ink colour is `#f2f2f2`. A click without a drag uses
120 × 120 (text 240 × 40). Shift draws a square box.

Doop: `src/lib/drawing.ts`.

**Acceptance:**

- Drawing a rectangle from (10, 10) to (110, 60) inserts a `div` with `left: 10px; top: 10px;
width: 100px; height: 50px`.

### CANVAS-EDIT-026: Text editing

Text editing uses `contenteditable` on one element at a time (not `designMode`).

- **Text root** (the element made editable) for a point: none when locked or not marked with
  `data-uo-id`. Inside a `[data-uo-text]` or `[data-uo-drawing=text]` with no locked
  descendant, it is that element. Otherwise it is the nearest ancestor with its own
  non-whitespace text, climbing out of `display: inline` ancestors to their block. An `li`
  resolves to its whole `ul` or `ol` (unless the list holds a locked element).
- **Starting.** `uo:edit` makes the text root at `x, y` (or `element`) editable and places the
  caret there (`caretRangeFromPoint`), or selects all its text when `selectAll`. The runtime
  sets `data-uo-rt-active` on it and a `[data-uo-rt-hover] { cursor: text }` rule. Links get a
  text cursor and do not navigate. There is no focus ring.
- From the second press of a double-click until the frame's text editor has the keyboard, keys
  pressed on the stage are held: no tool or stage shortcut runs. When text editing starts, they
  are typed into it as `uo:edit`'s `text`, at the selection editing made (so they replace the
  selected text, as typing would): single printable characters, and Backspace (U+0008, deleting
  back). Chords with ⌘ or Ctrl, composition, Enter and other named keys are dropped. Keys held
  after `uo:edit` was sent follow in a second `uo:edit` naming the element, which keeps the
  selection. When text editing does not start, the held keys run as usual.
- **While editing,** hovering outlines other text roots, and clicking one moves the editing to
  it (after committing). Double-click, triple-click and drag keep the browser's selection.
  Clicks do not reach the design's buttons or links. Wheels are relayed (CANVAS-EDIT-007).
- **Ending.** A click on nothing editable, Escape, right-click (which then opens the menu),
  locking or hiding the element, or picking something else in the editor ends editing and
  commits. A drag that ends outside the element keeps the selection.
- The editor does not send `uo:render` into the edited element while editing
  (CANVAS-EDIT-004). When editing ends and every commit has come back in a render, the
  runtime morphs the element to the last render form, so runs and blocks the browser made
  while editing carry the ids the engine gave them.
- Before editing an element with `white-space: pre*`, the runtime turns its newlines into
  `<br>` in the live DOM, so the list commands see lines.

Doop: `src/frame-runtime/edit.ts`, `text.ts`.

**Acceptance:**

- Double-click on a word inside `<p>Hello <b>big</b> world</p>` makes the `p` editable with all
  its text selected.
- Clicking a `li` starts editing its whole list.

### CANVAS-EDIT-027: The text commit

A text edit is stored as `replaceChildren` of the text root, with its live inner HTML:

- elements keep their `data-uo-id`, so unchanged runs keep their ids (CANVAS-EL-007). A
  duplicated id (the browser split a run) keeps it on the first copy only;
- the runtime's marks (`data-uo-rt-*`, and the `contenteditable` it added) are left out;
- script-made nodes (CANVAS-EDIT-004) inside the root are left out: those there when editing
  starts, and those a script adds while it goes on. A `MutationObserver` watches the root for
  the whole session; the runtime's own handlers (its listeners and the editor's messages) and the
  browser's editing (taken at `input`) take their mutations when they end, so what reaches the
  observer is a script's;
- the commit also sets `data-uo-text=""` on the root the first time it is edited.

**When.** The first input marks the root as typed in. The commit is sent 400 ms after the last
input, and at once when editing ends, before a formatting command, on `uo:settle`, before an
app chord, and when the frame's document goes (`pagehide`: a page or tab switch, a hidden frame);
the editor keeps a frame's port for 1 s after its iframe goes, or until `uo:unload`, to apply it.
Paragraph normalization (CANVAS-EDIT-030) runs first.

**Undo.** While editing, Cmd+Z and Shift+Cmd+Z are the browser's own undo inside the element.
Every commit of one editing session of one element joins one undo step (key
`text:<frame>:<element>:<session>`), so after editing ends, one Cmd+Z undoes the whole session.
The editor's own Undo and Redo (menu, toolbar) end text editing first.

**Other batches.** A render of a batch not made in this editor (undo, redo, a reload, a link's
update; `uo:render` without `local`) that changes the edited element's content ends the editing
(`uo:edit-ended` with reason `changed`): that content wins, and text not yet sent is dropped.

**Acceptance:**

- Typing "abc" in 1 s gives one `replaceChildren` 400 ms after the "c".
- After editing a paragraph in two pauses and pressing Escape, one Cmd+Z restores the
  paragraph's old bytes.
- Escape during an input method composition leaves editing on; the next Escape ends it.
- A `span` that a design script inserted into the paragraph before editing is not in the
  commit.
- Text typed and followed at once by a page switch is in the engine when the page shows again.
- A link's update to the paragraph being edited ends the editing; the stored text is the
  update's, not what was typed.

### CANVAS-EDIT-028: Formatting text

- **Commands** while editing: Bold (Cmd+B), Italic (Cmd+I), Underline (Cmd+U), Strikethrough
  (Shift+Cmd+X), Numbered list (Shift+Cmd+7) and Bulleted list (Shift+Cmd+8), through
  `document.execCommand` (so the browser's undo covers them). A list made this way gets
  inline `list-style-type: disc | decimal; padding-inline-start: 1.5em; margin-block: 0`, so
  design resets do not hide its markers. Each command commits at once.
- **Toolbar:** a floating bar above the edited element, with the same six commands showing
  their pressed state from `uo:text-state`. Pressing its buttons keeps the text selection.
- **Markdown lists:** a space typed after `-`, `*` or `1.` at the start of a line (the root's
  start, after a `<br>`, or a block's start, with at most 3 characters before it) outside a
  list removes the marker and makes the list. Undo brings the marker back.
- **Paste** while editing inserts plain text only.
- **Whole layers:** with layers picked and no text being edited, the same chords apply to
  every picked **text block**: an element with its own text, or whose descendants are all
  inline, `br`, or `li` in a list. Each is made editable and fully selected, and the command
  runs once. Mixed formatting becomes uniform, and uniform formatting toggles off. The result
  is one batch of `replaceChildren` and one undo step.

Doop: `src/frame-runtime/text.ts` (`formatText`, `styleLists`, `formatLayers`),
`src/components/TextFormatToolbar.tsx`.

**Acceptance:**

- Selecting "big" and pressing Cmd+B commits `replaceChildren` with `<b>big</b>` around it.
- Bold on two picked paragraphs, one already bold, makes both bold in one undo step.

### CANVAS-EDIT-029: Run styles and layer-wide text styles

**A run.** While editing with part of the text selected, font family, size, weight and colour
from the panel apply to the selection:

1. The selection grows over inline runs it fully covers. The run tags are `span`, `b`,
   `strong`, `i`, `em`, `u`, `s`, `strike`, `del`, `ins`, `a`, `mark`, `small`, `sub`, `sup`,
   `code`, `font`, `abbr`, `q`, `cite`, `time` and `label`.
2. Each selected text node is put in its own `span` (or uses the run it fills), styled with the
   rescue. A space at a boundary is handled on its own.
3. The new runs are put in with `insertHTML` (browser undo). Copies of runs split in two drop
   `data-uo-id` on the second part. Non-breaking spaces the browser added become plain spaces
   again, after redo too.
4. The selection is put back over the new runs. Selecting all counts as the layer, not a run.

Scrubbing a run previews in place, outside the browser's undo. Commit restores the text and
applies it once by the steps above. Cancel unwraps made spans and restores runs.

**The layer.** Setting a text property on the layer also removes that property from the
inline style of every run inside it. Formatting tags it replaces become a `span` with the same
attributes: `b` and `strong` for `font-weight`, `i` and `em` for `font-style`, and `u`, `s`
and `strike` for `text-decoration-line`. This is one batch: `setStyle` on the layer and
`replaceChildren` of it (`replaceElement` when the layer is a `p` holding blocks, stored
normalized as a text commit is, CANVAS-EDIT-030).

Doop: `src/frame-runtime/text.ts` (`styleTextRange`, `restoreSpaces`, `clearTextRuns`).

**Acceptance:**

- With "big" selected, font size 32 commits `<span style="font-size: 32px;">big</span>`.
- Setting the weight of `<p>a <b>b</b></p>` to 400 gives `<p style="font-weight: 400;">a
<span>b</span></p>`, with the `span` keeping the `b`'s id.

### CANVAS-EDIT-030: Paragraph normalization

Before a commit, a `p` that now holds a `ul`, `ol`, `div` or `p` (a list command can make one)
becomes a `div`. It keeps the same attributes and id, plus inline copies of the computed
longhands a `div` would not get. Custom properties, `-webkit-` properties, sizes and origins
are skipped. This keeps the commit parse-stable (CANVAS-EL-014). The runtime changes the live
element when editing ends. When the `p` is the text root, the commit is `replaceElement` of it
with the `div`, which keeps the id because it carries the `p`'s `data-uo-id`. Otherwise the
`div` is inside the root's `replaceChildren`.

**Acceptance:**

- Making a list inside a styled `p` commits a `div` that looks the same, and the commit is not
  refused.

### CANVAS-EDIT-031: Text actions on layers

With text layers picked:

- Align left, center, right, justify (Option+Cmd+L, T, R, J) → `text-align`.
- Case upper, lower, title, none (menu) → `text-transform`. None removes it.
- Font size up and down (Shift+Cmd+. and Shift+Cmd+,) → `font-size: max(1, size ± 1)px`.

Each is one batch, applying the layer-wide rule (CANVAS-EDIT-029), and one undo step. Size
presses join (key `style`).

**Acceptance:**

- Shift+Cmd+. three times on 16 px text gives 19 px in one undo step.

### CANVAS-EDIT-032: Find and replace in frames

Find and replace (Cmd+F, Option+Cmd+F) is CANVAS-STAGE's. The matching rules and search reads
are CANVAS-AGENT's. Inside a frame, a match lies in one text node of `body`, outside
`script`, `style`, `noscript`, `template`, `title` and `textarea`. Replacing writes `setText`
on each changed text node. Matches in locked layers are counted but not replaced. A Replace all
is one batch across frames and one undo step.

**Acceptance:**

- Replace all of "Log in" with "Sign in" over two frames is one undo step and leaves a locked
  button's text alone.

### CANVAS-EDIT-033: Pictures and videos: fill and replace

`uo:image` returns the **ImageFill**:

- for an `img`: `{ kind: 'img', src: currentSrc, fit: object-fit, position: object-position,
viewBox: object-view-box }`;
- for an element whose background is one `url()`: `{ kind: 'background', src, size, position,
repeat }`. Gradients and stacked backgrounds give none.

**Replace** (the Image fill section, or dropping an image file on a picked image) asks for a
file. A drop replaces the picked image whose box holds the drop point, whatever is drawn over
it; with no picked image there, the file is dropped as CANVAS-IO-012 says. A picked inline
`svg` there is replaced too: it becomes `<img src="asset:<id>">`, the same element (its
`data-uo-id` given), keeping its `id`, `class`, `style`, `title`, `width`, `height`, `hidden` and
`data-` attributes, its `aria-label` as `alt`, and its layout fixed as an `img`'s is below at the
svg's box. A font file dropped
anywhere, on a frame or a picked image too, replaces nothing and goes into no frame: it becomes
a canvas font (CANVAS-IO-013), the drop's pictures and videos landing on the page as an import's.
The batch is the asset added (CANVAS-MODEL), then:

- for an `img`: when it is not already size-contained, its layout is fixed first with
  `aspect-ratio` (current, or the natural ratio), `contain-intrinsic-size: W H` and
  `contain: size`, all `!important`. Then `srcset` and `sizes` are removed, sibling `source`
  elements in a `picture` are removed, and `src` is set to `asset:<id>`;
- for a background: `background-image: url("asset:<id>") !important`.

A layer name (`data-uo-name`) still the one made from the old picture's file (its asset's name,
or its URL's last part, without the extension), or a default ("Image", "Pasted image", "Dropped
image"), becomes the new file's name the same way. A name the person gave is kept. A picture
frame (CANVAS-IO-013) whose name is still its file's is renamed after the new file too.

A URL (`http:` or `https:` only, loading within 10 s) may be given instead of a file. A
`data:` URL is refused (`inline_data`). Replace happens only if the element still shows the
picture it showed when the dialog opened. It is one batch and one undo step.

**Sizing menu.** For an `img`: Fill (`cover`), Fit (`contain`), Stretch (`fill`), Original
(`none`) and Scale down (`scale-down`) → `object-fit`, removing `object-position` and
`object-view-box`. A standalone image's `img` also gets `left: 0; top: 0; width: 100%;
height: 100%`. Crop opens CANVAS-EDIT-034. For a background: Fill (`cover`), Fit (`contain`),
Stretch (`100% 100%`), Original (`auto`) and Tile (`auto` with `background-repeat: repeat`) →
`background-size`, with `background-position: center`.

**Videos.** An MP4 or WebM file (CANVAS-IO-013's checks) dropped on a frame, or pasted with
a frame selected, becomes an asset and a `<video src="asset:<id>" autoplay muted loop
playsinline>` with `object-fit: cover`, placed as a dropped or pasted picture is
(CANVAS-EDIT-039) at the size its metadata gives (640 × 360 when it cannot be read) and named
after the file ("Video" for none). One video file dropped on a picked `video` whose box holds
the drop point replaces it instead. With only `video`s picked, the Video section shows:

- **Replace…** (one video picked) asks for a video file. The batch is the asset added, the
  video's `source` children removed and `src` set to `asset:<id>`, with the layer name rule
  above (the old name made from its `src`, else its first `source`'s).
- **Sizing:** Fill (`cover`), Fit (`contain`) and Crop (`none`) → `object-fit`, removing
  `object-position`.
- **Poster:** choosing a picture (as CANVAS-IO-013 checks one) adds it as an asset and sets
  `poster="asset:<id>"`; removing it removes `poster`.
- **Autoplay, Loop, Muted, Controls:** each toggles its boolean attribute. The frame's live
  video follows `muted` and `autoplay` (it is muted or unmuted, and plays or pauses).

Each is one batch and one undo step over the picked videos. A file that fails a check is
refused with a message naming it and why.

Doop: `src/frame-runtime/images.ts`, `src/components/ImageFill.tsx`.

**Acceptance:**

- Replacing a `picture`'s `img` with a file stores the asset, removes the `source` elements,
  and sets `src="asset:…"` in one undo step. The image keeps its size.
- Replacing an image layer named "poster" (from `poster.jpg`) with `hero.png` names it "hero";
  one renamed "Banner" keeps "Banner".
- Dropping `clip.mp4` on a frame adds a muted, looping, autoplaying `video` named "clip" at the
  drop point, one undo step. Dropping `intro.webm` on it, picked, makes it "intro".
- Turning Loop off removes `loop`; one Undo puts it back.

### CANVAS-EDIT-034: Cropping

Crop opens from double-click or the sizing menu. It shows the whole picture faded, with the
crop box over it. The original is hidden meanwhile (`data-uo-rt-crop-hidden`, or
`data-uo-rt-crop-bg-hidden` for a background).

- Dragging pans the picture. Its centre snaps to the box's centre within 6 px, and Option frees
  it.
- Corner and edge handles scale the picture, keeping its natural ratio and always covering the
  box. The zoom slider is logarithmic, up to 20×. The crop box is at least 16 px.
- Enter or a press outside (on the stage or the panels) applies, and Escape cancels.

**Result**, as `setStyle`, percentages rounded with an epsilon of 0.5 px:

- At cover scale: an `img` gets `object-fit: cover; object-position: X% Y%;
object-view-box: none`. A background gets `background-size: cover; background-position:
X% Y%; background-repeat: no-repeat`.
- Zoomed further: an `img` gets `object-fit: cover; object-position: <focal>%;
object-view-box: inset(t% r% b% l%)` (each 0–99). A background gets
  `background-size: W% auto` with the position.

One batch and one undo step.

Doop: `src/components/ImageCropEditor.tsx`, `src/lib/imageCrop.ts`.

**Acceptance:**

- Panning a cover image to its left edge and applying writes `object-position: 0% 50%`.
- Escape leaves the element's bytes unchanged.

### CANVAS-EDIT-035: Path grammar

The editor reads and writes SVG path data with a full `d` parser. It handles every command,
absolute and relative: M, L, H, V, C, S, Q, T, A and Z. It turns them into absolute line and
cubic subpaths. Quadratics are raised to cubics. Arcs become cubics of at most 90° each. It
follows the implicit lineto after a moveto, and compact arc flags (`a1 1 0 00 1 1`). Shapes
(`rect` with radii, `circle`, `ellipse`, `line`, `polyline`, `polygon`) convert to subpaths.
`transform` lists parse with CSS units, and lengths take `%`. Numbers are written with at most
3 decimals and no trailing zeros.

Doop: `src/lib/svgPath.ts`.

**Acceptance:**

- `M0 0 a10 10 0 00 20 0` parses as one subpath of two cubics.
- Reading then writing `M0 0L10 10` without edits gives the same geometry.

### CANVAS-EDIT-036: The path editor

An **editable path** is an `svg[data-uo-drawing=path]`, not inside another `svg` and not
locked, with exactly one `path` child (a `defs` beside it is allowed). `uo:path` returns
`{ d, screenMatrix, layoutMatrix, paint, groupBox }`, with the bleed removed. `paint.scalingStroke`
says whether the path's stroke scales with its transform (no `vector-effect: non-scaling-stroke`).

- The anchors of every subpath are shown, with cubic handles. Dragging moves anchors and
  handles. Handles mirror unless Option is held. Shift constrains to 45°.
- A click on the outline adds an anchor, splitting the segment without changing its shape.
- Backspace or Delete removes the selected anchors. A subpath keeps at least 2 anchors, or goes
  whole when other subpaths remain.
- Escape, Enter or a press on the panels leaves. The original stays laid out but hidden
  (`data-uo-rt-path-hidden`) while editing.

**Saving** is one batch and one undo step:

- `setAttribute` of `d` (in the `svg`'s coordinates after the move). The `d` already holds the
  path's own transform, so the path's `transform` attribute, and a `transform` in its `style`,
  are removed;
- `setStyle` of `stroke-width` on the path (px, 2 decimals) when the old user space scaled the
  stroke, so it keeps its drawn width (not with `vector-effect: non-scaling-stroke`);
- `setAttribute` of `viewBox` and `preserveAspectRatio="none"` on the `svg`;
- `setStyle` of `left`, `top`, `width` and `height` for the new bounds, padded for the stroke
  under rotation and scale. The affine transform is kept. A shape inside a group is placed in
  percentages of the group.

Doop: `src/components/PathEditor.tsx`, `src/lib/pathEditing.ts`.

**Acceptance:**

- Dragging an anchor outward 20 px and pressing Enter grows the `svg`'s width or height to hold
  it, and the path renders in the same place on screen.

### CANVAS-EDIT-037: Deleting, duplicating and restacking

- **Delete** (Backspace, Delete): `removeElements` of the picked elements (outermost). When
  any is locked, nothing is removed and the pick stays, so it can be unlocked. Deleting the
  only layer of a standalone frame deletes the frame (`deleteFrame`, CANVAS-MODEL-011).
- **Duplicate** (Cmd+D): `duplicateElements` with `renameIds: 'all'`, plus the copies' carried
  CSS when ids were renamed (CANVAS-EDIT-039). The copies are picked. It first waits for the
  frame's runtime (`uo:settle`), so a move or a typed X or Y sent just before is stored and the
  copies are of the elements where they are shown. The copies land in place.
- **Repeat:** Cmd+D on floating copies (absolute or fixed) that were moved since they were made
  moves the new copies by the same offset from them, as Figma's duplicate. A second batch in the
  same undo step. Moving one copy, then Cmd+D seven times, gives nine evenly spaced layers.
  Any other edit after the move (text, a style, another layer) ends the repeat: the next copies
  land in place.
  Presses run one after another: a Cmd+D pressed while the last one's copies are still being
  moved waits for them, so quick presses keep the offset.
- **Restack:** Bring forward (Cmd+]), Send backward (Cmd+[), Bring to front (] or
  Option+Cmd+]), Send to back ([ or Option+Cmd+[) → `reorderElements`. Refused under a
  locked parent.
- **Layers panel moves:** Option+Up and Option+Down move the row past the visible sibling row
  above or below it (`moveElements`): up is forward, as the rows are front first. Dragging rows
  is CANVAS-EDIT-041.

Each is one batch and one undo step.

**Acceptance:**

- Cmd+D on a `div` with `id="hero"` picks a copy with `id="hero-copy"` right after it.
- Cmd+D on an absolute text at Y 100, moving the copy to Y 140, then Cmd+D puts the next copy at
  Y 180; one Undo removes it.
- Delete with one locked element among three picked changes nothing.

### CANVAS-EDIT-038: Grouping, frames and auto layout

- **Group** (Cmd+G) and **Frame selection** (Option+Cmd+G) wrap the picked elements with
  `wrapElements`, named "Group" or "Frame" (`data-uo-name`). They must be siblings, none locked,
  and not in a `table`, `thead`, `tbody`, `tfoot`, `tr`, `select`, `optgroup`, `datalist`,
  `ul`, `ol` or `dl`. In a grid parent, grouping is refused with "Can't group inside a grid".
  The wrapper's style:
  - **All picked are absolute:** the wrapper is a canvas group (`data-uo-drawing="group"`)
    with `position: absolute; left; top` at their bounds: the union of their border boxes,
    each placed with its margin and `translate`. Group makes it pinned (`width` and `height`
    in px, children's `left` and `top` re-based). Add auto layout makes it flex:
    `display: flex; flex-direction; align-items; gap; width: max-content`. The direction is
    the row or column the boxes run in without overlapping (the wider spread when both or
    neither fit), the gap is the rounded mean space between neighbours, `align-items` is the
    start, centre or end they share most closely, and the children are put in the flow's
    order. The children shed `position`, `left`, `top`, `right`, `bottom` and `translate`, and
    get `flex-shrink: 0`. When a stylesheet placed them, `position: relative` and `auto`
    offsets are written `!important` instead.
  - **Otherwise:** in a flex parent, the wrapper copies its `display`, `flex-direction`,
    `flex-wrap`, `align-items`, `justify-content` and `gap`. Elsewhere it gets no style.
- **Ungroup** (Shift+Cmd+G, Cmd+Backspace): `unwrapElements` of each picked box. It must have
  element children, no text of its own, not be an image or a non-group drawing, not be locked,
  and not have a table or list parent. Children freed from an absolute group get
  `position: absolute; left; top` from where their border boxes are measured in the group, so
  they stay where they are seen. Children of a flex group also lose `flex-shrink`, and one
  whose own `width` is not in px gets its used width in px, so it keeps its size. An absolute
  group that is turned or scaled cannot be ungrouped.
- **Add auto layout** (Shift+A):
  - One picked box with children and not already flex or grid gets
    `display: flex; flex-direction; gap`. The direction and gap come from its first two
    children: side by side means row, and the gap is the rounded space, at least 0. The
    children's margins along the flow become 0.
  - Otherwise the picked layers are wrapped in a "Frame" flex box, its direction and gap from
    the first two as above. Their outer margins move to it: the first layer's at the flow's
    start, the last's at its end, and the largest across the flow on each side. The layers'
    margins become 0.
  - Absolute layers become a flex canvas group, as above.
- **Remove auto layout** (Option+Shift+A): `display: block` (`inline-block` for
  `inline-flex`), removing `flex-direction` and `gap`.

Each is one batch (`wrapElements` or `unwrapElements` with the `setStyle`s and any
`moveElements`, using `{ new: n }`) and one undo step. The new wrapper is picked. A command
that cannot run changes nothing and says why in a toast when there is a reason to give.

Doop: `src/lib/groupLayout.ts`, `src/lib/layers.ts`.

**Acceptance:**

- Cmd+G on two absolute rectangles makes an absolute canvas group at their bounds, and they do
  not move on screen.
- Cmd+G on two `li` is refused, and nothing changes.
- Shift+A on a box whose two children sit side by side 16 px apart writes
  `display: flex; flex-direction: row; gap: 16px`.
- Shift+A on two absolute boxes side by side makes one flex canvas group, they do not move on
  screen, and one undo takes it away. Ungrouping it leaves each where it is seen.
- Shift+A on two picked `p` in a grid changes nothing.

### CANVAS-EDIT-039: The clipboard

**Copy** (Cmd+C) and **Cut** (Cmd+X, which copies and then removes the elements in one batch)
take the outermost picked elements in tree order. Each gets its source form's outer HTML.
Each root is marked `data-uo-carried-scope="<scope>"`, a fresh 8-character id. The **carried
CSS** goes with them, collected from the frame's `style` elements (not external sheets):

- the rules whose selector matches an element in the copied subtrees. States such as `:hover`
  are kept;
- selectors cut to the subtree. The longest suffix that matches, in a detached copy of the
  subtree, the same elements the whole selector matched in the frame is kept, and the weight of
  the compounds cut off is kept with steps that match everything (`:not(.\0)`). A suffix
  that would reach more elements pins each matched one by its place under the root
  (`:where([data-uo-carried-scope="s"] > :nth-child(n))`). A rule that rests on a state of a
  cut ancestor (`.wrap:hover .card`) is left behind. The root's positional pseudo-classes are
  resolved as they stood in the frame (a `:first-child` it passed goes, its weight kept);
- the `@keyframes`, `@font-face` and custom properties those rules read;
- each rule wrapped as `:is([data-uo-carried-scope="s"], [data-uo-carried-scope="s"] *):is(<selector>)`,
  inside the same group rules (`@media`, `@supports`, `@layer`).

The system clipboard gets `text/html` (a `<meta name="uo-clipboard" content="elements">`, the
carried `style`, then the elements) and `text/plain` (the elements' HTML), and the same HTML as
`web application/x-uo-canvas` where the browser has custom formats: Chromium drops the marker
from `text/html` read through the async clipboard. Read HTML without the marker whose
`text/plain` equals this tab's last copy is taken as that copy. A paste waits for a copy still being
written, so Copy then Paste at once pastes the copy.

**Paste** (Cmd+V) into a frame:

- Our elements go after the primary pick (or at the end of `body`) with
  `insertElements` (`renameIds: 'clashes'`, fresh scopes). The carried CSS (the `style` that
  leads the copy; a copied element's own `style` children stay in it) merges into the frame's
  `data-uo-carried` block with `setHeadBlock`. Rules are de-duplicated, clashing `@keyframes`
  and font names are renamed, and `#id` and `url(#id)` follow the id renames.
- The assets the copied elements name go with the copy: stored in local storage under a token
  in the marker (`content="elements <token>"`), as copied frames' are (CANVAS-IO-017). Pasted
  into a canvas that lacks one, it is added in the same batch; one whose id holds other bytes
  there gets a new id.
- Other HTML is pasted the same way, without carried CSS. Its `data:` pictures become assets
  named "Image" in the same batch, so the paste is not refused for inline data.
- An image file becomes an asset and an `img` (CANVAS-EDIT-033), named from the file name
  without its extension ("Image" for none, or for the `image.png` the browser gives a copied
  picture). It is absolute, at the picture's size fitted into the frame, centred on the
  context menu's point or the stage's centre and kept inside the frame; more than one step
  20 px down and right. An SVG file is a vector instead, its cleaned `svg` placed the same way;
  its size is its root's `width` and `height`, else its `viewBox`'s (CANVAS-IO-014), not the
  300 px wide default the browser gives one as a picture.
- A video file (where the browser gives one, which ⌘V's clipboard read does not) is placed the
  same way as a `video` (CANVAS-EDIT-033).
- SVG text is cleaned as CANVAS-IO's SVG import says.
- Plain text becomes a text drawing (CANVAS-EDIT-025).

The pasted elements are picked. Pasted floating (absolute or fixed) elements are then placed
together, in a second batch joined into the paste's undo step:

- A paste of the last copy goes back to the spot in the frame it was copied from when that spot
  is in view. Paste over always does.
- Otherwise elements whose bounds are in view stay. Others have their bounds centred in the part
  of the frame the stage shows, or in the whole frame when none of it shows. Paste to replace
  uses the whole frame.
- A flowing element pasted into a parent that lays nothing out (not flex or grid) becomes
  floating where it showed, and is placed the same way.

With no frame picked, paste is CANVAS-STAGE's.

- **Paste over** (Shift+Cmd+V) pastes at the same place in the frame as the copy came from.
- **Paste to replace** (Shift+Cmd+R) inserts the copies where the first picked element is and
  removes the picked elements.

Each paste is one batch and one undo step. A paste the engine refuses shows the refusal's
message.

Doop: `src/lib/elementClipboard.ts`, `src/lib/styleCarry.ts`, `src/lib/canvasClipboard.ts`.

**Acceptance:**

- Copying a button styled by `.btn:hover` and pasting it into another frame keeps its look and
  hover style. The other frame's own `.btn` elements do not change.
- Copying `.card` styled by `.wrap .card` and pasting it into another frame keeps its look.
- Cut and then paste in the same frame gives the element back with a fresh id, in two undo
  steps.
- A copied 40 × 30 picture pasted with the keyboard is an `img` named "Image", 40 × 30 px,
  centred on the stage.
- A 60 × 40 box at `left: 400px; top: 300px` pasted into a 240 × 200 frame lands at
  `left: 90px; top: 80px`, and one undo removes it.

### CANVAS-EDIT-040: Copying properties and picking colours

- **Copy properties** (Option+Cmd+C) keeps, in the browser's local storage (so a reload and
  other tabs keep it), the computed values of the primary
  element's `background-color`, `background-image`, `background-size`,
  `background-position`, `background-repeat`, the four borders' width, style and colour, the
  four radii, `box-shadow`, `opacity`, `filter`, `backdrop-filter` and `mix-blend-mode`. For a
  text layer it also keeps `color`, `font-family`, `font-size`, `font-weight`, `font-style`,
  `line-height`, `letter-spacing`, `text-transform`, `text-decoration-line` and `text-align`,
  from its first run.
- **Paste properties** (Option+Cmd+V) writes the visual ones on every picked element, and the
  text ones only on those with text (layer-wide rule). One batch and one undo step.
- **Pick colour** (Ctrl+C on macOS; menu elsewhere) uses the EyeDropper API. The colour goes
  to the clipboard, and the picked elements get it as `color` (text layers) or
  `background-color`.

**Acceptance:**

- Copy properties from a card and paste onto a plain `div` gives it the card's background,
  border, radius and shadow in one undo step.

### CANVAS-EDIT-041: The layers panel, element level

Below each frame's row (CANVAS-STAGE), the layers panel lists the frame's layers from the engine
read `canvas.layers(frame)`. It returns the tree of `body`'s element descendants as
`{ id, tag, label, detail, kind, hidden, hiddenByAncestor, locked, ownLock, named,
component?, children }`:

- **Not layers:** `script`, `style`, `link`, `meta`, `title`, `noscript`, `template`, `br`,
  `wbr` and `[data-uo-defs]`.
- **Label:** `data-uo-name`. Otherwise, for an element without element children and with
  text, its text (at most 60 characters, cut to 57 plus "…"). Otherwise the tag.
- **Detail:** the first class as `.x`, else the `#id`.
- **Kind:** `svg` (in the SVG namespace; its children are not listed), `image` (`img`,
  `picture`, `video`, `canvas`), `text` (has its own text), else from the element: `autoLayout`
  or `autoLayoutColumn` (an inline `display: flex` or `inline-flex`, by its `flex-direction`),
  `ellipse` (`data-uo-drawing="ellipse"`), `group` (`data-uo-drawing="group"`, or the name
  "Group" Cmd+G gives), `frame` (the name "Frame" Option+Cmd+G gives) or `box`. Each has its
  icon (14 px): a line T, a picture, a curve, a circle, a dashed square, a `#`, two bars along
  the axis, a square.
- A main component's row shows its component's name. Mains and instances are drawn in purple.
- `component` fields: CANVAS-COMP.

**Rows** are front first, as Figma lists them: at each level the last child, painted on top, is
the first row. They indent 16 px per level. Rows of hidden ancestors are faded. The eye and lock show on
hover, and stay shown while on. A row's hover outlines the element on the stage. The selection
syncs both ways and scrolls the picked row into view. Double-click renames (`setAttribute` of
`data-uo-name`; an empty name removes it). Component rows rename the component (CANVAS-COMP).

**Keys:**

- Up and Down move between rows. Left goes to the parent or collapses, and Right expands.
- Option+Up and Option+Down move the layer.
- Backspace deletes. Option+L collapses all.
- Click picks. Cmd+click adds or removes a row. Shift+click picks the range from the last
  clicked row.

**Filter:** the panel's search field keeps the rows whose label or detail match, with their
ancestors.

**Dragging rows** (after 4 px): in the top or bottom 30 % of a row, the drop goes beside it:
above a row is after its element in the tree, below is before. Otherwise it goes into it, for
containers only (CANVAS-EDIT-024), as its last child (the top row). Several picked rows move as
one run. The placement comes from the frame's layout: in flex or grid, a floating source
becomes an `order: 0` flex item; in a freeform parent, it goes absolute where it shows;
otherwise its style is unchanged. Dropping at the root makes a standalone frame
(CANVAS-STAGE). Dropping into another frame moves it there (CANVAS-EDIT-024).

**Eye** (Shift+Cmd+H): `setHidden`. On a pick, when all are hidden it shows all, else it hides
all. **Hide others** hides the picked layers' visible siblings. **Lock** (Shift+Cmd+L):
`setLocked`. It unlocks only when every picked layer is locked. Each is one batch and one undo
step.

Doop: `src/components/LayersPanel.tsx`, `LayerKindIcon.tsx`, `src/lib/layers.ts`
(`buildLayerTree`, `filterLayers`).

**Acceptance:**

- `canvas.layers(f)` for `<body><h1>Hi</h1><script>…</script></body>` returns one layer, label
  "Hi", kind `text`.
- A drawn ellipse, a Cmd+G group and a Shift+A auto layout frame each show their own icon, and
  the main made from `.price-card` shows "Price Card".
- Dragging a row into a `p` shows no drop, and dragging it into a `div` moves it there.
- Shift+Cmd+H on two layers, one hidden, hides both.

### CANVAS-EDIT-042: Hyperlinks on elements

**Link** (Shift+Cmd+U) opens a dialog with the current hyperlink of the primary
(`canvas.hyperlink`, CANVAS-EL-028). A bare host gets `https://` added. Going to another frame
when clicked is an interaction (CANVAS-PROTO-008), not an `href`. Save applies `setHyperlink` to
the picked elements, and Remove (shown when linked) applies `setHyperlink` with `null`. One batch
and one undo step. Data links are CANVAS-LINK's.

**Acceptance:**

- Linking "example.com" on a button writes `href="https://example.com"`.

### CANVAS-EDIT-043: The element context menu

Right-click on an element (hit `context`) opens a menu, whether or not its frame was selected
(CANVAS-STAGE-010). It first picks the hit element alone, unless the hit is in the pick, which
then stays. Items that would change a locked element are disabled.

- Copy, Cut, Paste, Paste to replace.
- **Copy/Paste as ▸:** Copy HTML (the source form's outer HTML), Copy as PNG (CANVAS-IO), Copy
  properties, Paste properties.
- Duplicate, Group, Ungroup, Add auto layout (not in a standalone frame).
- The component items (CANVAS-COMP).
- Bring to front, Bring forward, Send backward, Send to back.
- Flip horizontal, Flip vertical.
- Show or Hide, Lock or Unlock, with labels that follow the whole pick.
- Copy Link, Link to Data… and, on a linked element, its link items (CANVAS-LINK-008, -010).
- Export… (CANVAS-IO-008), Delete.

**Acceptance:**

- Right-click on a locked element shows Unlock enabled and Delete disabled.
- With nothing selected, a right-click on a shape inside a group picks the group and opens the
  element menu; with two layers picked, a right-click on either keeps both.

### CANVAS-EDIT-044: Shortcuts

Canvas shortcuts rest while a menu has focus or a field is being typed in. Only Cmd+K (the search
box) and Cmd+/ (Keyboard Shortcuts) work then. Every action below is in the top bar's search box
(SHEETS-CHROME-009, which leaves out disabled actions) and in the Keyboard Shortcuts dialog
(DOCS-HELP-001; Cmd+/, and Ctrl+Shift+/ on a canvas), as CANVAS-STAGE-033 says, all from one
action registry. There is no separate command palette or shortcuts sheet.

| Action                                                | Keys                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| Undo, Redo                                            | Cmd+Z; Shift+Cmd+Z (also Ctrl+Y outside macOS)               |
| Copy, Cut, Paste                                      | Cmd+C, Cmd+X, Cmd+V                                          |
| Paste over, Paste to replace                          | Shift+Cmd+V, Shift+Cmd+R                                     |
| Duplicate, Delete                                     | Cmd+D; Backspace or Delete                                   |
| Copy as PNG                                           | Shift+Cmd+C                                                  |
| Copy properties, Paste properties                     | Option+Cmd+C, Option+Cmd+V                                   |
| Pick colour                                           | Ctrl+C (macOS)                                               |
| Select all, none, children, parent, inverse, matching | Cmd+A, Escape, Enter, Shift+Enter, Shift+Cmd+A, Option+Cmd+A |
| Next, previous sibling                                | Tab, Shift+Tab                                               |
| Group, Frame selection, Ungroup                       | Cmd+G, Option+Cmd+G, Shift+Cmd+G or Cmd+Backspace            |
| Add, remove auto layout                               | Shift+A, Option+Shift+A                                      |
| Bring to front, forward, backward, to back            | ] or Option+Cmd+], Cmd+], Cmd+[, [ or Option+Cmd+[           |
| Flip horizontal, vertical                             | Shift+H, Shift+V                                             |
| Show/hide, Lock/unlock                                | Shift+Cmd+H, Shift+Cmd+L                                     |
| Remove fill                                           | Option+/                                                     |
| Bold, Italic, Underline, Strikethrough                | Cmd+B, Cmd+I, Cmd+U, Shift+Cmd+X                             |
| Bulleted, numbered list                               | Shift+Cmd+8, Shift+Cmd+7                                     |
| Link                                                  | Shift+Cmd+U                                                  |
| Text align left, center, right, justify               | Option+Cmd+L, T, R, J                                        |
| Font size up, down                                    | Shift+Cmd+., Shift+Cmd+,                                     |
| Align left, centre, right, top, middle, bottom        | Option+A, H, D, W, V, S                                      |
| Nudge                                                 | Arrows; Shift+arrows by 10                                   |
| Collapse layers                                       | Option+L                                                     |
| Find, Find and replace                                | Cmd+F, Option+Cmd+F (CANVAS-STAGE)                           |
| Outline view                                          | Cmd+Y (CANVAS-STAGE)                                         |
| Create component                                      | Option+Cmd+K (CANVAS-COMP)                                   |

Menu-only element actions: Rotate 180°, Rotate 90° left and right, Case (upper, lower, title,
none), Hide others, Copy HTML. The stage's tool keys, arrange and distribute keys are
CANVAS-STAGE's.

Doop: `src/lib/actions/registry.ts`, `src/components/ShortcutsSheet.tsx`.

**Acceptance:**

- Every chord in the table runs its action with an element picked and focus on the stage, and
  also with focus inside the frame (relayed, CANVAS-EDIT-007).
- While a design panel field has focus, ] types a bracket and does not restack.

### CANVAS-EDIT-045: Undo steps

The editor keeps one undo stack per canvas tab, of at most 100 steps. A **step** is one or
more applied batches. Undo applies their reverse batches, last first. Redo applies the reverses
of those, first first. A new step clears the redo stack.

A batch **joins** the step on top when both have the same join key and the batch comes within
1,500 ms of that step's last batch. The keys are:

| Key                                | Made by                                                                |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `style:<frame>:<ids>:<properties>` | Typed values, sliders and steppers on the same elements and properties |
| `nudge:<frame>:<ids>`              | Arrow nudges of elements                                               |
| `nudge:frames:<ids>`               | Arrow nudges of frames (CANVAS-STAGE-014)                              |
| `text:<frame>:<element>:<session>` | One text editing session, with no time limit                           |
| `html:<frame>:<element>`           | The HTML tab                                                           |
| `code:<frame>`                     | The frame code editor                                                  |

Every other gesture (grips, drags, crops, path edits, structure edits, pastes, formatting) is
its own step.

Before undo or redo, the editor sends `uo:settle` to every frame with pending work and waits
for the replies (or the 2,000 ms timeout), so a pending commit lands first. When a reverse
batch is refused (another author changed the frame since), the step is dropped, and the
editor says "This change can't be undone because the frame has changed since."

**Script-made DOM is never stored.** No gesture serializes a live document. Commits name only
elements with `data-uo-id` and leave out nodes a design script made (CANVAS-EDIT-004,
CANVAS-EDIT-027). Script-made elements are picked through their nearest stored ancestor.

**Acceptance:**

- Dragging a slider through 20 values in 1 s gives one undo step.
- Undo right after typing (before the 400 ms commit) undoes the typing in one step, because
  settle commits it first.
- A frame whose script appends 100 `div`s on load: after any edit, `canvas.frameHtml(f)` has
  none of them.
