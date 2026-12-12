# The canvas editor

The editor of a canvas tab: a design tool for frames of HTML, in the app's theme
(spec/canvas). It is one caller of the engine (`@usual-office/core/canvas`), which holds the
canvas and checks every change; the editor shows it and turns gestures into operations.

## How a change travels

1. A gesture or a command: a tool on the stage, a field in a pane, a menu item, a shortcut.
2. Frame-level changes (`addFrame`, `updateFrame`, tokens, components, comments) are built
   in the editor. Element changes are asked of the frame's **runtime**, the script inside each
   frame's sandboxed iframe: it previews the change live in the frame's DOM and answers with
   the operations (`uo:style`, `uo:geometry`, `uo:commit`, `runtime/protocol.ts`).
3. `session.apply(ops)` sends them to the engine as one batch, which is one undo step.
4. The view's new `generation` reaches every subscriber: the panes re-read, and the frame host
   sends each changed frame its new render (`uo:render`).

Undo and redo replay the engine's reverses of a step the same way. Nothing else writes the
canvas, so what the engine stores is what is shown, saved and exported.

## The parts

| Folder or file          | What it is                                                                   | Spec                 |
| ----------------------- | ---------------------------------------------------------------------------- | -------------------- |
| `session.ts`            | The open canvas: view state, `apply`, undo                                   | stage.md             |
| `actions.ts`, `undo.ts` | The command registry; the undo stack                                         | stage.md (033)       |
| `slots.tsx`             | The sidebars' slots, which the parts fill                                    | stage.md             |
| `register.ts`           | One `register()` per part, run before the first editor shows                 |                      |
| `frames/`               | The frame host: iframes, render forms, the message bus                       | editing.md (001–003) |
| `shell/`                | The tab, menubar, toolbar, sidebars, Pages, Layers, Frame and Page sections  | stage.md             |
| `stage/`                | The camera, tools, frame selection, rulers, guides, drawing, bare-page moves | stage.md             |
| `ui/`                   | The panel primitives every pane uses (below)                                 | stage.md, "The look" |
| `runtime/`              | The frame runtime: hit testing, style and geometry gestures, text editing    | editing.md           |
| `edit/`                 | Picking, the element overlay, drags, grips, crop, paths, clipboard, layers   | editing.md           |
| `design/`               | The Design pane with elements picked, and the HTML tab                       | editing.md (011–020) |
| `tokens/`               | The Tokens tab and dialog; token binding is in `design/Tokened.tsx`          | tokens.md            |
| `assets/`               | The Assets tab, components and instances                                     | components.md        |
| `prototype/`            | The Prototype pane, connectors, and the player behind Present                | prototypes.md        |
| `comments/`             | Pins, threads, the composer and the Comments pane                            | comments.md          |
| `links/`                | Links between canvases and to other tabs                                     | links.md             |
| `io/`                   | Export, Print, Copy as PNG, Import and Picture…                              | import-export.md     |

Each part registers its commands with `actions`, fills its slots with `registerSlot` and
draws over the stage through the `stage.overlay` slot; parts call each other only through the
entry points the sections below name. Tests: `spec/acceptance/canvas-*.spec.ts` (Playwright,
in the app) and `canvas-*.test.ts` (Vitest, against the engine); unit tests sit next to the
pure modules they test.

Where the parts meet:

- The tab (`shell/CanvasTab.tsx`) opens the session, saves it, and gives the File menu its
  Export › This Canvas and Print (`io/`).
- The stage hands presses inside the selected frame to element editing
  (`stageOf(session).framePress`); files dropped on the stage go to `io/`'s `dropImport`
  (`edit/fileDrop.ts`).
- Clipboard commands (`edit.cut`, `edit.copy`, `edit.paste`, …) are `edit/`'s, for frames and
  elements; a paste with nothing selected lands on the bare page through `stage/bare.ts`.
- The Design pane is the shell's while only frames are selected (Frame, its Fill) and with
  nothing selected (Page), and `design/`'s while elements are picked; that one mounts
  `assets/`' component section and `links/`' `LinkSource` at its top.
- The element menu (`edit/ElementMenu.tsx`) lists command ids from every part: Copy Link and
  the link items are `links/`'. A canvas address with `?at=<anchor>` (`shell/address.ts`) picks
  the anchored element and flies to it.
- Present opens `prototype/`'s player; comments' pins and prototype connectors are stage
  overlays shown in their modes.

## `CanvasSession` (`session.ts`)

One per open canvas tab. It owns the engine handle (`session.canvas`) and frees it.

- `session.view` is a `CanvasView`, a new object on every change: `page` (shown page id),
  `selection` (frame ids of the shown page), `picked` (`{ frame, elements } | null`), `mode`
  (`'editing' | 'prototype' | 'comment' | 'viewing'`), `tool` (`'select' | 'hand' | 'frame' |
'rectangle' | 'ellipse' | 'pen' | 'text'`), `camera` (`{ x, y, zoom }`: design point `p` is at
  stage origin + (x, y) + p × zoom), `generation` (a local count bumped by every batch, undo,
  redo and reload: key re-reads on it, not on the engine's revision), `canUndo`, `canRedo`.
- React: `useCanvasView(session, (v) => v.picked)` re-renders when that part changes;
  `useCanvasSession(session)` on every change. Outside React: `session.subscribe(listener)`.
- Changing the view: `showPage(id)`, `select(frameIds)`, `pick({ frame, elements } | null)`
  (picking selects that frame), `setMode(mode)`, `setTool(tool)`, `setCamera(camera)`.
- **`session.apply(ops, { join?, select?, page? })`** applies one batch with the local author
  and `Date.now()`, records the undo step (same `join` key within 1,500 ms joins the step on
  top; an empty reverse adds none; at most 100 steps), schedules the save, and tells
  subscribers. A refused batch shows its message as a toast and returns `undefined`; in Viewing
  it returns `undefined` without applying. `applyOrThrow` throws the `CoreError` instead.
  `select`/`page` say what to show after it. `sealStep()` makes the next batch a new step.
  `{ undo: false }` keeps the batch out of the undo history (a link's update from its source,
  CANVAS-LINK-004); with `viewing: true` in Viewing it is shown and not saved.
- `session.undo()` and `redo()` (async) first run every settler (`addSettler`), apply the
  step's reverses as one engine unit, and show the page the step changed with its frames
  selected. A refused reverse drops the step and says "This change can't be undone because the
  frame has changed since."
- `session.onApplied(({ applied, source }) => …)` runs after every batch that reached the canvas
  (`source`: `'edit' | 'undo' | 'redo' | 'reload'`; `applied` is `undefined` on reload, when
  another browser tab's save replaced the canvas).

## The workbook around a canvas (`assets/workbook.ts`)

`shell/CanvasTab.tsx` calls `useCanvasWorkbook(session, workbook, file, docs)` once. It records
the workbook (its id and the editor's `Session` of it), this tab and the workbook's tabs for the
parts that reach other tabs (`workbookOf`), and gives the engine the other canvas tabs'
publications with `canvas.setLibraries` when the canvas opens and whenever another canvas tab of
the workbook changes (CANVAS-COMP-029).
`useLibraries(session)` re-renders on a change; `consumersOf(session)` says what each other tab
links from this tab's library.

## Commands (`actions.ts`)

`actions` is the one `ActionRegistry`. Register commands at module load from your part's
module, and add that module to `register.ts`:

```ts
import { actions } from '../actions.ts';
actions.register({
  id: 'object.group',                // unique, `<area>.<name>`
  label: 'Group',                    // or (cx) => string, for "Delete 3 Frames"
  menu: 'object', section: 'group', order: 100, // menubar placement; a line between sections
  submenu: 'Distribute',             // optional: inside a submenu of that label
  group: 'Edit',                     // CANVAS-STAGE-033's group (Keyboard Shortcuts, search)
  keys: ['Mod+g'],                   // see below
  edits: true,                       // applies a batch: off in Viewing
  enabled: (cx) => …, checked: (cx) => …, hidden: (cx) => …,
  run: (cx) => …,                    // cx: { session, source, point?, target?, event? }
});
```

Keys: `Mod` is ⌘ on a Mac and Ctrl elsewhere, `Alt` is ⌥; the last part is a
`KeyboardEvent.key` (`d`, `=`, `ArrowLeft`) or a physical `KeyboardEvent.code` (`KeyA`,
`Digit1`, `Quote`, `BracketLeft`; use codes with Alt and Shift+digit). Prefix `mac:` or
`other:` for one platform. Bare keys run only with the keyboard in the stage; set
`anywhere: true` for chords that also work in fields. The menubar, context menus, the search
box and the Keyboard Shortcuts dialog list what is registered; `actions.run(id, cx)` runs one.

## Sidebar slots (`slots.tsx`)

`registerSlot(name, Component)`; the component gets `{ session, frame? }`. Until one is
registered the shell shows an empty pane. Slots: `left.assets`, `left.tokens`,
`layers.elements` (element rows under an open frame row; gets `frame` and the search `query`), `right.design` (shown
while elements are picked; with only frames selected the shell shows their name, X, Y, W, H
and rotation, and with nothing selected the page's Background), `right.prototype`, `right.html`, `right.comments` (Comment mode), and
`stage.overlay` (drawn over the stage in its own coordinates; read the camera from the view;
several parts register here, and their components stack in the order registered).

## The frame host (`frames/`)

`frameHost(session)` returns the session's `FrameHost`. Each visible frame of the shown page is
an `<iframe sandbox="allow-scripts">` whose `srcdoc` is `renderFrame(frame, { runtime,
assetUrls })` (asset bytes as data URLs). It loads once and never reloads while its frame is on
the page; later changes are sent as `uo:render`.

- `host.bus(frame)` is the frame's `FrameBus`: `send(message)`, `request(type, fields,
timeout?)` → `Promise<result | null>` (a reply is `{ type: '<type>-result', reqId, result }`;
  `null` after 2,000 ms, 15,000 ms for `uo:snapshot`), `on(type, handler)` for messages from the
  runtime, `onReady(listener)`, `ready`. Messages sent before the port connects are queued.
- The handshake: the runtime posts `{ type: 'uo:ready' }` to `parent`; the host (checking
  `event.source`) posts `{ type: 'uo:port', unmarked, basis }` with a `MessagePort`, then
  sends `uo:render` if the canvas changed since the load.
- After every applied batch the host sends `{ type: 'uo:render', html, unmarked, basis }` to
  each mounted frame whose render form changed (all mounted frames when tokens, components,
  assets or fonts changed).
- `uo:commit` (`{ ops, basis, join }`) is handled here: only `setStyle`, `setAttribute`,
  `setClass`, `setText`, `replaceChildren`, `replaceElement` for that frame, applied as one
  batch with `join`; then the render is sent with `basis + 1` (refused: the stored state).
- Undo and redo first `request('uo:settle')` every connected frame.
- `host.broadcast(message)` sends to every mounted frame; `host.mounted()` lists them.
- The runtime script: `setFrameRuntime(script)` from `frames/runtime.ts` (the runtime part
  calls it at load). Until then a stub runs that only connects and replaces the document on
  `uo:render`. A new script remounts the frames.

## The stage (`stage/`)

`stageOf(session)` is the session's `StageController`: `element`, `area()`, `toStage(client)`,
the camera commands (`zoomTo`, `zoomBy`, `zoomToFit`, `zoomToSelection`, `flyTo(box)`,
`centreOn(box)`), and the overlay store (`setOverlay`, `subscribeOverlay`, `getOverlay`). The
editing part sets two hooks:

- `framePress({ frame, point, event })`: a press inside the one selected frame or on picked
  elements; return `true` to take it before the stage selects and moves frames.
- `pickedBox()`: the picked elements' box on the page, for Zoom to Selection.

Elements onto the bare page (CANVAS-STAGE-035, `stage/bare.ts`), each one batch:

- `elementsOntoPage(session, { frame, elements: [{ element, box, scope? }], carried? })`: the
  drag's drop outside every frame; `box` is each element's page box at the drop.
- `pasteTarget(session)`: the one selected frame's body, `'page'` with nothing selected, or
  `undefined` (picked elements or several frames: CANVAS-EDIT-039's rules).
- `pasteOntoPage(session, { html, carried? })` and `pasteTextOntoPage(session, text)`: a paste
  with nothing selected.

`focusFrame(stage, frame)` (`stage/draw.ts`) gives a frame's iframe the keyboard; call it right
after sending `uo:edit`.

## Panel primitives (`ui/`)

Every pane builds from these, imported from `ui/index.ts`, so the sidebars keep one look
(stage.md, "The look"): white, hairlines between sections, 40 px headers, 28 px grey fields with
no border until hover or focus, 16 px icons, an 8 px grid, hover fills.

- `Section({ title?, actions?, label?, children })`: a header row and a body on the 8 px grid;
  `actions` are `IconButton`s at the right. `SectionHeader({ title, children })` is the row alone.
  `FieldGrid({ columns = 2 })` sets fields side by side.
- `IconButton({ icon, label, shortcut?, size?, pressed?, tone? })`: `size` is 24 (the default,
  in panels), 28 (the menubar) or 36 (the toolbar, a 20 px icon); `label` is its accessible name
  and tooltip; `tone: 'accent'` fills it with the accent while pressed.
- `Field({ label?, title?, unit?, value, mixed?, placeholder?, disabled?, onCommit(text) })`: a
  text field; Enter, Tab or leaving commits, Escape restores. `mixed` shows "Mixed".
- `NumberField`: `label`, `title?`, `unit?`, `value` (a number, `'mixed'` or `undefined`),
  `step?`, `min?`, `max?`, `precision?`, `onCommit(n)`, `onScrub?(n, phase)`, `onClear?`.
  Dragging the label scrubs (a step per px, ⇧ ten, Escape cancels); with `onScrub` the moves
  come as `'move'` and the release as `'end'` or `'cancel'`, for one batch; without it the
  release calls `onCommit`. ↑ and ↓ step. `parseNumber(text, unit?)` and
  `formatNumber(n, precision?)` are its parsing and display.
- `ColorField`: `title`, `color` (`#rrggbb`, `undefined` for none, or `'mixed'`), `none?`,
  `opacity?`, `visible?`, `onPick(color | null)`, `onOpacity?`, `onVisible?`, `onPreview?`.
  Swatch (opening the palette), hex, opacity % and eye in one field; leave `opacity` or
  `visible` out to hide them (opaque colours, such as a page's, leave out `opacity`).
  `onPreview` gets More Colors…' colour while it is picked, then `undefined`.
- `Select({ label?, title, value, options: [{ value, label, group? }], onChange })`: a choice
  in one grey field (a native `select`); `value` may be `'mixed'` or `undefined`.
- `Tabs({ label, tabs: [{ id, label }], chosen, choose })`: a sidebar header's text tabs, the
  chosen one in a grey pill; ← and → move between them.
