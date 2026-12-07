# Canvas: what agents read and write

The engine API an agent works through: authors and change records, revisions and conflicts,
compact reads (the canvas summary, bounded HTML reads, element subtrees, the outline, search,
selectors), find and replace, streamed HTML, atomic units, guardrails, frame approval, the
design-system context, and the browser's inspection protocol. The MCP layer, agent runners,
presence, the activity feed and tool-result wording belong to the collaboration product
(decision 0035); they call what is specified here. The table at the end maps each doop agent tool
to these reads and operations.

Everything is through `@usual-office/core/canvas` (`Canvas`, README). Offsets and lengths of HTML
text are UTF-16 code units of the text they refer to, so that `text.slice(offset, offset + length)`
in JavaScript gives the span. Byte limits are UTF-8 bytes. The three HTML forms of a frame
(**source**, **agent** and **render**) are CANVAS-EL's; this file refers to them by name.

Codes this file adds to the shared ones (README):

| Code                   | Meaning                                                                  |
| ---------------------- | ------------------------------------------------------------------------ |
| `text_not_found`       | Find and replace: the text is in none of the frame's forms               |
| `text_ambiguous`       | Find and replace: the text occurs more than once                         |
| `text_supplied`        | Find and replace: the text is in what the canvas supplies, not the frame |
| `invalid_selector`     | A selector does not parse by CANVAS-AGENT-013                            |
| `unsupported_selector` | A selector parses but uses a feature CANVAS-AGENT-013 leaves out         |
| `no_stream`            | A stream operation names a frame with no open stream                     |

### CANVAS-AGENT-001: Authors and attribution

Every `apply` carries `context.author = { id, kind: 'person' | 'agent', name }` (README). The
engine copies it, whole, wherever it records who did something:

- a frame's `createdBy` (set when the frame is created) and `updatedBy` (set by every batch that
  changes the frame **directly**, CANVAS-AGENT-002), each with `createdAt` / `updatedAt` from
  `context.at`;
- a frame version's `savedBy` (CANVAS-MODEL), a comment's author (CANVAS-COMMENT), an approval's
  `by` (CANVAS-AGENT-025), a stream's `owner` (CANVAS-AGENT-016);
- every change record (CANVAS-AGENT-002).

A change the engine makes as a consequence of another operation (a token rename rewriting the
frames that name it, an instance following its component, a library pull, a data link's refresh,
the settling of a deferred rewrite at the end of a stream) is **consequential**: it is recorded with the author of
the batch that caused it and a `cause` (CANVAS-AGENT-002), and it does not change the frame's
`updatedBy` or `updatedAt`. So "who last touched this frame, and when" stays the last direct
editor, which is what an agent checks before editing someone else's frame.

`createdBy`, `createdAt`, `updatedBy` and `updatedAt` are kept in the native file. An author
outside the shape (an id of 0 or 129 characters, a name of 0 or 101, another `kind`) refuses the
batch with `invalid_value`. `at` must be a finite integer ≥ 0 (`invalid_value`).

**Acceptance:**

- Creating a frame as `{ id: 'u1', kind: 'person', name: 'Ana' }` at 1000 gives `createdBy` and
  `updatedBy` equal to that author and `createdAt = updatedAt = 1000` in `canvas.summary()`.
- An agent's later edit of that frame at 2000 changes `updatedBy` to the agent and `updatedAt` to
  2000; `createdBy` stays Ana.
- Renaming a token used by the frame, by a third author at 3000, rewrites the frame's source but
  leaves `updatedBy` and `updatedAt` as the agent's; its change record has `cause: 'token'`.
- `toJson` then `fromJson` keeps all four fields.
- An author with `kind: 'bot'` is refused with `invalid_value`, and nothing changes.

### CANVAS-AGENT-002: Change records

`apply` returns `changes`, an array of change records, one or more per object the batch changed,
in the order the operations ran. A change record is:

```ts
{
  kind: ChangeKind,
  at: number,                 // context.at
  author: Author,             // context.author
  page?: string,              // the page the object is on, or the page the record is about
  frame?: string,             // the frame, for frame and element changes and objects in a frame
  id?: string,                // the id of the object the kind names, when it is not a page or
                              // a frame: a guide, asset, component, token, theme, interaction,
                              // comment thread, version, link, anchor or Storybook source
  fields?: string[],          // for '*.changed' and 'frame.meta': the fields that changed
  elements?: {                // for 'frame.html'
    added: string[], removed: string[], changed: string[],
    renamedHtmlIds?: [{ from, to }],          // CANVAS-EL-029
  },
  size?: EditSize,            // for 'frame.html' (CANVAS-AGENT-005)
  cause?: 'token' | 'theme' | 'component' | 'library' | 'link' | 'stream' | 'restore',
  revision?: number,          // for frame kinds: the frame's revision after the batch
}
```

`ChangeKind` is exactly one of these, each emitted by the requirement named:

| Object       | Kinds                                                                                                                      | Emitted by                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| canvas       | `canvas.changed`                                                                                                           | CANVAS-IO-018                            |
| page         | `page.created`, `page.changed`, `page.moved`, `page.deleted`                                                               | CANVAS-MODEL-022                         |
| frame        | `frame.created`, `frame.deleted`, `frame.meta`, `frame.order`, `frame.restored`                                            | CANVAS-MODEL-022                         |
| frame        | `frame.html`                                                                                                               | every operation that changes a source    |
| frame        | `frame.approval`                                                                                                           | CANVAS-AGENT-025                         |
| stream       | `stream.started`, `stream.ended`                                                                                           | CANVAS-AGENT-016, -018                   |
| version      | `version.saved`, `version.dropped`                                                                                         | CANVAS-MODEL-022                         |
| guide        | `guide.created`, `guide.changed`, `guide.deleted`                                                                          | CANVAS-MODEL-022                         |
| asset, font  | `asset.created`, `asset.changed`, `asset.deleted`, `font.created`, `font.changed`, `font.deleted`                          | CANVAS-MODEL-022, CANVAS-LINK-009        |
| component    | `component.created`, `component.changed`, `component.deleted`, `component.restored`, `library.published`, `library.pulled` | CANVAS-COMP-036                          |
| token, theme | `token.created`, `token.changed`, `token.renamed`, `token.deleted`, `theme.changed`                                        | CANVAS-TOKEN-015                         |
| prototype    | `interaction.created`, `interaction.changed`, `interaction.deleted`, `flow.changed`                                        | CANVAS-PROTO-008, -009, CANVAS-MODEL-022 |
| comment      | `comment.created`, `comment.changed`, `comment.resolved`, `comment.reopened`, `comment.deleted`                            | CANVAS-COMMENT-004                       |
| link         | `link.created`, `link.changed`, `link.deleted`                                                                             | CANVAS-LINK-003, -009                    |
| anchor       | `anchor.created`, `anchor.changed`, `anchor.deleted`                                                                       | CANVAS-LINK-006                          |

Rules:

- `frame.html` is emitted once per frame per batch whose source text changed, however many
  operations touched it. `elements.added` lists ids the batch created, `elements.removed` ids it
  deleted, and `elements.changed` ids that survive and whose start tag (name or attributes) or
  direct children (child elements, text, order) changed; each list in source order of the frame
  after the batch (`removed` in source order before it), without repeats.
- `cause` says why a source changed when it was not an ordinary edit: a consequential rewrite
  (`token`, `theme`, `component`, `library`, `link`), a stream chunk (`stream`) or a version
  restore (`restore`).
- `frame.meta` lists in `fields` the frame fields that changed (`name`, `page`, `x`, `y`,
  `width`, `height`, `rotation`, `hidden`, `locked`, and any other CANVAS-MODEL frame field).
  `frame.order` is a change of the frame's place in its page's stacking order.
- An operation that changes nothing (setting a value to what it is) emits no record. A batch that
  changes nothing returns `changes: []` and does not move any revision (CANVAS-AGENT-003).
- The file that owns an operation states which kinds it emits; it uses only the kinds above.
- Records are plain JSON and contain no HTML. They are what the collaboration product builds its
  activity feed, events and presence ("is working on frame X") from.

**Acceptance:**

- Creating a frame with HTML returns one `frame.created` record (with `frame`, `page`,
  `revision: 1`) and no `frame.html` record.
- A batch of two attribute edits in one frame returns one `frame.html` record whose
  `elements.changed` lists both elements once each, in source order.
- Deleting an element with two children lists all three ids in `elements.removed` and its parent
  in `elements.changed`.
- Moving and renaming a frame in one batch returns one `frame.meta` record with
  `fields: ['name', 'x', 'y']` (in that order: the order of the frame fields in CANVAS-MODEL).
- Applying `{ name: 'A' }` to a frame already named "A" returns `changes: []`.
- No record of any batch in the acceptance suite has a field outside the shape above, or a kind
  outside the table.

### CANVAS-AGENT-003: Revisions

- Each frame has a `revision`: an integer that is 1 when the frame is created and goes up by
  exactly 1 for each successful batch that changes the frame in any way (its source, any frame
  field, its stacking place, its approval, directly or consequentially). Applying a reverse batch
  is a new batch: it moves the revision on, never back.
- The canvas has a `revision`: 0 for `Canvas.create()`, up by exactly 1 for each successful batch
  that changes anything in the canvas.
- Both are kept in the native file, so a revision read before a save is still comparable after a
  reload.
- `canvas.revision()` returns the canvas revision; a frame's revision is in `canvas.summary()`
  and `canvas.frame(id)` (CANVAS-MODEL-020).
- Comments (CANVAS-COMMENT-004), versions (CANVAS-MODEL-018) and anchors (CANVAS-LINK-006) do not
  move the frame's revision; they move the canvas's.

**Acceptance:**

- A new frame has revision 1; a batch of three edits to it makes it 2; the reverse batch makes it
  3, and its source equals the source at revision 1.
- A batch editing frames F and G moves each by 1 and the canvas by 1.
- Adding a comment on F leaves F's revision and moves the canvas's.
- Revisions survive `toJson`/`fromJson`.

### CANVAS-AGENT-004: Conflicts by revision

`context.ifRevision` is `{ [frame id]: revision }` (README). Before any operation runs, each named
frame must exist (`not_found` otherwise) and be at that revision; if any is not, the whole batch
is refused with `conflict` and the error carries `details.frames: [{ frame, revision }]`, the
current revision of each named frame that did not match. A frame not named is not checked.

This is the one optimistic-concurrency rule for every caller: an agent that read a frame (its
summary, its HTML, an outline, a selector result) passes the revision it read, and its write is
refused if anyone changed the frame since. A person's gesture in the editor passes the revision
the editor showed when the gesture began.

**Acceptance:**

- Read F at revision 4; another batch moves it to 5; a batch with `ifRevision: { F: 4 }` is
  refused with `conflict`, `details.frames = [{ frame: F, revision: 5 }]`, and nothing changes.
- The same batch with `ifRevision: { F: 5 }` applies.
- `ifRevision` naming a frame that does not exist is refused with `not_found`.

### CANVAS-AGENT-005: Edit size

Each `frame.html` record carries `size: EditSize`, computed on the frame's source text before and
after the batch:

```ts
{ before: number, after: number, prefix: number, suffix: number, kind: 'tweak' | 'rewrite' }
```

`before` and `after` are the two lengths; `prefix` is the length of their longest common prefix,
and `suffix` the length of the longest common suffix of what follows the prefix in both. The edit
is a **tweak** when `prefix + suffix ≥ 0.5 × after` and `prefix + suffix ≥ 0.5 × before`, and a
**rewrite** otherwise. A whole-document replace is classified the same way. The editor morphs a
tweak in place and may play a rewrite in from `prefix` (CANVAS-EDIT); the collaboration product
uses `kind` for its feed wording. (doop: `sharedSpan`, `server/actions.ts`.)

**Acceptance:**

- Changing one colour in a 10,000-character frame gives `kind: 'tweak'` with
  `prefix + suffix = before − (length of the old value)`.
- Replacing the whole document with an unrelated one of similar length gives `kind: 'rewrite'`.
- Replacing a 100-character document with itself plus 1,000 characters appended gives
  `prefix = 100`, `suffix = 0`, `kind: 'rewrite'`.

### CANVAS-AGENT-006: Atomic units of several batches

An agent's one tool call can need several batches whose later steps depend on reads after the
earlier ones (create a frame, read its element ids, then edit them). A **unit** makes them one:

- `canvas.beginUnit()` opens a unit; units nest (an inner unit is a savepoint).
- Batches applied inside a unit apply at once: reads see them and they return their usual
  results.
- `canvas.commitUnit()` closes the innermost unit and returns one combined result
  `{ reverse, changes, issues }`: `reverse` undoes every batch of the unit, in order; `changes`
  and `issues` are the batches' in order. Revisions moved by each batch stay moved.
- `canvas.rollbackUnit()` closes the innermost unit and applies the reverses of its batches, newest
  first, so the canvas is as it was when the unit opened, except that revisions keep counting
  (CANVAS-AGENT-003). It returns the change records of that undoing.
- `toJson()` while a unit is open is refused with `conflict` (a file is never saved half way
  through a unit). Opening a stream inside a unit is allowed; rolling back a unit that began a
  stream closes it.
- Committing or rolling back with no unit open is refused with `invalid_value`.

**Acceptance:**

- In a unit, create a frame, read its outline, set an attribute on an element found there,
  commit: the combined `reverse` applied once removes the frame.
- In a unit, apply two batches, then a third that is refused; `rollbackUnit()` leaves every frame's
  source as before the unit, and each touched frame's revision higher than before.
- A nested unit rolled back keeps the outer unit's earlier batches.
- `toJson()` inside an open unit throws `conflict`.

### CANVAS-AGENT-007: Dry run

`canvas.check(op | op[], context)` runs a batch as `apply` would and undoes it, returning
`{ ok: true, changes, issues }` or `{ ok: false, code, message, details? }`. It never changes the
canvas, its revisions or its id counters. An agent uses it to test a large write (a staged
rewrite, CANVAS-AGENT-016's note) before committing.

**Acceptance:**

- `check` of a valid batch returns the same `changes` (apart from `revision` values, which are what
  `apply` would give) and `issues` as `apply` of the same batch right after, and the canvas
  revision is unchanged by the `check`.
- `check` of a batch adding a base64 data URI returns `{ ok: false, code: 'inline_data' }`.
- The element ids `apply` gives after a `check` are the ones it would have given without it.

### CANVAS-AGENT-008: The canvas summary

`canvas.summary({ page?, approval? })` returns, without parsing or writing any HTML:

```ts
{
  revision: number,
  pages: [{ id, name, background: string | null, flowStart: string | null, frameCount }],
  frames: [{
    id, page, name, x, y, width, height, rotation, order,     // order: 0 = back of its page
    hidden, locked, standalone,
    approval: Approval | null,                                // CANVAS-AGENT-025
    createdBy, createdAt, updatedBy, updatedAt, revision,
    sourceBytes, elementCount,
    versionCount,
    stream: { owner, startedAt, lastAt, bytes } | null,       // CANVAS-AGENT-016
  }],
}
```

- Pages in canvas order; frames page by page, back to front within a page. `page` limits
  `frames` to one page (`not_found` for an unknown page); `approval` (`'draft' | 'ready_for_dev' |
'needs_review'`) limits it to frames in that state (`draft` = no approval).
- `background` and `flowStart` are the page's stored fields (CANVAS-MODEL-005, -006).
- `elementCount` comes from the frame's id side list (CANVAS-EL-005), not a parse.
- Frames on the Components page are listed like any other (CANVAS-COMP names that page).

**Acceptance:**

- A canvas of 200 frames returns a summary without the engine's HTML tokenizer running (checked
  with the engine's parse counter, CANVAS-EL-035).
- `summary({ page: 'p2' })` lists only p2's frames; `pages` still lists every page.
- `summary({ approval: 'draft' })` excludes a frame marked ready for dev.
- A frame being streamed has a non-null `stream` with the owner's author and `bytes` equal to its
  `sourceBytes`.

### CANVAS-AGENT-009: Bounded HTML reads

`canvas.readHtml(frame, { element?, inner?, form?, offset?, limit?, query?, caseSensitive?,
maxMatches? })` reads part of one form of a frame (CANVAS-EL-008 to -010's `source`, `agent` or
`render`; default `agent`; the render form without `assetUrls`). With `element`, the text read
is that element's outer HTML in that form (its inner HTML with `inner: true`): the same
characters the whole form holds for it. The whole-string reads are CANVAS-EL's `frameHtml` and
`elementHtml`.

Without `query` it returns a slice:

```ts
{ form, length, revision, offset, end, next: number | null, text }
```

`offset` defaults to 0 and is clamped to `[0, length]`; `limit` is 1–30,000 (default 20,000;
others `invalid_value`); `end = min(length, offset + limit)`, moved back by one if it would split
a surrogate pair; `next` is `end` when `end < length`, else `null`; `text` is the form's text from
`offset` to `end`.

With `query` (1–1,000 characters) it returns matches with context:

```ts
{ form, length, revision, total, matches: [{ offset, length, start, end, text }] }
```

The query is found as literal text by CANVAS-AGENT-012's matching rules (ASCII case-insensitive
unless `caseSensitive: true`), non-overlapping, left to right. `total` counts every match;
`matches` lists the first `maxMatches` (1–20, default 5). Each match's context window is
`w = max(1,000, floor(limit / matchCount))` characters (`limit` default 20,000), starting at
`max(0, offset − floor(w / 2))` and ending at `min(length, start + w)`, surrogate pairs kept
whole. No match gives `total: 0, matches: []` (not an error).

Both shapes carry `revision`, the frame's revision the text was read at, for `ifRevision`. Offsets
are into the full text read (the form, or the element's HTML), never into a folded copy. (doop:
resident `get_frame_html`, `server/resident.ts`.)

**Acceptance:**

- A 50,000-character agent form read with no options returns characters 0–20,000 and
  `next: 20000`; reading from 20,000 then 40,000 with `limit: 30000` returns the rest and
  `next: null`, and the three texts joined equal the whole form.
- `limit: 30001` is refused with `invalid_value`.
- A query found 7 times returns `total: 7` and five matches; each `text` contains the match at
  `offset − start`.
- For a frame whose text contains "İ" before a match, `form.slice(offset, offset + length)` equals
  the matched text.

### CANVAS-AGENT-010: Element subtree reads

An agent reads one element by id with reads defined elsewhere, each once: `canvas.element`
(tag, namespace, parent, children, attributes; CANVAS-EL-033), `canvas.ancestors` (its path from
`html`; CANVAS-EL-033) and `canvas.readHtml(frame, { element })` (its HTML, bounded;
CANVAS-AGENT-009). An unknown element is `not_found`. An element inside a collapsed component
instance is read as CANVAS-COMP-027 says the agent form shows it.

`canvas.elementSelector(frame, element)` returns `[data-uo-id="eN"]`, the selector that finds
the element in the agent and render forms and in the live iframe.

**Acceptance:**

- `readHtml` of a `<section>` by `element` equals the substring of the agent form between its
  start tag and the end of its end tag.
- `ancestors` of an element three levels under `<body>` lists `html`, `body` and the level
  between, with their ids.
- A 60,000-character section read with `limit: 30000` returns two slices that join to the whole.

### CANVAS-AGENT-011: The outline

`canvas.outline(frame, { root?, depth?, maxNodes? })` is a text view of a frame's element
tree, built from the tree alone (no layout, no computed style), for an agent to orient in a large
frame cheaply. It returns `{ revision, text, nodes, total, truncated }`.

`text` has one line per element, in document order, each ending with `\n`:

```
<indent><id> <<tag><attrs>><flags>[ "<text>"]
```

- `<indent>` is two spaces per level below `root` (default: the `<html>` element at level 0).
- `<attrs>` are, in this order and only when present: `id`, `class`, `role`, `name`, `type`,
  `href`, `src`, `alt`, `placeholder`, `aria-label`, `title`, then the attributes CANVAS-COMP and
  CANVAS-PROTO name as bindings and triggers. Each is written ` name="value"` with the value's
  whitespace collapsed and cut to 60 characters (57 + `…`); `asset:` URLs are kept whole.
- `<flags>` are ` hidden` and ` locked` when the element is hidden or locked (CANVAS-EL-027,
  -012), and ` (N elements)` for a collapsed line.
- `<text>` is the element's own direct text (text node children only), whitespace collapsed and
  trimmed, cut to 80 characters (77 + `…`), with `"` written as `\"`. Omitted when empty.
- Collapsed to one line, children not listed: `<head>` (its line ends
  ` (N elements)`), `<script>`, `<style>`, `<template>`, `<svg>` and `<math>` subtrees, and a
  component instance (one line with its use tag and props as CANVAS-COMP's agent form writes it).
- `depth` (1–64, default unlimited) stops descending below that level; an element whose children
  are cut by depth ends with ` (N elements)`.
- `maxNodes` is 1–2,000 (default 400). When reached, the walk stops and one last line
  `… N more elements` is written at indent 0. `nodes` is the number of element lines written,
  `total` the number of elements under the root, `truncated` whether any were left out.

**Acceptance:**

- `<button class="btn primary" data-x="1">Sign up</button>` at level 3 gives the line
  `      e12 <button class="btn primary"> "Sign up"` (with its real id).
- A frame with 1,000 elements and default options returns 400 element lines, a
  `… 600 more elements` line, `truncated: true`, `total: 1000`.
- An inline `<svg>` with 40 children is one line ending ` (40 elements)`.
- The outline of a frame is the same before and after `toJson`/`fromJson`.

### CANVAS-AGENT-012: Search

`canvas.search(query, { frames?, page?, form?, in?, caseSensitive?, maxResults? })` finds
literal text across frames.

- `query` is 1–1,000 characters. `form` is `agent` (default) or `source`. `in` is `html`
  (default) or `text`. `frames` (up to 10,000 ids) or `page` restrict the frames; by default every
  frame of the canvas, in summary order.
- **Matching.** Literal, non-overlapping, left to right. Case-insensitive matching folds only
  ASCII `A–Z` to `a–z`, compared code unit by code unit on the text itself, never on a lowercased
  copy, so every offset is into the original text. (doop: `shared/asciiSearch.ts`, which exists
  because lowercasing a copy shifted offsets after "İ".)
- `in: 'html'` searches the form's whole text. `in: 'text'` searches only text that shows or is
  read out: text nodes outside `<script>`, `<style>` and `<template>`, and the values of `alt`,
  `placeholder`, `aria-label` and `title`, each matched after decoding character references; a
  match never spans two text nodes or attributes.
- Each result is `{ frame, element: string | null, offset, length, where }`: `offset` and
  `length` are into the form's text (for `in: 'text'`, the span of raw text that decodes to the
  match, references included); `element` is the innermost element whose source span contains
  the match's start (`null` before `<html>`); `where` is `'markup'`, `'text'` or `'attr:<name>'`.
- `maxResults` is 1–1,000 (default 100). The result is
  `{ results, total, truncated, revisions: { [frame id]: revision } }` with `revisions` for every
  frame that has a result.

**Acceptance:**

- Searching "sign up" finds "Sign Up" in two frames, with offsets such that each form's
  `slice(offset, offset + length)` is "Sign Up".
- With `in: 'text'`, "Tom & Jerry" finds `Tom &amp; Jerry` with `length` 15; with `in: 'html'`
  it does not.
- A match inside `<script>` is found with `in: 'html'` (`where: 'markup'`) and not with `in: 'text'`.
- "i" does not match "İ" case-insensitively, and offsets after an "İ" are correct.

### CANVAS-AGENT-013: Selector grammar

The engine resolves CSS selectors on a frame's element tree (CANVAS-EL) without a browser. A
selector is 1–1,000 characters. The grammar, in the notation of CSS Syntax (whitespace allowed
around combinators and inside parentheses and brackets):

```
selector-list   = complex ( "," complex )*
complex         = compound ( combinator? compound )*      ; no combinator = descendant
combinator      = ">" | "+" | "~"
compound        = type-or-any? simple*                     ; at least one part
type-or-any     = ident | "*"
simple          = "#" ident | "." ident | attribute | pseudo
attribute       = "[" ident ( attr-op ( ident | string ) ( "i" | "s" )? )? "]"
attr-op         = "=" | "~=" | "|=" | "^=" | "$=" | "*="
pseudo          = ":root" | ":empty"
                | ":first-child" | ":last-child" | ":only-child"
                | ":first-of-type" | ":last-of-type" | ":only-of-type"
                | ":nth-child(" an-plus-b ")" | ":nth-last-child(" an-plus-b ")"
                | ":nth-of-type(" an-plus-b ")" | ":nth-last-of-type(" an-plus-b ")"
                | ":not(" selector-list ")" | ":is(" selector-list ")" | ":where(" selector-list ")"
an-plus-b       = "odd" | "even" | integer | [+-]? integer? "n" ( [+-] integer )?
ident, string   = as CSS Syntax, with CSS escapes (`\31 `, `\.`, `\>`) decoded
```

Matching follows Selectors Level 4 for these features:

- Type selectors and attribute names match ASCII case-insensitively on HTML elements and
  case-sensitively on SVG and MathML elements (whose names CANVAS-EL keeps case-adjusted, e.g.
  `foreignObject`). Ids, classes and attribute values match case-sensitively, except an attribute
  value with the `i` flag, which folds ASCII.
- Attribute selectors read the **source** attributes; `data-uo-id` is also matched although it is
  never stored, so `[data-uo-id="e7"]` finds element e7.
- `:empty` is true for an element with no element children and no text other than comments.
  `:root` is the `<html>` element.
- `:not`, `:is` and `:where` take complex selectors in their lists; nesting them is allowed.
- Everything else is refused with `unsupported_selector`, naming the feature: pseudo-elements
  (`::before`), state and user-action pseudo-classes (`:hover`, `:focus`, `:checked`,
  `:disabled`, `:visited`, `:link`, `:target`, …), `:has()`, `:nth-child(… of S)`, `:lang()`,
  `:dir()`, `:scope`, namespace prefixes (`|`), and the column combinator (`||`). A selector that
  does not parse is refused with `invalid_selector`.

Positional paths made by a browser (`body:nth-of-type(1) > main:nth-of-type(1) > div:nth-of-type(2)`,
`#hero > p:nth-of-type(1)`) are ordinary selectors under this grammar.

**Acceptance (each through CANVAS-AGENT-014's `select`):**

- `.card > h2 + p`, `ul li:nth-child(2n+1)`, `[href^="https:" i]`, `a:not([href])`,
  `:is(h1, h2):first-of-type`, `#a\>b` and `div:nth-last-of-type(odd)` match what Chromium's
  `querySelectorAll` matches on the same document (the suite compares on 20 fixture documents).
- `svg foreignObject` matches on an SVG with a `foreignObject`; `svg FOREIGNOBJECT` does not.
- `a:hover` is refused with `unsupported_selector` naming `:hover`; `div >` is refused with
  `invalid_selector`.
- A 1,001-character selector is refused with `invalid_value`.

### CANVAS-AGENT-014: Selector reads

- `canvas.select(frame, selector, { root?, limit? })` returns
  `{ revision, elements, total, truncated }`: the ids of the elements matching `selector` under
  `root`
  (default the whole document; the root itself can match), in document order, at most `limit`
  (1–10,000, default 1,000).
- `canvas.selectMany(frames | 'all', selector, { limit? })` returns
  `{ results: [{ frame, revision, elements }], total, truncated }` across frames, `limit`
  counting all frames' elements together.
- `canvas.matches(frame, element, selector)` returns whether that element matches.

Selectors only read. Every operation addresses elements by id (CANVAS-EL); no operation takes a
selector. An agent that wants to edit "every element matching S" reads `select`, then applies the
operations by id with `ifRevision` set to the revision `select` returned, so the edit applies to
exactly what it read or is refused with `conflict`.

**Acceptance:**

- `select(F, 'p')` on a frame with 3,000 paragraphs returns 1,000 ids, `total: 3000`,
  `truncated: true`.
- Ids from `select` applied with that `revision` succeed; after an intervening edit the same batch
  is refused with `conflict`.
- `matches(F, e5, 'body *')` is true for an element in the body.

### CANVAS-AGENT-015: Find and replace

`{ type: 'replaceText', frame, find, replace, form? }` makes one exact text replacement in a
frame, as an agent does after reading the frame as text.

- `find` is 1 to 1,000,000 characters and `replace` 0 to 1,000,000 (`too_large` beyond).
- The engine looks for `find` in the frame's forms in this order, stopping at the first form that
  has it: the form named by `form` (`agent`, the default, `source` or `render`), then the others
  in the order agent, source, render. In the first form that has it:
  - more than one occurrence refuses with `text_ambiguous` (`details.count`);
  - exactly one is replaced, and the form's whole text is written back as a whole-document write of
    that form (`setDocument`, CANVAS-EL-031): elements keep their identity by their `data-uo-id`
    (CANVAS-EL-007), and only the nodes whose text changed are re-serialized.
- If no form has it as written, the engine tries again taking an attribute value that holds `<`
  or `>` as equal to one written `&lt;` or `&gt;`, and the other way round; doop:
  `shared/attrAngles.ts`.
- Found nowhere refuses with `text_not_found`.
- Found only in the render form, where the replacement changes only what the canvas supplies
  (CANVAS-EL-009's composed blocks: the token block, the font block, component CSS), refuses with
  `text_supplied`: those change through CANVAS-TOKEN, CANVAS-MODEL or CANVAS-COMP.
- The result must leave component use tags and `<template>` tags paired as `find` had them: for
  each, `replace` must open and close as many more as `find` does, and never close, at any point
  from its start, more than `find` closed by then; otherwise `invalid_structure`. (doop:
  `unbalancedEdit`, `server/componentActions.ts`.)
- The written result is checked for inline data (CANVAS-AGENT-021) and locks (CANVAS-EL-012).
- It emits one `frame.html` record; its reverse restores the frame's source exactly.
- `canvas.countText(frame, find, { form? })` is its dry run, a read: `{ revision, count, form }`,
  `form` the first form in the same order that has `find` (with the same angle-bracket fallback)
  and `count` how many times it occurs there; `{ count: 0, form: null }` when no form has it.
  `replaceText` with the same `find` and `form` applies only when `count` is 1. An empty `find`
  is refused with `invalid_value`, one over 1,000,000 characters with `too_large`.

**Acceptance:**

- `countText` of a `find` occurring twice in the agent form gives `count: 2, form: 'agent'` and
  changes nothing; of a `find` in no form, `count: 0, form: null`.
- Replacing `#2743EE` (once in the frame) with `#e8432e` changes one start tag; every element id
  is unchanged; `elements.changed` lists that element alone.
- `find` occurring twice is refused with `text_ambiguous`, `details.count = 2`.
- A `find` copied from the render form's token block (and nowhere else) is refused with
  `text_supplied`.
- `replace` that drops a closing use tag is refused with `invalid_structure`.
- `find` containing `title="a<b"` matches source `title="a&lt;b"`.
- Applying the reverse restores the source byte for byte.

### CANVAS-AGENT-016: Streams

A stream lets an agent write a frame's document in chunks, so viewers watch it build up. Three
operations, each its own batch (one per `apply`):

- `{ type: 'beginStream', frame, chunk? }` opens a stream on the frame. It replaces the frame's
  source with `chunk` (default `''`). The frame's source before it is the stream's **base**. The
  context author becomes the stream's **owner**; `startedAt` and `lastAt` are `context.at`.
  Emits `stream.started` and `frame.html`. A frame with a stream already open is refused with
  `conflict` (the owner ends it or replaces the document first).
- `{ type: 'appendStream', frame, chunk }` appends `chunk` (1 byte to 1,000,000 bytes) to the
  source and sets `lastAt`. Emits `frame.html` with `cause: 'stream'`. No open stream: `no_stream`.
  An author other than the owner: `conflict`.
- `{ type: 'endStream', frame, chunk?, ifLastAt? }` appends `chunk` if given, settles the
  document (CANVAS-AGENT-020 and the whole-document work CANVAS-COMP and CANVAS-TOKEN do at the
  end of a write) and closes the stream. Emits `frame.html` if settling or `chunk` changed the
  source, then `stream.ended`. Only the owner may end it, except as the idle close
  (CANVAS-AGENT-018).

While a stream is open:

- The stored source is exactly the text received since `beginStream` (base removed, chunks joined
  in order). The element tree is the parse of that text as it stands (CANVAS-EL's parse of a
  document cut short: open elements are closed at the end). Every start tag received keeps its
  element id as later chunks arrive, because elements are identified by their start tag's place
  in the text; the tree's shape follows the text's parse.
- The frame's agent and render forms are built from the **display text** (CANVAS-AGENT-017), not
  the raw source.
- Checks per chunk: inline data on the chunk joined to the end of the stream so far
  (CANVAS-AGENT-021), the frame source limit (CANVAS-EL-035), and locks on the frame.
- The first non-empty chunk decides escaped-HTML repair for the whole stream (CANVAS-AGENT-023).
- An open stream is not saved: `toJson` writes the source as it stands, and a canvas opened from
  a file has no open streams.

A staged rewrite (an agent assembling a large document before anything shows) needs no engine
state: the caller collects the chunks, `check`s the whole document (CANVAS-AGENT-007) and applies
one whole-document write with `ifRevision`.

`canvas.streams()` lists open streams: `[{ frame, owner, startedAt, lastAt, bytes }]`.

**Acceptance:**

- `beginStream` with `<!doctype html><html><head><style>` then two `appendStream`s then
  `endStream` leaves the source equal to the three chunks joined.
- An element whose start tag arrived in chunk 2 has the same id after chunk 3 and after
  `endStream`.
- `appendStream` by a second author is refused with `conflict`; on a frame with no stream it is
  refused with `no_stream`.
- `beginStream` on a frame with an open stream is refused with `conflict`.
- `toJson` mid-stream, then `fromJson`, gives `canvas.streams() = []` and the partial source.

### CANVAS-AGENT-017: The stream's display text

While a stream is open, the display text is the source after these repairs, applied once each in
this order (doop: `healPartialHtml`, `server/actions.ts`):

1. If the last `<` comes after the last `>`, cut the text at that `<` (a half-written tag).
2. If there is a `<script` (ASCII case-insensitive) with no `</script` after it, cut the text at
   the last such `<script` (never run half a script).
3. If there is a `<style` with no `</style` after it, append `</style>`.
4. If there is a `<!--` with no `-->` after it, cut the text at it.

The agent and render forms (CANVAS-EL) of a streaming frame are built from the display text, so
an iframe never receives a cut-off `<script>`. Tokens and font faces are composed into the render
form mid-stream as at any time (CANVAS-TOKEN, CANVAS-MODEL); a component use tag that is not yet
closed renders as nothing until it is (CANVAS-COMP). When the stream ends the forms are built from
the source again.

**Acceptance:**

- Source `…<div cla` displays as `…`; source `…<script>let a =` displays without the script;
  source `…<style>.a{color:red` displays with `</style>` appended.
- The render form of a frame mid-stream never contains a `<script` without a matching `</script`.
- After `endStream`, the render form equals the render form of the same source written whole.

### CANVAS-AGENT-018: Stream ownership and the idle close

- Writes that change the source of a streaming frame:
  - by the owner: allowed (a find and replace, element operations), and the stream stays open;
  - by a person (`author.kind === 'person'`), or a whole-document write by anyone: allowed; the
    batch first ends the stream (as `endStream` without a chunk, settling included) and records
    `stream.ended` before its own changes;
  - by any other agent: refused with `conflict` ("owner name is streaming this frame").
- Frame field changes (move, rename, resize, lock, order) and comments are allowed for anyone and
  leave the stream open. Locking the frame does not close it, but further chunks are then refused
  with `locked`.
- Deleting the frame or restoring a version closes the stream first.
- **The idle close is the caller's job.** The engine reads no clock. The collaboration product
  (or the editor) checks `canvas.streams()` and closes a stream idle for 30 seconds (doop's
  `STREAM_IDLE_MS`) with `{ type: 'endStream', frame, ifLastAt }` under its own author: any
  author may end a stream this way, and the batch is refused with `conflict` if `lastAt` is no
  longer `ifLastAt` (a chunk arrived meanwhile). The close records `stream.ended` whose author is
  the closer.

**Acceptance:**

- A person's attribute edit on a streaming frame applies, and its `changes` start with
  `stream.ended`; `canvas.streams()` is then empty.
- Another agent's `replaceText` on the streaming frame is refused with `conflict`; its whole-document
  write succeeds and ends the stream.
- `endStream` by another author with the current `lastAt` closes the stream; with an older
  `lastAt` it is refused with `conflict`.
- Moving a streaming frame leaves `stream` non-null in the summary.

### CANVAS-AGENT-019: A stream is one undo step

- Each stream batch returns its own `reverse` (so that a unit can roll it back).
- `endStream` (and the close a person's write or a whole-document write makes) also returns
  `streamReverse`: one batch that puts the frame's source back to the stream's base. The editor
  that shows the stream replaces the undo entries of that stream's batches with this one batch, so
  undoing an agent's stream is one step, as is undoing the person's own write that followed.
- Versions around a stream are CANVAS-MODEL's (a version is saved when a stream ends). The base is
  what `streamReverse` restores whether or not a version holds it.

**Acceptance:**

- After begin, five appends and end, applying `streamReverse` restores the base source byte for
  byte.
- Applying the six earlier `reverse`s newest first gives the same source.

### CANVAS-AGENT-020: Background rewrites wait for a stream

A consequential rewrite (CANVAS-AGENT-001) of a frame that has an open stream is not applied to
it: a token or theme rename, a component change its instances follow, a library pull, a link
refresh. The engine records it on the stream and applies it, in the order recorded, when the
stream ends (by `endStream`, a take-over, or the idle close), as part of that batch, with the
rewrite's `cause` on the `frame.html` record. A token **value** change needs no rewrite (frames
name tokens, CANVAS-TOKEN) and shows at once. (doop: `pendingRenames`,
`propagation.resumeFrame`.)

**Acceptance:**

- Renaming `--brand` to `--accent` while frame F streams leaves F's source naming `--brand`; after
  `endStream`, F names `--accent` and the end batch has a `frame.html` record with
  `cause: 'token'`.
- Changing `--brand`'s value while F streams changes F's render form at once and its source not
  at all.
- Rolling back a unit that renamed the token while F streamed leaves nothing recorded on F's
  stream.

### CANVAS-AGENT-021: Inline data refusal

A batch that **adds** base64 data to any frame's HTML, or to a component template or stylesheet
(CANVAS-COMP), is refused with `inline_data`; files go in as assets (CANVAS-MODEL) and are named
`asset:<id>`. The rule is the same for people and agents and for every operation that writes HTML
text (frame creation with HTML, whole-document writes, stream chunks, find and replace, element
operations that set markup or attributes, template writes). The editor converts pasted and
imported data URIs to assets before it writes (CANVAS-EDIT, CANVAS-IO). (doop:
`server/inlineData.ts`, adapted.)

**What is checked.** The **submitted text**: for a whole-document write, the new document; for a
stream chunk, the last 4,096 characters of the stream's text so far followed by the chunk; for
any other write, the frame's source after the batch. The **held text**: what the frame already
had before the batch in every form (its source, agent form and render form, joined with `\n`);
for a stream, its base's forms; for a new frame, nothing.

**Data URIs.** Every match in the submitted text of (ASCII case-insensitive)

```
data:  [ type "/" subtype ]?  ( ";" name "=" value )*  ";base64,"  payload
type, subtype, name = [a-z0-9.+-]+          value = any characters except ; , " ' ( ) and whitespace
payload = [A-Za-z0-9+/=_-]*
```

whose whole matched text does not occur in the held text is **added**, with its mime type
(`application/octet-stream` when absent) and `floor(payloadLength × 3 / 4)` bytes.

**Base64 blocks.** Only when the submitted text is ≥ 4,096 characters. Base64 characters are
`A–Z a–z 0–9 + / - _`. A **run** is a maximal sequence of them; when a line of the run is ≥ 32
characters and is followed by a **join** and then a base64 character, the run continues after the
join. A join is one or more of: a backslash and a line break (`\` LF or `\` CR LF), a closing
quote, optional whitespace, `+`, optional whitespace and an opening quote (quotes `"`, `'` or
`` ` ``), or whitespace. The run's character count leaves the joins out. A run of fewer than 4,096
characters is ignored; so is a run lying wholly inside the payload of a data URI already counted.
For each remaining run, the **added** count is:

- 0 if the held text contains the run's text whole;
- otherwise, walking the run from its start: when the held text contains the next ≥ 256 characters
  and at most 8 such pieces have been taken, skip the longest such stretch (found by halving) and
  count a piece; otherwise add `min(256, rest)` to the count and step 256 characters. If the count
  reaches 4,096 before any piece was found, the whole run is added.

A run with an added count ≥ 4,096 is **added**, with mime `embedded/base64` and
`floor(count × 3 / 4)` bytes.

**The refusal.** If anything is added the batch is refused with `inline_data`, and the error's
`details.items` lists `{ kind, mime, bytes }` for each, `kind` being `font` (mime `font/*` or one
naming font, woff, truetype, opentype or fontobject), `svg` (`image/svg+xml`), `image`
(`image/*`), `media` (`video/*`, `audio/*`), `embedded` (`embedded/base64`) or `other`. The
message says what to do for each kind (add the file as an asset and refer to it as `asset:<id>`;
write an SVG as markup). URL-encoded SVG data URIs (`data:image/svg+xml,%3Csvg…`, no base64) are
not refused.

**Acceptance:**

- Creating a frame whose HTML holds `<img src="data:image/png;base64,iVBOR…">` is refused with
  `inline_data`, `details.items = [{ kind: 'image', mime: 'image/png', bytes: … }]`.
- A frame created by an import that already holds a base64 font face can be edited around it with
  `replaceText` without refusal; duplicating that data URI into a second place in the same frame is
  not refused (it is held), while pasting it into another frame is.
- A 5,000-character base64 string in a `<script>` written as 80-column lines joined by `" +\n "`
  is refused (`kind: 'embedded'`); a 3,000-character one is not.
- A data URI split across two stream chunks is refused on the second chunk.
- An integrity hash of 88 characters is never refused.

### CANVAS-AGENT-022: Size and parse limits

A frame's source (3,000,000 bytes), its elements (100,000), the HTML one batch writes
(16,000,000 bytes) and the HTML one batch or read parses (96,000,000 bytes, re-parses counted)
are CANVAS-EL-035's limits, and `canvas.parseCount()` is defined there. This file adds:

| Limit                            | Value                     | Refusal         |
| -------------------------------- | ------------------------- | --------------- |
| One stream chunk                 | 1,000,000 bytes           | `too_large`     |
| `replaceText` `find` / `replace` | 1,000,000 characters each | `too_large`     |
| Bounded read `limit`             | 30,000 characters         | `invalid_value` |
| Outline `maxNodes`               | 2,000                     | `invalid_value` |
| Search `query` / `maxResults`    | 1,000 characters / 1,000  | `invalid_value` |
| `select` `limit`                 | 10,000                    | `invalid_value` |
| Selector                         | 1,000 characters          | `invalid_value` |

A limit is never met by truncating: the operation is refused whole.

**Acceptance:**

- An `appendStream` of 1,000,001 bytes is refused with `too_large`; 1,000,000 applies.
- `replaceText` with a `find` of 1,000,001 characters is refused with `too_large`.

### CANVAS-AGENT-023: Escaped HTML repair

Agents sometimes send markup escaped (`&lt;div&gt;`). A payload is **wholly escaped** when it
contains no `<` and matches `&(?:lt|#0*60|#[xX]0*3[cC]);[/!a-zA-Z]`. Such a payload is decoded one
level before it is written: `&lt;` (and `&#60;`, `&#x3c;` with any leading zeros, either case of
`x` and hex digits) to `<`, the same for `>` (`gt`, 62, 3e), `"` (`quot`, 34, 22), `'` (`apos`, 39,
27), and last `&` (`amp`, 38, 26). Prose such as "widths under &lt; 600px" is not wholly escaped
(no letter, `/` or `!` right after the entity).

It applies to: frame creation with HTML, whole-document writes, and streams, where the first
non-empty chunk decides for every chunk of that stream. It does not apply to find and replace or
element operations, whose text may legitimately hold entities. A repaired write succeeds and adds
the issue `escaped_html_repaired` (CANVAS-AGENT-024). (doop: `server/escapedHtml.ts`.)

**Acceptance:**

- Creating a frame with `&lt;!doctype html&gt;&lt;p&gt;Hi&lt;/p&gt;` stores
  `<!doctype html><p>Hi</p>` and returns `escaped_html_repaired`.
- A document with real tags and an escaped code sample is stored as sent, with no issue.
- A stream whose first chunk is escaped decodes a later chunk containing `&lt;/section&gt;`; a
  stream whose first chunk is raw stores a later `&lt;` as sent.

### CANVAS-AGENT-024: Write diagnostics

`apply` returns `issues`, warnings that did not refuse the batch:
`[{ code, message, frame?, element?, id? }]`, in the order found, `id` being the object the issue
is about. Issues hold no HTML. The collaboration product turns them into the notes an agent reads
after a write. This is the index of every issue code:

| Code                                                                                                                                                                                                                                                                                           | When                                                                                                         | Defined in            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------- |
| `escaped_html_repaired`                                                                                                                                                                                                                                                                        | The write was decoded                                                                                        | CANVAS-AGENT-023      |
| `element_id_dropped`                                                                                                                                                                                                                                                                           | A written `data-uo-id` names no element of the replaced region, or names one twice; the element got a new id | CANVAS-EL-007, -020   |
| `element_ids_assigned`                                                                                                                                                                                                                                                                         | A `setDocument` with no `data-uo-id` gave elements new ids; the message says how many                        | CANVAS-EL-007         |
| `supplied_block`                                                                                                                                                                                                                                                                               | A write held a block the render form composes; it was removed                                                | CANVAS-EL-011         |
| `asset_missing`                                                                                                                                                                                                                                                                                | The HTML names `asset:<id>` for an asset the canvas does not have                                            | here                  |
| `hardcoded_token_value`                                                                                                                                                                                                                                                                        | A colour literal in the written HTML equals a colour token's value (`id` = the token); at most 10 per batch  | here                  |
| `comment_anchor_lost`                                                                                                                                                                                                                                                                          | The batch removed an element a comment is anchored to (`id` = the thread)                                    | CANVAS-COMMENT-003    |
| `unknown_component`, `deleted_component`, `unknown_prop`, `invalid_prop_value`, `nesting_cycle`, `too_deep`, `empty_template`, `ignored_attribute`, `unclosed_use`, `library_ambiguous`, `css_not_kept`, `css_unmatched`, `css_not_read`, `binding_carried`, `prop_unbound`, `theme_not_added` | Components                                                                                                   | CANVAS-COMP-026       |
| `unknown_token`                                                                                                                                                                                                                                                                                | A `var()` names no token of the tab, nor a property the frame declares                                       | CANVAS-TOKEN-015      |
| `missing_target`                                                                                                                                                                                                                                                                               | An interaction targets no frame of the tab                                                                   | CANVAS-PROTO-010      |
| `unknown_link`, `linked_content_kept`                                                                                                                                                                                                                                                          | Data links                                                                                                   | CANVAS-LINK-001, -002 |

**Acceptance:**

- Writing `<p data-uo-id="e999">` into a frame without e999 applies, gives the `<p>` a new id,
  and returns `element_id_dropped`.
- A write using `#2743ee` where the token `--blue` is `#2743EE` returns `hardcoded_token_value`
  with `id` the id of `--blue` (colours compared in lowercase).
- Deleting a commented element returns `comment_anchor_lost` naming the comment.

### CANVAS-AGENT-025: Frame approval

A frame's approval is a person's sign-off that its design is ready to build:

```ts
Approval = {
  status: 'ready_for_dev' | 'needs_review',
  by: Author, // the person who approved
  via: Author | null, // the agent that set it for them, if one did
  at: number,
  revision: number, // the frame revision the person reviewed
};
```

No approval (`null`) is **draft**.

- `{ type: 'setApproval', frame, status: 'ready_for_dev' | 'draft', revision, onBehalfOf? }`.
  `revision` is the revision the person reviewed: a different current revision is refused with
  `conflict`. When `context.author.kind` is `person`, `by` is that author and `via` is null, and
  `onBehalfOf` must be absent. When it is `agent`, `onBehalfOf` (a person `Author`) is required
  (`invalid_value` without it) and becomes `by`, with the agent as `via`. `ready_for_dev` sets the
  approval (`at` = `context.at`); `draft` removes it. A frame with an open stream is refused with
  `conflict`, and a locked frame with `locked` (CANVAS-MODEL-010). Emits `frame.approval`.
- `{ type: 'restoreApproval', frame, approval: Approval | null }` sets the stored approval
  exactly; reverse batches use it to put an approval back.
- **When it drops.** In any batch that changes the frame's source text or its `width` or `height`
  **directly**, a `ready_for_dev` approval becomes `needs_review`, keeping `by`, `via`, `at` and
  `revision`. This includes a whole-document write, a stream, find and replace, element
  operations, and restoring a version (a version's approval is not restored).
- **What does not drop it:** renaming, moving, rotating, changing page or stacking order, hiding,
  locking, writes that leave the source and size unchanged, comments, and consequential rewrites
  (a token or theme rename, an instance following its component, a library pull, a link
  refresh).
- A duplicated frame or page starts as draft (CANVAS-MODEL-004, -012).
- `needs_review` stays until a person approves again (`ready_for_dev`) or moves it to draft.
- The reverse of a batch that dropped an approval restores it (`restoreApproval`).
- Approval is kept in the native file; `summary({ approval })` filters by it.

**Acceptance:**

- A person approves F at revision 7: `approval = { status: 'ready_for_dev', by: person, via: null,
at, revision: 7 }`, and F's revision becomes 8.
- An agent approves with `onBehalfOf: Ana`: `by` is Ana and `via` is the agent; without
  `onBehalfOf` it is refused with `invalid_value`.
- `setApproval` with `revision: 6` when F is at 7 is refused with `conflict`.
- An attribute edit moves it to `needs_review`; a rename, a move and a token rename do not.
- Undoing that attribute edit restores `ready_for_dev`.

### CANVAS-AGENT-026: The design-system context

`canvas.designContext({ tokenTypes?, tokenNames?, componentQuery? })` returns, in one read, what an
agent needs before it designs:

```ts
{
  tokens: Token[],          // CANVAS-TOKEN's token shape, every theme's values included
  themes: Theme[],          // CANVAS-TOKEN, in order
  components: CatalogEntry[], // CANVAS-COMP-027's `components()` entries
  libraries: LibraryUpdate[], // CANVAS-COMP-030's `libraryUpdates()` entries
  fonts: {
    custom: [{ family, weight, style, asset }],     // font assets (CANVAS-MODEL-017 `fonts()`)
    other: string[],                                // families the frames name that the canvas
                                                    // has no face for (`fontFamilies()`)
  },
  sharedStyle: { frames, colours: [{ value, frames }], fonts: [{ family, frames }] } | null,
}
```

- `tokenTypes` (an array of CANVAS-TOKEN's types) and `tokenNames` (a glob on the full name,
  ASCII case-insensitive, `*` matching any run of characters) filter `tokens`; `componentQuery`
  keeps components whose name or description contains it (ASCII case-insensitive). The exports
  of tokens as CSS, Tailwind or markdown are CANVAS-TOKEN's reads.
- `sharedStyle` (doop: `server/existingStyle.ts`) reads authored CSS (`<style>` text and `style`
  attributes) of every frame not on the Components page; it is `null` when fewer than 2 such
  frames exist. `colours`: hex colours (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, any case),
  normalized to lowercase 6 or 8 digits, counted once per frame, kept when in ≥ 2 frames, the 8
  with most frames (ties by first appearance in summary order). `fonts`: the first family of each
  `font-family` declaration, quotes removed, skipping `var(…)` and the generic families (`serif`,
  `sans-serif`, `monospace`, `cursive`, `fantasy`, `system-ui`, `ui-sans-serif`, `ui-serif`,
  `ui-monospace`, `inherit`, `initial`, `unset`, `-apple-system`, `blinkmacsystemfont`, ASCII
  case-insensitive), the 4 with most frames, kept when in ≥ 2.
- This read may parse frames (for `sharedStyle` and component usage counts); it counts against the
  parse budget (CANVAS-EL-035).

**Acceptance:**

- A canvas with 12 tokens, 2 themes and 5 components returns all of them; `tokenNames: '--color-*'`
  keeps only colour-named tokens.
- Three frames using `#FFF`, `#ffffff` and `#0177d3` (the last in one frame) give
  `colours = [{ value: '#ffffff', frames: 2 }]` when two of them use white.
- A canvas with one frame gives `sharedStyle: null`.

### CANVAS-AGENT-027: Frame asset references

`canvas.frameAssets(frame)` returns
`{ revision, refs: [{ asset, element, where, missing }] }`: every `asset:<id>` the frame's
source names, in the places CANVAS-EL-009 lists, where `where` is `'attr:<name>'` or `'css'` and
`missing` says the canvas has no such asset. The collaboration product joins these with image descriptions it keeps (out of scope
here).

**Acceptance:**

- A frame with `<img src="asset:a1">` and `background: url(asset:a2)` in a `<style>` returns both,
  the second with `where: 'css'` and the `<style>` element's id.
- A reference to a deleted asset has `missing: true`.

### CANVAS-AGENT-028: The browser inspection protocol

Geometry, computed styles and layout problems need layout. They are answered by the frame runtime
(CANVAS-EDIT) in the frame's iframe when the frame is on the stage, or by an off-screen iframe the
editor makes for it: `sandbox="allow-scripts"`, viewport the frame's width × height in design
pixels, loaded with the render form (CANVAS-EL), fonts loaded and animations finished before
measuring. Elements are identified by the `data-uo-id` the render form puts on every element; an
element a script made has none and is reported with `id: null`. The editor exposes these
to its callers (the collaboration product through the app) as asynchronous functions; each result
carries the frame `revision` it measured. (doop: `inspectFrame`, `server/screenshot.ts`, adapted
to run in the client.)

**`inspect(frame, { elements?, selectors? })`** returns:

```ts
{
  revision,
  document: { title, width, height, sourceBytes },
  design: { colors, backgrounds, fonts, fontSizes, radii, shadows, cssVariables },
  elements: [{
    id: string | null, selector, matched?, tag, role?, text?,
    rect: { x, y, width, height },
    style: { color, background, fontFamily, fontSize, fontWeight },
  }],
  unmatched?: [{ selector, reason: 'no visible match' | 'invalid selector' }],
  problems: [{ type: 'off-frame' | 'clipped' | 'overlap', element, selector,
               other?: { element, selector }, text?, rect, detail }],
  problemCount,
}
```

- **Visible** means `display` is not `none`, `visibility` is not `hidden`, opacity > 0, and the
  box is more than 1 px each way. Rects are design pixels from the frame's top-left, rounded.
- `design` samples the first 500 visible elements' computed styles: the most frequent text colours
  (10), background colours (10, transparent left out), font families (8), font sizes (10), border
  radii other than `0px` (8) and box shadows other than `none` (6), each most frequent first; and
  up to 40 custom properties on the root with values of at most 160 characters.
- Without `elementIds` or `selectors`, `elements` is an outline of at most 64 visible elements
  ordered by their top edge, taken in this priority: up to 18 landmarks (`header nav main section
article aside footer`), 16 headings, 16 controls (`button a input textarea select form` and any
  element with a `role`), 14 of `p img ul ol table`, then any visible element. With `elements`
  (up to 200) or `selectors` (up to 20, each up to 20 visible matches, matched by the browser),
  those elements replace the outline. `selector` is `[data-uo-id="eN"]`, or for a script-made
  element `#id` or a `body > tag:nth-of-type(n) > …` path of at most 7 steps. `text` is the
  visible text (or an image's alt), whitespace collapsed, at most 180 characters.
- `problems` (at most 30 listed; `problemCount` counts all), checked among **leaves** (visible
  elements with their own text, and `img svg button input textarea select video`), each leaf's
  box first cut by every ancestor that clips overflow:
  - `off-frame`: a leaf past the left or right edge (one problem each, `detail` "Npx past the left
    edge" and/or "Npx past the right edge"); leaves past the bottom give one problem, led by the
    highest of them: "content runs Npx below the frame's Hpx height (k elements, from this one
    down)".
  - `clipped`: an element whose overflow is clipped (not `visible`, not `auto` or `scroll`) cuts
    off a text leaf inside it or its own text by more than 1 px; `detail` "text cut off with an
    ellipsis" when `text-overflow` is `ellipsis`, else "text cut off by the box (overflow)".
  - `overlap`: two leaves, neither inside the other, whose line boxes (each `getClientRects` box,
    cut by clipping) overlap by more than 4 × 4 px, checked among the first 400 leaves; `detail`
    "overlaps <tag> "<text ≤40>" by W×Hpx".
- `geometry(frame, elements)` (up to 1,000 ids) returns `[{ id, rect, lineRects, rotation }]`
  for each element that is rendered (`null` for one that is not), and
  `computed(frame, element, properties)` (up to 50 property names) returns their computed
  values. The frame runtime answers these with `uo:inspect-frame`, `uo:locate` and `uo:computed`
  (CANVAS-EDIT-003).

**Acceptance (Chromium):**

- A fixture with a heading pushed 40 px past the right edge reports one `off-frame` problem with
  that heading's `element` and "40px past the right edge".
- A fixture whose last section ends 300 px below the frame reports one bottom problem naming its
  first leaf.
- Two absolutely positioned labels overlapping by 20 × 10 px report one `overlap`; a 3 × 3 px
  touch reports none.
- `inspect` with `selectors: ['.card']` on 30 cards returns 20 elements and no outline.
- Every reported element id of a source element equals the engine's id for it.

### CANVAS-AGENT-029: Measuring content for fit

`measureContent(frame, axes)` (`axes`: `height`, `width` or `both`) is answered by an off-screen
iframe as in CANVAS-AGENT-028 and returns `{ revision, width?, height? }` or
`{ revision, refused: reason }`. The caller applies the size as an ordinary frame field change
(CANVAS-MODEL). (doop: `server/frameFit.ts`, `measureContent` in `server/screenshot.ts`.)

- **Extent.** The furthest point painted: the root element's own box, plus every visible element
  that is positioned or overflows its parent, text running past its element, and absolutely
  positioned `::before` / `::after`, each cut on the axes a clipping ancestor clips. Invisible
  elements and `position: fixed` elements are left out. At most 20,000 elements are walked.
- **height**: measured at the frame's width. The root's and body's heights that follow the
  viewport (`vh`, `%`, set by a script) are released while measuring; heights the design fixes
  stay. The viewport height is adjusted until the content height and the viewport agree, at most 9
  measures. If the content grows with the viewport faster than 0.6 px per px at the fitted height
  (a `100vh` hero with more below), it is refused with `outgrows`. The height is at most 16,384
  px.
- **width**: hugs: the root measured at `width: fit-content` (never wider than the current width;
  held at the left in a right-to-left document). For a component, a card or a badge, not a screen.
- **both**: hugs the width, fits the height at it, and repeats until the two agree (within the 9
  measures).
- Each fitted axis is checked again on a fresh load at the result size; any remaining document
  overflow refuses with `overflow`.

**Acceptance (Chromium):**

- A 390-px-wide frame whose content is 1,210 px tall measures `height: 1210`.
- A card 280 px wide inside a 480 px frame measures `width: 280` with `axes: 'width'`.
- A `min-height: 100vh` hero followed by 600 px of content is refused with `outgrows`.

### CANVAS-AGENT-030: What an agent's tool call is, in engine terms

The collaboration product's tools are compositions of the reads and operations above. These
rules hold for every caller:

- One tool call that writes is one unit (CANVAS-AGENT-006): if any step is refused, the unit is
  rolled back and the agent hears the refusal's `code` and message.
- A write after a read passes `ifRevision` with the revisions read.
- A write's answer is built from `changes` (what changed and the new revisions) and `issues`; the
  answer never needs to re-read the frame's HTML.
- `locked` frames and elements refuse agents as they refuse people (README).
- An operation that cannot be read (a field missing or of the wrong type) is refused with
  `invalid_value` whose message names the operation, the reason, and the shape the operation
  takes: its TypeScript type, then the declarations of the element types that type names
  (`CanvasElementRef`, `CanvasPlace`, …). `details.expected` holds the same shape.

**Acceptance:**

- `{ type: 'setText', frame: 'f1', element: 'e3', text: 'x' }` is refused with `invalid_value`,
  a message naming `index`, and `details.expected` the shape of `setText`.
- The acceptance suite's "agent session" script (summary → designContext → create frame → stream
  four chunks → outline → select → replaceText with `ifRevision` → setApproval with
  `onBehalfOf`) runs with only the reads and operations in this file and CANVAS-MODEL, CANVAS-EL,
  and its final `summary()` matches the recorded fixture.

## doop tools mapped to the engine

| doop tool                                                                                                                         | Our engine read or operation                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_guide`                                                                                                                       | out (closed product: agent instructions)                                                                                                                             |
| `search_inspiration`                                                                                                              | out (server)                                                                                                                                                         |
| `list_canvases`                                                                                                                   | the workbook's tab list (spec/docs/workbooks.md); accounts and workspaces out (closed product)                                                                       |
| `get_profile`                                                                                                                     | out (closed product)                                                                                                                                                 |
| `create_canvas`                                                                                                                   | adding a canvas tab (CANVAS-IO)                                                                                                                                      |
| `update_canvas`                                                                                                                   | renaming the canvas tab (CANVAS-IO)                                                                                                                                  |
| `get_canvas`                                                                                                                      | `canvas.summary()` (CANVAS-AGENT-008) + `canvas.designContext()` (026)                                                                                               |
| `list_guidelines`, `get_guidelines`, `set_guidelines`                                                                             | out (no guidelines, decision)                                                                                                                                        |
| `get_tokens`                                                                                                                      | `canvas.designContext()` (026); token exports (CANVAS-TOKEN)                                                                                                         |
| `create_tokens`, `set_tokens`, `set_token_themes`                                                                                 | token and theme operations (CANVAS-TOKEN)                                                                                                                            |
| `get_reference`                                                                                                                   | out (memory, decision)                                                                                                                                               |
| `save_decision`                                                                                                                   | out (decisions, decision)                                                                                                                                            |
| `set_status`                                                                                                                      | out (closed product: presence and tasks); built from change records (002)                                                                                            |
| `get_comments`                                                                                                                    | comment reads (CANVAS-COMMENT)                                                                                                                                       |
| `reply_to_comment`, `resolve_comment`                                                                                             | comment operations (CANVAS-COMMENT)                                                                                                                                  |
| `get_feedback`                                                                                                                    | out (closed product)                                                                                                                                                 |
| `take_repo_cards`, `read_repo_files`, `finish_repo_card`                                                                          | out (server: GitHub import)                                                                                                                                          |
| `report_issue`, `share_feedback`                                                                                                  | out (closed product)                                                                                                                                                 |
| `create_webhook`, `list_webhooks`, `test_webhook`, `delete_webhook`                                                               | out (server); events are built from change records (002)                                                                                                             |
| `set_canvas_pages`                                                                                                                | page rename, move and delete operations in one batch (CANVAS-MODEL)                                                                                                  |
| `create_canvas_page`                                                                                                              | page creation (CANVAS-MODEL)                                                                                                                                         |
| `set_page_background`                                                                                                             | page background operation (CANVAS-MODEL)                                                                                                                             |
| `get_prototype`                                                                                                                   | prototype reads (CANVAS-PROTO)                                                                                                                                       |
| `set_prototype_start`                                                                                                             | `setFlowStart` (CANVAS-PROTO-009)                                                                                                                                    |
| `create_frame`                                                                                                                    | frame creation (CANVAS-MODEL), with `fit_to_content` as `measureContent` (029) + a size change                                                                       |
| `get_frame`                                                                                                                       | `canvas.summary()` frame entry (008) + `canvas.readHtml()` in the agent or render form (009) + `canvas.instances()` (CANVAS-COMP-027) + `canvas.frameAssets()` (027) |
| `set_frame_html`                                                                                                                  | whole-document write (CANVAS-EL) with `ifRevision` (004)                                                                                                             |
| `append_frame_html`                                                                                                               | `beginStream`, `appendStream`, `endStream` (016–020)                                                                                                                 |
| `edit_frame_html`                                                                                                                 | `replaceText` (015)                                                                                                                                                  |
| `update_frame`                                                                                                                    | frame field operations (CANVAS-MODEL); `fit_to_content` via `measureContent` (029)                                                                                   |
| `set_frame_approval`                                                                                                              | `setApproval` with `onBehalfOf` (025)                                                                                                                                |
| `list_frame_versions`, `restore_frame_version`                                                                                    | version reads and restore (CANVAS-MODEL)                                                                                                                             |
| `delete_frame`                                                                                                                    | frame deletion (CANVAS-MODEL)                                                                                                                                        |
| `get_frame_screenshot`                                                                                                            | PNG export in the browser (CANVAS-IO)                                                                                                                                |
| `inspect_frame`                                                                                                                   | `inspect()` (028)                                                                                                                                                    |
| `export_frame`                                                                                                                    | PNG, JPG and PDF export (CANVAS-IO); public image URLs out (server)                                                                                                  |
| `export_layer`                                                                                                                    | element export (CANVAS-IO); public image URLs out (server)                                                                                                           |
| `upload_asset`                                                                                                                    | adding an asset from bytes (CANVAS-MODEL); fetching a URL out (closed product)                                                                                       |
| `upload_font`                                                                                                                     | adding a font file as an asset (CANVAS-MODEL)                                                                                                                        |
| `generate_image`                                                                                                                  | out (server); the result is added as an asset (CANVAS-MODEL)                                                                                                         |
| `search_images`, `list_backgrounds`, `search_icons`, `search_logos`                                                               | out (server)                                                                                                                                                         |
| `view_website`, `import_webpage`                                                                                                  | out (server, decision)                                                                                                                                               |
| `list_linear_issues`, `get_linear_issue`                                                                                          | out (closed product)                                                                                                                                                 |
| `list_storybook_components`, `import_storybook`, `sync_storybook`                                                                 | local `storybook-static` import and sync (CANVAS-IO, CANVAS-COMP); a published Storybook URL out (server)                                                            |
| `list_components`, `get_component`                                                                                                | catalog and component reads (CANVAS-COMP); also `designContext()` (026)                                                                                              |
| `create_component`, `create_components`, `update_component`, `delete_component`, `restore_component`, `restore_component_version` | component operations (CANVAS-COMP)                                                                                                                                   |
| `insert_instance`, `update_instances`                                                                                             | instance operations (CANVAS-COMP)                                                                                                                                    |
| `import_component`, `sync_component`, `publish_library`, `update_library_everywhere`                                              | library operations between tabs of one workbook, one-time copy from another workbook (CANVAS-COMP)                                                                   |
| `get_component_preview`                                                                                                           | component preview render in the browser (CANVAS-COMP, CANVAS-IO)                                                                                                     |
| resident `get_frame_html`                                                                                                         | `canvas.readHtml()` with `offset`/`limit` or `query` (009)                                                                                                           |
| resident `begin_frame_rewrite`, `append_frame_rewrite`, `commit_frame_rewrite`                                                    | caller-side draft, `canvas.check()` (007), one whole-document write with `ifRevision` (016 note)                                                                     |
| resident `screenshot_frame`, `screenshot_component`                                                                               | PNG export in the browser (CANVAS-IO, CANVAS-COMP)                                                                                                                   |
| `/api/v1` `GET`/`PUT /frames/:id/html`, `POST /canvases/:id/frames`                                                               | `canvas.readHtml()` (009); whole-document write with `ifRevision` as the ETag (004); frame creation (CANVAS-MODEL). The HTTP API itself is out (server)              |
