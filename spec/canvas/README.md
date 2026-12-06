# Canvas: specifications

A canvas tab is a design surface of pages and frames, where each frame is an HTML document
(decision 0035). People design on it in the editor, and AI agents design on it through the same
engine API. Every requirement here is written so that an agent can do it: a feature is first an
engine read or operation, and then what the editor shows.

| File               | Prefix           | What it covers                                                                                     |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------------------- |
| `model.md`         | `CANVAS-MODEL`   | The canvas, pages, frames, guides, assets, fonts, frame versions and the native file               |
| `elements.md`      | `CANVAS-EL`      | Parsing and writing frame HTML, element ids, the element tree and its operations and reads         |
| `components.md`    | `CANVAS-COMP`    | Components, instances, props, variants, slots, overrides, and libraries between canvas tabs        |
| `tokens.md`        | `CANVAS-TOKEN`   | Design tokens and themes                                                                           |
| `prototypes.md`    | `CANVAS-PROTO`   | Interactions, flows and the prototype player                                                       |
| `comments.md`      | `CANVAS-COMMENT` | Comment threads on elements, frames and pages                                                      |
| `links.md`         | `CANVAS-LINK`    | Data links into and out of a canvas (spec/links/links.md)                                          |
| `agents.md`        | `CANVAS-AGENT`   | What agents read and write: summaries, agent HTML, search, selectors, streaming, revisions, limits |
| `stage.md`         | `CANVAS-STAGE`   | The editor's stage: camera, tools, selection, snapping, rulers, arrange, layers, find, present     |
| `editing.md`       | `CANVAS-EDIT`    | Editing inside a frame: the frame runtime, the design panel, text, pictures, paths, clipboard      |
| `import-export.md` | `CANVAS-IO`      | The canvas in the workbook (tabs, File menu, `.uoffice`) and every import and export               |

## Conventions for every file

**The handle.** `@usual-office/core/canvas` exports `Canvas`. One handle holds one canvas tab.
`Canvas.create()` makes an empty canvas (one page, no frames). `Canvas.fromJson(json)` opens a
native file, and `canvas.toJson()` writes one. `free()` or `using` releases it.

**Operations.** Every change is an operation `{ type, … }`. `canvas.apply(op | op[], context)`
applies one operation, or an array as one atomic batch, where
`context = { author, at, ifRevision? }`:

- `author` is `{ id, kind: 'person' | 'agent', name }`. Ids are opaque strings of 1–128
  characters, and `name` is 1–100 characters. The engine stores the author with each change it
  records (a frame's `updatedBy`, a version's `savedBy`, a comment's author).
- `at` is the time in milliseconds since the epoch. The engine never reads a clock.
- `ifRevision` is optional, as `{ [frame id]: revision }`. When any named frame's revision is
  different, the whole batch is refused with `conflict` (CANVAS-AGENT-004).

A batch applies every operation or none. On success, `apply` returns
`{ reverse, changes, issues }`:

- `reverse` is the batch that undoes it, in the order to apply it.
- `changes` are change records (CANVAS-AGENT-002): what changed, by whom, and when.
- `issues` are warnings that did not refuse the batch, such as a component use naming an unknown
  component (CANVAS-AGENT-024 lists every issue code).

A refused batch changes nothing and throws `CoreError` with a `code`. These codes are shared by
several files:

| Code                | Meaning                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `not_found`         | A named object (page, frame, element, guide, asset, version, component, token, theme, interaction, comment, link, anchor) is not there |
| `duplicate_id`      | A new object's id is already used in this canvas                                                                                       |
| `invalid_value`     | A field is out of its range or the wrong shape                                                                                         |
| `invalid_structure` | The HTML would not parse back to the tree the operation makes                                                                          |
| `locked`            | The target or one of its ancestors is locked                                                                                           |
| `conflict`          | `ifRevision` did not match, or a stream is owned by someone else                                                                       |
| `too_large`         | A size or count limit would be passed                                                                                                  |
| `inline_data`       | The write adds base64 data to HTML instead of using an asset (CANVAS-AGENT-021)                                                        |
| `linked`            | The target follows a source elsewhere: a library component (CANVAS-COMP-029) or a linked element's content (CANVAS-LINK-002)           |

A file may add codes of its own. A message after the code says what was wrong.

**Identifiers.** The caller supplies the ids of everything it creates: pages, frames, guides,
assets, components, tokens, themes, interactions, comments, links, anchors and Storybook sources.
These ids are 1–64 characters of `A–Z a–z 0–9 _ -` and are unique within the canvas, with one
exception: an interaction's id is unique within its element (CANVAS-PROTO-007). Element ids and
version ids are not the caller's. The engine assigns them from a counter in each frame (`e1`,
`e2`, …; `v1`, `v2`, …), keeps them in the file, and never reuses one in that frame. This makes
replaying a batch and its reverse give the same ids.

**Field names.** An operation field that names an object is the object's kind: `page`, `frame`,
`element`, `component`, `token`, `theme`, `comment`, `asset`, `guide`, `link`, `anchor`
(`frames`, `elements` for lists). A field `id` in an operation is the id of the object it
creates. In read results an object's own id is `id`, and references to other objects use the
same plain names (`page`, `frame`, `flowStart`), never `pageId` or `frameId`.

**Numbers and units.** Lengths and positions are CSS pixels of the design (zoom is the editor's
business). Every number must be finite. Angles are degrees. Colours in engine fields are
`#rrggbb` or `#rrggbbaa`, taken in either case and read back in lowercase. Colours inside HTML
and CSS are kept as written.

**Reads.** A read is a method on the handle that returns plain JSON. A read never changes the
canvas. Reads that do not need HTML (summaries, page and frame lists) must not parse or write
HTML.

**Undo.** The editor keeps the undo stack (at most 100 steps) and applies reverse batches. One
gesture is one batch. A batch joins the step on top when it has the same join key and comes within
1,500 ms of that step's last batch, so typing, a slider or a nudge burst is one step
(CANVAS-EDIT-045 owns these rules). An agent's stream is one step (CANVAS-AGENT-019).

**Browser-only facts.** Geometry, computed styles, pixels and print need layout. A requirement
that needs them says so and names the protocol in `agents.md` or `editing.md` that supplies them.

**Out of scope here.** Live collaboration, presence, accounts, sharing, server rendering, MCP
servers and agent runners belong to the collaboration product (decision 0035). This spec gives
them engine reads and operations, and nothing more.

**Acceptance.** Each requirement ends with criteria a test can check. Engine requirements are
tested in `spec/acceptance/canvas-*.test.ts` through the Node wasm loader. Editor requirements
are tested in `spec/acceptance/canvas-*.spec.ts` in Chromium.
