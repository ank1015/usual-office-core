# Canvas: prototypes

Frames become a clickable flow. An element says what happens when it is clicked, hovered, pressed,
keyed, or after a delay; the player runs those interactions full screen (`present`); the editor
wires them visually in Prototype mode. Interactions are attributes in frame HTML, so they are
copied, versioned and exported with the frame, and agents can write them with ordinary HTML edits
or with the operations below.

Adapted from doop `shared/prototype.ts` (model, parser, canonical writer, scanner),
`src/lib/prototypePlayer.ts` (player helpers) and `src/lib/protoLabels.ts` (connector layout).
The frame runtime and its messages are CANVAS-EDIT; this file says what it does for prototypes.

## Interactions

### CANVAS-PROTO-001: Interactions in frame HTML

One interaction can be written on its element as attributes:

| Attribute                       | Value                                   |
| ------------------------------- | --------------------------------------- |
| `data-uo-on`                    | the trigger (CANVAS-PROTO-002)          |
| `data-uo-action`                | the action (CANVAS-PROTO-003)           |
| `data-uo-transition`            | CANVAS-PROTO-004                        |
| `data-uo-duration`              | CANVAS-PROTO-004                        |
| `data-uo-overlay-position`      | CANVAS-PROTO-005                        |
| `data-uo-overlay-offset`        | CANVAS-PROTO-005                        |
| `data-uo-overlay-close-outside` | CANVAS-PROTO-005                        |
| `data-uo-overlay-backdrop`      | CANVAS-PROTO-005                        |
| `data-uo-interaction-id`        | the interaction's id (CANVAS-PROTO-007) |

Any number can be written as JSON in `data-uo-interactions`:
`'[{"id":"i1","on":"click","action":"navigate:checkout","transition":"dissolve"}]'`, each entry
with `id`, `on`, `action`, and optionally `transition`, `duration`, `position`, `offset`,
`closeOutside` and `backdrop`. A single JSON object is read as a list of one. An element may carry
both forms; the attribute form is read first. An element holds at most 20 interactions; entries
past that are ignored.

Interactions are inert outside the player: the frame runtime ignores them until the player turns
prototype mode on, text editing suppresses them, and exports and screenshots are unaffected.

**Acceptance:**

- An element with both forms reads the attribute form's interaction first, then the JSON entries.
- A 21st JSON entry is not read.

### CANVAS-PROTO-002: Triggers

| Trigger      | Fires                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| `click`      | on a click                                                                                               |
| `hover`      | when the pointer enters                                                                                  |
| `press`      | on pointer down; what it opened is reverted on the next pointer release (CANVAS-PROTO-016)               |
| `delay:<ms>` | `<ms>` (1–7 digits, at most 600000) after the screen is shown                                            |
| `key:<key>`  | on a `KeyboardEvent.key` (1–32 characters: `ArrowRight`, `Escape`, `Enter`); `Space` means the space bar |

**Acceptance:**

- `delay:900000` reads as 600000 ms.
- `key:Space` fires on the space bar.

### CANVAS-PROTO-003: Actions

| Action                 | Does                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `navigate:<frame>`     | shows that frame                                                                                 |
| `back`                 | goes back one screen                                                                             |
| `overlay:<frame>`      | opens that frame as an overlay                                                                   |
| `swap-overlay:<frame>` | replaces the top overlay with that frame (opens it when none is up)                              |
| `close-overlay`        | closes the top overlay                                                                           |
| `scroll-to:<selector>` | scrolls the screen to the first element the CSS selector (1–300 characters) matches              |
| `url:<url>`            | opens an `http` or `https` URL (at most 2000 characters) in a new browser tab, without an opener |

`<frame>` is a frame id (README's id form). A frame may be on another page of the tab.

**Acceptance:**

- `url:javascript:alert(1)` is not an interaction.
- `navigate:` with an id of 65 characters is not an interaction.

### CANVAS-PROTO-004: Transitions

`instant` (default), `dissolve`, `slide-left`, `slide-right`, `slide-up`, `slide-down`,
`push-left`, `push-right`. `duration` is whole milliseconds (1–7 digits), default 300, at most 5000. In the player:

- `dissolve`: the arriving screen fades in over the other; going back, the leaving one fades out on top.
- `slide-<side>`: the arriving screen slides in from that side over the other (`left`: from the
  right edge, moving left); going back, the leaving screen slides out the same way, on top.
- `push-<side>`: both move: the arriving one in, the leaving one out the other side; going back,
  the reverse.

`back` plays the transition that brought the screen, in reverse.

**Acceptance:**

- `duration="9000"` reads as 5000.
- Back from a screen reached by `slide-left` slides it out to the right.

### CANVAS-PROTO-005: Overlay settings

Read only for `overlay:` and `swap-overlay:`, and always resolved for them:

| Setting        | Values                                                                                                                                                              | Default                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `position`     | `center`, `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right`, `anchor`                                                           | `center`                 |
| `offset`       | `x,y` in design px from the trigger's top-left to the overlay's; `anchor` only; rounded, each clamped to ±10000. JSON also takes `[x, y]` and `{ "x": 0, "y": 40 }` | `0,0`                    |
| `closeOutside` | `true`, `false`: a click outside the overlay closes it                                                                                                              | `true`                   |
| `backdrop`     | `true`, `false`: darken what is behind                                                                                                                              | `true` for `center` only |

A flag attribute written bare (`data-uo-overlay-backdrop`) reads as `true`.

**Acceptance:**

- An overlay with `position: 'top-right'` and no backdrop setting has no backdrop.
- `offset="20,99999"` reads as `{ x: 20, y: 10000 }` for `anchor`, and as `0,0` for `center`.

### CANVAS-PROTO-006: Reading interactions

Parsing drops an entry it cannot use and never repairs it: no trigger or action, an unknown
trigger or action, a bad frame id, an empty selector, a URL that is not `http` or `https`. A bad
transition, duration or overlay setting falls back to its default. The same parser runs in the
engine and in the frame runtime, and the player parses again whatever a screen posts, since a
design's scripts could post anything.

`canvas.interactions(frame, element)` returns the element's interactions, each
`{ id, trigger, delay?, key?, action, target?, transition, duration, overlay? }`, `id` `null` for
one written without an id.

**Acceptance:**

- An entry with `on: "wiggle"` is left out and the others are read.
- `transition="zoom"` reads as `instant`.

### CANVAS-PROTO-007: Ids and the canonical form

Each interaction has an id: caller-supplied, README's id form, unique among its element's
interactions (an element copied keeps its interactions' ids). One written without an id reads
with `id: null` and is addressed by its index.

The engine writes an element's interactions in **canonical form**: one interaction as the
attribute form, with `data-uo-interaction-id`, leaving out the transition, duration and each
overlay setting at its default (the backdrop at its position's default); two or more as
`data-uo-interactions` with entries in that order, defaults left out the same way. A write removes
every attribute of the other form, so the element never carries both.

**Acceptance:**

- Setting one interaction with default transition writes only `data-uo-on`, `data-uo-action` and
  `data-uo-interaction-id`.
- Adding a second interaction to it rewrites both as `data-uo-interactions` and removes the
  attribute form.

### CANVAS-PROTO-008: Operations

- `{ type: 'setInteractions', frame, element, interactions }` replaces the element's list (an
  empty list removes them all). Each entry is `{ id, trigger, delay?, key?, action, target?,
transition?, duration?, overlay? }` and must be valid as read (`invalid_value` naming what is
  wrong); a frame target need not exist (CANVAS-PROTO-010).
- `{ type: 'addInteraction', frame, element, interaction, index? }`, at the end by default.
- `{ type: 'changeInteraction', frame, element, at, …fields }` where `at` is `{ id }` or
  `{ index }`; given fields replace the interaction's.
- `{ type: 'removeInteraction', frame, element, at }`.
- `{ type: 'connect', frame, element, target, id? }`: replaces the element's `click` +
  `navigate` interaction with one to `target`, or adds one with the id `id`, which it then needs
  (the gesture of CANVAS-PROTO-022).

All write the canonical form and are refused with `locked` on a locked element or frame. Each
returns `frame.html` and one `interaction.created`, `interaction.changed` or
`interaction.deleted` per interaction (`id` its id, or `<element>#<index>` for one without;
CANVAS-AGENT-002). An
interaction on an element inside a component instance is an override of that instance
(CANVAS-COMP-010); on a main, it is the component's.

**Acceptance:**

- `removeInteraction { at: { index: 0 } }` on an element with one id-less interaction leaves no
  interaction attributes.
- `setInteractions` on a locked element is refused with `locked`.

## Flows

### CANVAS-PROTO-009: Where a flow starts

A page's `flowStart` (CANVAS-MODEL-006) is set by `{ type: 'setFlowStart', page, frame }`:
`frame` must be a frame on that page (`invalid_value` otherwise), and `null` clears it. Setting
the frame it already has changes nothing. It emits `flow.changed` (`page` set). The flow start is
also cleared when its frame is deleted or moved away (CANVAS-MODEL-006).

- A page's flow starts on its start frame when that frame is on the page and not hidden, else on
  its top-left visible frame (smallest `y`, then `x`). `canvas.flowStart(page)` returns
  `{ frame, explicit }` or `null` for a page with no visible frame.

**Acceptance:**

- With no start set, the flow starts on the visible frame with the smallest `y`.
- Hiding the start frame makes the flow start on the top-left visible frame.

### CANVAS-PROTO-010: Copies and missing targets

- Copying frames or a page (CANVAS-MODEL-004, -012, CANVAS-IO-017) rewrites every `navigate:`, `overlay:` and
  `swap-overlay:` target, in either form, from each copied frame's old id to its new one, and a
  copied page's start frame likewise. Targets outside the copy keep their ids.
- A target that is no frame of the tab is kept as written. Reads flag it, a write that leaves one
  returns the issue `missing_target` (`frame`, `element`), and the player does nothing for it. Deleting a frame does not rewrite interactions that target it; undoing the delete
  makes them work again.

**Acceptance:**

- Copying a page whose frames link to each other gives copies that link to each other, while a link
  to a frame on another page still names that frame.
- After deleting a target frame, `prototype()` flags each interaction that names it.

### CANVAS-PROTO-011: Reads for agents

- `canvas.prototype()`: `{ pages: [{ id, name, start, explicit }], interactions: [{ frame, element,
label, id, trigger, action, target?, targetName?, transition, duration, overlay?, problem? }] }`.
  `overlay` lists only settings that differ from the defaults; `problem` is
  `"target frame <id> does not exist"`. `label` is `#<html id>`, else the first 40 characters of
  the element's text in quotes, else `.<first class>`, else its tag. Elements a script creates are
  not seen.
- `canvas.interactions(frame, element)` (CANVAS-PROTO-006) and `canvas.flowStart(page)`
  (CANVAS-PROTO-009).

These reads scan frame sources without building trees.

**Acceptance:**

- `prototype()` on a tab with three wired buttons lists three interactions with their frames and labels.

## The player

### CANVAS-PROTO-012: The frame runtime in prototype mode

The player turns a screen's prototype mode on with a message to its frame runtime (CANVAS-EDIT).
Then the runtime fires interactions and posts each as `uo:proto-action { interaction, rect }`,
`rect` the trigger's box in design px; the player checks both (an interaction the parser accepts;
a rect of finite numbers under 10⁶) before acting. `scroll-to` runs inside the screen.
`uo:proto-scan` reports a screen's hotspots, script-created ones included, for the editor
(CANVAS-PROTO-021).

**Acceptance:**

- A design script posting `uo:proto-action` with `navigate:../../x` makes the player do nothing.

### CANVAS-PROTO-013: Screens and scaling

Each screen is a live iframe of its frame's render form; an edit to the frame while it shows is
posted to it, and restarts its `delay:` timers. The scaling, kept per browser:

| Scaling      | Screen                                                                  |
| ------------ | ----------------------------------------------------------------------- |
| `fit`        | (default) shrunk to fit whole, centred, never enlarged past design size |
| `actual`     | at design size                                                          |
| `responsive` | the document resized to the player's viewport, so it reflows            |
| `fit-width`  | scaled to the viewport's width, scrolling down                          |
| `fill`       | scaled to cover the viewport, cropped                                   |

**Acceptance:**

- A 390 × 844 frame on a 1440 × 900 viewport shows at scale 1 in `fit`, and at about 1.07 in `fill`.

### CANVAS-PROTO-014: Navigation and history

- The player keeps a stack of visited screens (each a fresh document), at most 50 deep (the
  oldest dropped). A navigation mounts the arriving screen beside the current one, waits for it to
  render, then animates both. A navigation during an animation finishes that animation at once.
- `back` with nothing behind does nothing.
- In the present window (CANVAS-PROTO-019) each screen is a browser history entry recording its
  frame and depth. The browser's Back over the entry one below plays a reversed Back; any other
  history move jumps straight to that screen. Depth, not frame id, tells screens apart, so A → B → A
  walks back through B. The mouse's Back button is the player's Back while an overlay is open or
  when presenting over the editor; otherwise it is the browser's. Forward is the browser's.

**Acceptance:**

- A → B → A, then browser Back twice, shows B, then A.
- The 51st navigation keeps the stack at 50.

### CANVAS-PROTO-015: Overlays

- `center`: centred on the stage at the base screen's scale, fit within 94% of the viewport.
- Edge and corner positions sit against that edge of the visible part of the base screen, at its scale.
- `anchor`: the overlay's top-left at the trigger's top-left plus the offset, mapped through the
  screen that sent it into the base screen's design px, so it keeps its place when the stage
  resizes and may run past the screen's edges.
- Behind each overlay a layer covers the stage: dark when `backdrop`, else clear. A click on it
  closes the top overlay when `closeOutside`, and does nothing otherwise; it never reaches the
  covered screen.
- `close-overlay` closes the top overlay; `swap-overlay` replaces it and moves the focus into the
  new one; a navigation closes every overlay.
- Only the top screen is live: a covered screen stops its `delay:` timers (restarting them when
  uncovered), the player drops actions it sends, and the screen that comes to the top takes the
  focus.

**Acceptance:**

- An anchored menu with offset `0,40` opens 40 design px below its trigger's top-left.
- A click on a clear layer with `closeOutside: false` neither closes the overlay nor clicks the screen.

### CANVAS-PROTO-016: Press, hidden elements and timers

- `press` reverts what it did (closes the overlay it opened, swapped ones included, or goes back)
  on the next pointer release on any screen, while what it opened is still on top.
- An element hidden by CSS (`display: none`, `visibility: hidden`, or `opacity: 0` on it or an
  ancestor) fires no `key:` and no `delay:`. A delay checks when it comes due, not when it was set.
  Size does not matter: an empty `<div>` can carry a key or a delay.

**Acceptance:**

- A menu closed before its `delay:2000` comes due does not fire.
- A `press` overlay closes on pointer up.

### CANVAS-PROTO-017: Keys and Escape

Keys go to the top screen. While the player is open no key reaches the editor. Escape, in order:

1. the screen's own scripts get it first; the screen relays it only when its dispatch is over and
   no script called `preventDefault()` or stopped it;
2. otherwise it closes the top overlay;
3. else it runs the screen's `key:Escape` interaction;
4. else it closes the player when it was opened over the editor.

Escape pressed on the player's own toolbar skips step 1.

**Acceptance:**

- A design dropdown that closes itself on Escape with `preventDefault()` keeps the player and its
  overlays as they were.
- With an overlay open, Escape closes it; a second Escape closes the player.

### CANVAS-PROTO-018: The player's controls

- A click that hits no interaction flashes every hotspot of the screen; a Hotspots button flashes
  them on demand.
- Toolbar: Back, Restart (back to the first screen, stack emptied), the pager `‹ n / N ›` over the
  current page's frames in reading order, a jump list of every frame that is not hidden and not a
  standalone drawing, page by page in reading order, Scaling, Comment (CANVAS-COMMENT-011), Open in
  new window, and Exit.

**Acceptance:**

- On the third of five frames, the pager reads `3 / 5` and `›` shows the fourth.

### CANVAS-PROTO-019: Presenting

- **Present** (CANVAS-STAGE-030) opens the player over the editor on the selected frame, else on
  the current page's flow start; with no frame there is nothing to present.
- **Open in new window** opens the present window: the app's address for the workbook and tab with
  `present` and the frame (or page), showing only the player, live with the tab's edits.

**Acceptance:**

- Present with nothing selected starts on the page's flow start.
- Editing a frame in the editor while the present window shows it updates the screen.

## Prototype mode in the editor

### CANVAS-PROTO-020: Prototype mode in the Design pane

Prototype mode is chosen in the mode menu (CANVAS-STAGE-001). In it the Design pane
(CANVAS-EDIT-011) shows, in place of its Design and HTML tabs, for the picked element:

- **Interactions**, each with rows: Trigger; After (ms, `delay`); Key (`key`); Action; Frame (a
  picker of every frame of the tab, a missing target shown as "Missing frame <id>"); Element
  (`scroll-to` selector); URL; Position, Offset X / Y (`anchor` only), Close when clicking outside,
  Darken background (overlays); Motion (transition and duration); a remove button; and **+** to
  add. Each change is one operation and one undo step.
- Switching between overlay and swap-overlay keeps the settings. A backdrop still at its position's
  default follows the new position's default; one set by hand stays. Choosing `anchor` sets the
  offset to `0,<trigger height>`, so the overlay opens just below.
- Locked elements and frames are read-only. A script-created element says it has no markup to
  hold interactions.
- **Flow**: "Start flow here" applies `setFlowStart` with the frame; "Starts here" when it is.

**Acceptance:**

- Changing the Position of a centred modal to `bottom-center` turns its backdrop off.
- Picking `anchor` on a 40 px tall button writes offset `0,40`.

### CANVAS-PROTO-021: Connectors and badges

In Prototype mode every frame on the page outlines its hotspots with a thin dotted line.

- An interaction that opens a frame on this page draws a connector from a hollow node just outside
  the hotspot's right edge into the target frame. A node centres in the gap, and shrinks, when a
  neighbouring hotspot starts closer than its size.
- Any other interaction gets an action badge: a small square with a glyph (close overlay: boxed X;
  back: arrow left; scroll: arrow down; URL: external link; a frame on another page: arrow right;
  a missing frame: arrow right in the error colour), its accessible name the action. Badges sit
  just right of the hotspot, a little above its middle; hotspots of one frame closer than a badge
  that do the same thing share one badge beside the rightmost, each drawing its own curve into it;
  badges never overlap (trying nearby rows, then moving right past other hotspots). Badges and nodes
  keep their size on screen at every zoom.
- Nodes, curves and badges never take the pointer.
- The start frame wears a Start flag.
- Hidden hotspots (hidden by CSS, or of no size with only click, hover or press) draw nothing; their
  interactions still show in the Prototype tab.

Adapted from doop `src/lib/protoLabels.ts`.

**Acceptance:**

- Two adjacent Cancel and OK buttons that both close an overlay share one badge.
- A collapsed menu's items draw no hotspots.

### CANVAS-PROTO-022: Anchor preview and drag to connect

- When the picked element has an anchored overlay, a dashed box the overlay frame's size sits at
  the trigger's top-left plus the offset, labelled with the frame's name and the offset. Dragging it
  sets the offset (one undo step per drag); a locked element's box does not move.
- The picked element has a handle on its right edge; dropping it on a frame applies `connect`.

**Acceptance:**

- Dragging the anchor box 10 px right changes the offset's x by 10.
- Dropping the handle on a frame replaces the element's click navigation with one to that frame.
