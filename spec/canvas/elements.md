# Canvas: frame HTML and its elements

A frame's design is one HTML document, its **source**. The engine (`crates/canvas`, crate
`usual-canvas`) parses the source into an element tree, gives every element a stable id, and
edits the tree with the operations below. Each operation writes only the bytes it changes and
returns an exact reverse. This file covers parsing, element ids, the three forms of a frame's
HTML, the element operations and reads, and the limits. Search, selectors, streaming and bounded
reads are in CANVAS-AGENT. The frame itself (page, position, size, frame lock, versions) is
CANVAS-MODEL's.

Everything is through `@usual-office/core/canvas` with the conventions of the README: operations
go through `canvas.apply(op | op[], context)`, and a refused batch changes nothing and throws
`CoreError`. Every element operation names `frame` (a frame id of the canvas; `not_found`
otherwise). An element is named by its element id (`element`, or `elements` for a list). An id
that is not an element of that frame is refused with `not_found`, and the message names it.
A **place** is `{ element, place }`, where `place` is one of `before` and `after` (as a sibling
of `element`), or `first` and `last` (as its first or last child). Within one batch,
`{ new: n }` may stand wherever an element id is expected. It names the element the batch
created `n`-th (from 0), counting in operation order and then in tree order. So a batch can
wrap elements and then style the wrapper. Reverse batches always name ids.

### CANVAS-EL-001: The element tree

The tree has the node kinds of the DOM: one document node, at most one doctype, elements, text
and comments. Each element has a namespace (`html`, `svg` or `mathml`), a local name, and its
attributes in source order (name, value, and for foreign attributes their prefix). A `template`
element's contents are a fragment that belongs to it; in every read and walk they come in place
of its children. Text nodes hold decoded text: `&amp;` in the source is `&` in the tree.

The engine parses a frame when an operation or read first needs its tree, and keeps the tree.
Reads that need no HTML (CANVAS-MODEL summaries, page and frame lists) never parse.

Every node keeps its **source span**: the byte range of its start tag and end tag (elements), or
of its text or comment, in the source. A node the parser made without a token of its own (an
implied `html`, `head`, `body`, `tbody`, `tr` or `colgroup`, a formatting element copied by the
adoption agency algorithm or by reconstructing the active formatting elements) has no start tag
span and is called **implied**. An element whose end tag was left out has no end tag span.

**Acceptance:**

- For each document of the parity corpus (CANVAS-EL-004), `canvas.elementTree(frame)` lists the
  same elements, in the same order, with the same namespaces, names and attributes, as
  Chromium's `DOMParser` makes from the same text with `text/html`.
- `canvas.childNodes(frame, id)` returns `a & b` for a `p` whose source is `<p>a &amp; b</p>`.
- Creating a canvas, adding frames and calling `canvas.frames()` does not run the HTML parser
  (checked by a parse counter exposed to tests).

### CANVAS-EL-002: The tokenizer

The engine tokenizes by the WHATWG HTML standard's tokenization section, every state:

- data, RCDATA, RAWTEXT, script data (with its escaped and double-escaped states), PLAINTEXT;
- tag open, end tag open, tag name, and the RCDATA, RAWTEXT and script data less-than, end tag
  open and end tag name states;
- before/after attribute name, attribute name, the three attribute value states, after
  attribute value (quoted), self-closing start tag;
- bogus comment, markup declaration open, the comment states (start, start dash, comment,
  less-than sign and its bang states, end dash, end, end bang), CDATA section and its bracket
  and end states (in foreign content only);
- the doctype states, including public and system identifiers, quoted in either quote and
  bogus;
- character references: named (the standard's full table of 2,231 names, with the rule for
  references without a semicolon inside attribute values), decimal and hexadecimal (with the
  standard's replacements for 0x00, surrogates, values past 0x10FFFF and the 0x80–0x9F table).

Input preprocessing turns CR LF and lone CR into LF for the tree; spans point into the original
bytes, CRs included. NULL is handled as the standard says per state. A parse error never
refuses anything: the standard's recovery is the behaviour. The tree builder switches the
tokenizer state for `title`, `textarea`, `style`, `xmp`, `iframe`, `noembed`, `noframes`,
`noscript` (CANVAS-EL-003), `script` and `plaintext`. The tokenizer and tree builder share one
pass and keep no recursion.

**Acceptance:**

- The html5lib-tests tokenizer suite passes, except for the tests of input-stream encoding.
- `<a title="x&ampy">` gives the attribute value `x&ampy`; `x&amp;y` in text gives `x&y`;
  `&#x80;` gives `€`.
- A source with CR LF line ends parses to text with LF, and its unedited source form keeps
  every CR (CANVAS-EL-008).

### CANVAS-EL-003: Tree construction

The tree is built by the standard's tree construction rules, all of them:

- every insertion mode, from initial to after after frameset, including in table text, in
  caption, in column group, in table body, in row, in cell, in select, in select in table and
  in template, with the stack of template insertion modes;
- the stack of open elements, the list of active formatting elements with its Noah's Ark
  clause, the adoption agency algorithm (outer loop 8, inner loop 3), reconstructing the active
  formatting elements, foster parenting, the head and form element pointers and the
  frameset-ok flag;
- the quirks, limited-quirks and no-quirks modes from the doctype, with the standard's lists of
  public and system identifiers;
- foreign content: SVG and MathML insertion, the SVG tag-name and attribute-name case tables
  (`foreignObject`, `viewBox`, …), MathML attribute adjustment, foreign attributes (`xlink:`,
  `xml:`, `xmlns`), HTML integration points and MathML text integration points, and the
  breakout start tags.

The scripting flag is on, as in the frame's iframe, so `noscript` is raw text. The `select`
rules are the standard's current ones, as Chromium ships them (customizable `select`). The
**fragment parsing algorithm** is used wherever an operation parses HTML in the context of an
element (CANVAS-EL-018 to CANVAS-EL-020).

**Acceptance:**

- The html5lib-tests tree-construction suite passes with scripting on, except tests marked as
  needing `document.write`.
- `<table><tr><td>a</table>` gives `table > tbody > tr > td`, with `tbody` and `tr` implied.
- `<p><b>x<p>y` gives two `p` elements, each with a `b`; the second `b` is implied.
- `<svg><foreignobject><div>a</div></foreignobject></svg>` gives an SVG element named
  `foreignObject` holding an HTML `div`.

### CANVAS-EL-004: Where the parser simplifies

The parser differs from the standard only here:

1. The source is Unicode text. There is no byte decoding or encoding sniffing, and
   `<meta charset>` changes nothing.
2. Scripts never run while parsing. Nodes a script makes, including by `document.write`, are
   script-made DOM: they are never in the tree and never stored (CANVAS-EDIT).
3. Chromium's depth rule is followed: when the stack of open elements holds more than 512
   elements, a new node is inserted into the parent of the node it would have gone into. This
   keeps the tree equal to the browser's at any depth.

A **parity corpus** of at least 300 documents is kept in `spec/acceptance/fixtures/canvas-parse/`:
the html5lib cases above, every example in this spec, designs written by agents, misnested
formatting, tables with stray content, foreign content, templates, and documents past depth 512.

**Acceptance:**

- For every corpus document, the engine's tree equals Chromium's `DOMParser` tree, compared
  node by node (kind, namespace, name, attributes, text).
- A document 600 elements deep parses without stack overflow and matches Chromium.

### CANVAS-EL-005: Element ids

Every element of the tree, implied ones included, has an id `e<n>`, where `<n>` is a decimal
integer from 1 to 4,294,967,295 with no leading zeros. The ids come from two halves:

- The counter half, `e1`–`e2147483647`. Each frame keeps a counter `nextElementId`, which
  starts at 1. An element a batch with no change ID (CHANGE-ENV-001) makes takes the counter's
  value, and the counter goes up by one. The counter never reaches `e2147483648`: a write that would take
  it there is refused (`too_large`).
- The change half, `e2147483648`–`e4294967295`. An element a batch applied as part of a change
  makes takes an id worked out from the change's ID and the frame's (CHANGE-ID-001), the same on
  every copy that applies the change. The counter does not move.

An id is issued in a frame when it is below the counter or in the change half. Only issued ids
are accepted where ids are stored or restored. An id in the counter half is never given to a
different element of that frame, even after its element is removed. An id in the change half
is not given to an element while another element has it; after its element is removed, a later
change may give it again, by a chance of about one in two billion for each id that change makes.
Only the restoring operations below give an id back on purpose, and only to the element that had
it.

The frame stores its ids in the native file (CANVAS-MODEL) as two fields:

- `elementIds`: the ids of the tree's elements in tree order, written as runs
  `[[start, count], …]`, where a run is the ids `e<start>` to `e<start + count − 1>` (the ids one
  change makes in a frame are consecutive, one run);
- `nextElementId`: the counter.

So a fresh 40-element frame stores `[[1, 40]]` and `41`. When a file is opened, the side list
must have exactly one id per element of the parsed tree, with no duplicates and only issued ids.
Otherwise the frame's elements get fresh ids from its counter, in tree order, and the file still
opens. Ids are never written into the stored source.

**Acceptance:**

- A frame created with 3 elements has ids `e1`–`e3`. After removing `e2` and inserting one
  element, the new element is `e4`.
- Applying a batch, then its reverse, then the reverse's reverse gives the same ids as the first
  application.
- `toJson()` then `fromJson()` keeps every element's id. A file whose side list has one id too
  few opens with fresh ids from its counter.
- Two copies of a frame each apply a different change inserting elements: no id is on both. Both
  changes applied in the same order on two copies give the same ids, from `e2147483648` up, and
  the counter stays as it was.

### CANVAS-EL-006: The attributes the canvas owns

Attribute names starting `data-uo-` belong to the canvas. This table lists every one; the
requirement named defines it. "Never" means a write has it removed (CANVAS-EL-011).

| Attribute                                                                                                                                              | On                             | Stored | Meaning                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| `data-uo-id`                                                                                                                                           | every element                  | never  | The element id, in the render and agent forms (CANVAS-EL-009, -010)                                                    |
| `data-uo-name`                                                                                                                                         | any element                    | yes    | Layer name, 1–100 characters                                                                                           |
| `data-uo-locked`                                                                                                                                       | any element                    | yes    | `true`: the element and everything in it are locked (CANVAS-EL-012)                                                    |
| `data-uo-hidden`                                                                                                                                       | any element                    | yes    | `true`: hidden by the layer eye (CANVAS-EL-027)                                                                        |
| `data-uo-display`                                                                                                                                      | any element                    | yes    | The inline `display` before hiding, as `value` or `value !important` (CANVAS-EL-027)                                   |
| `data-uo-drawing`                                                                                                                                      | drawn elements                 | yes    | `group`, `rectangle`, `ellipse`, `text`, `path`, `image` or `svg` (CANVAS-EDIT-025, CANVAS-IO-014)                     |
| `data-uo-text`                                                                                                                                         | a text root                    | yes    | Edited as one text layer (CANVAS-EDIT-027)                                                                             |
| `data-uo-defs`                                                                                                                                         | an `svg`                       | yes    | Holds gradients, clips and markers; not a layer (CANVAS-IO-014)                                                        |
| `data-uo-carried`                                                                                                                                      | a `style` in `head`            | yes    | The carried CSS block (CANVAS-EL-030, CANVAS-EDIT-039)                                                                 |
| `data-uo-carried-scope`                                                                                                                                | a pasted root                  | yes    | Scope that carried CSS is keyed on (CANVAS-EDIT-039)                                                                   |
| `data-uo-theme`                                                                                                                                        | any element                    | yes    | The theme of the frame or subtree (CANVAS-TOKEN-005)                                                                   |
| `data-uo-component`                                                                                                                                    | a component main               | yes    | Its component id (CANVAS-COMP-002)                                                                                     |
| `data-uo-component-source`                                                                                                                             | a `style` in a main's frame    | yes    | The component's own CSS (CANVAS-COMP-002)                                                                              |
| `data-uo-instance`, `data-uo-rev`, `data-uo-props`, `data-uo-overrides`                                                                                | an instance root               | yes    | The instance's marker (CANVAS-COMP-003)                                                                                |
| `data-uo-part`                                                                                                                                         | template and instance elements | yes    | Part key (CANVAS-COMP-003, -013)                                                                                       |
| `data-uo-prop`, `data-uo-if`, `data-uo-slot`, `data-uo-slot-suggest`                                                                                   | template elements              | yes    | Bindings, conditions and slots (CANVAS-COMP-004, -005, -007)                                                           |
| `data-uo-detached-from`                                                                                                                                | a detached root                | yes    | CANVAS-COMP-022                                                                                                        |
| `data-uo-detached-css`                                                                                                                                 | a `style` in `head`            | yes    | A detached instance's frozen CSS (CANVAS-COMP-022)                                                                     |
| `data-uo-on`, `data-uo-action`, `data-uo-transition`, `data-uo-duration`, `data-uo-overlay-*` (four), `data-uo-interaction-id`, `data-uo-interactions` | any element                    | yes    | Interactions; `data-uo-overlay-*` is `-position`, `-offset`, `-close-outside` and `-backdrop` (CANVAS-PROTO-001, -007) |
| `data-uo-link`                                                                                                                                         | any element                    | yes    | The data link it shows (CANVAS-LINK-001)                                                                               |
| `data-uo-tokens`                                                                                                                                       | a composed `style`             | never  | The token block (CANVAS-TOKEN-008)                                                                                     |
| `data-uo-fonts`                                                                                                                                        | a composed `style`             | never  | The font block (CANVAS-MODEL-017)                                                                                      |
| `data-uo-component-css`, `data-uo-component-head`                                                                                                      | composed head elements         | never  | Component CSS and head tags (CANVAS-COMP-014)                                                                          |
| `data-uo-runtime`                                                                                                                                      | the runtime slot               | never  | The editor's runtime script (CANVAS-EL-009)                                                                            |
| `data-uo-rt-*`                                                                                                                                         | any element                    | never  | Marks the frame runtime sets while editing (CANVAS-EDIT-001)                                                           |

`setAttribute` refuses with `invalid_value` every attribute stored "never", and
`data-uo-locked`, `data-uo-hidden` and `data-uo-display` (owned by `setLocked` and `setHidden`)
and `data-uo-link` (owned by CANVAS-LINK-003). A `data-uo-name` value must be 1–100 characters
(`invalid_value`).

**Acceptance:**

- `{ type: 'setAttribute', name: 'data-uo-locked', value: 'true' }` is refused with
  `invalid_value`. The same `setLocked` operation succeeds.
- `setAttribute` of `data-uo-name` to 101 characters is refused with `invalid_value`.

### CANVAS-EL-007: Identity on a write

When an operation writes new HTML in place of existing elements (`setDocument`,
`replaceElement`, `replaceChildren`), the engine works out which new elements are the old
ones. The **replaced region** is the elements the operation removes: the whole document, the
element and its descendants, or the descendants. Matching runs in this order, and an old id is
claimed at most once:

1. **Id attributes.** A new element with `data-uo-id="eN"`, where `eN` is an element of the
   replaced region, takes that id. When two new elements name the same id, the first in tree
   order takes it. A `data-uo-id` naming anything else, or named a second time, is ignored, and
   the issue `element_id_dropped` names it.
2. **Unchanged prefix.** The engine compares the old region's source with the new text (after
   removing what CANVAS-EL-011 removes) and finds the longest common prefix. A new
   element without an id whose start tag lies wholly inside that prefix takes the id of the old
   element at the same place in tree order.
3. **Unchanged suffix.** Likewise, for start tags wholly inside the longest common suffix that
   does not overlap the prefix, matched from the end.
4. **Same root.** For `replaceElement` only: when the new HTML has exactly one element at its
   top level, with the same namespace and local name as the replaced element, and that element
   has not yet taken an id, it takes the replaced element's id.
5. **Structure.** For `setDocument` (and find and replace) when the written HTML carries no
   `data-uo-id` at all: from the document and every element already matched, the new
   element children of each matched pair are aligned in order with the old ones of the same
   namespace and local name that have no new element yet, preferring an identical subtree, then
   the same attributes and text (a best in-order alignment per parent). Each aligned new element
   without an id takes the old one's id, and its children are aligned in turn.

Every other new element gets a fresh id. A `setDocument` whose HTML carries no `data-uo-id`
and that gives any element a fresh id returns the issue `element_ids_assigned`, whose message
says how many of the written elements got new ids. The `data-uo-id` attributes are removed from what is
stored (CANVAS-EL-011).

**Acceptance:**

- An agent reads a frame in agent form, changes one heading's text, and writes it back with
  `setDocument`. Every element keeps its id.
- Writing the source form back with one paragraph inserted in the middle keeps the ids of every
  element before and after it. The new paragraph gets the next id.
- Writing the source form back reformatted (attributes requoted, whitespace changed) with one
  heading's text changed keeps every element's id.
- `setDocument` without ids of a body whose second of three paragraphs is deleted and a new
  paragraph added at the end: the first and third keep their ids, the new one gets a fresh id,
  and `issues` has one `element_ids_assigned` saying 1.
- `replaceElement` of `e7` (a `section`) with `<section class="b">…</section>` that has no
  `data-uo-id` keeps `e7` for the new section.
- Two new elements both carrying `data-uo-id="e3"`: the first keeps `e3`, the second gets a
  fresh id, and `issues` has one `element_id_dropped`.

### CANVAS-EL-008: The source form

The source form is the stored document. It holds no element ids, no runtime slot, no runtime
marks and none of the blocks other files compose at render (CANVAS-TOKEN-008, CANVAS-MODEL-017,
CANVAS-COMP-014). `canvas.frameHtml(frame, { form?, ids? })` returns a whole form as a string:
`source` (the default) or `agent` (CANVAS-EL-010). The render form is `renderFrame`'s
(CANVAS-EL-009). Bounded reads of any form are CANVAS-AGENT-009's.

The source form is **byte-exact**. A frame that no operation has changed returns exactly the
bytes it was written or opened with: doctype, case, whitespace, comments, quoting, attribute
order, character reference spelling and omitted end tags included. An operation rewrites only
the bytes of the nodes it changes (CANVAS-EL-013). Everything else keeps its bytes.

**Acceptance:**

- Every corpus document, set by `setDocument` and read back, is byte-identical.
- After `setStyle` on one element of a corpus document, the source differs from the original
  only inside that element's start tag.
- After `toJson()` and `fromJson()`, the source form is byte-identical.

### CANVAS-EL-009: The render form

The render form is the document an iframe loads:
`canvas.renderFrame(frame, { assetUrls?, runtime?, fontFaces? })` returns
`{ html, unmarked, missingAssets }`.

- **Ids.** Every start tag in the source that made an element gets ` data-uo-id="eN"`,
  written after its last attribute (before `/>` when self-closing). Stray `html` and `body`
  start tags, whose attributes the parser merges into the existing element, get none. An existing `data-uo-id` in a start tag cannot
  happen, because writes never store one.
- **Unmarked elements.** Implied elements have no start tag to carry an id.
  `unmarked` lists them in tree order as `{ element, parent, index }`, where `parent` is the
  parent's id (`null` for `html`) and `index` is the element's position among the parent's
  element children. A copied formatting element also copies its original's `data-uo-id` in the
  browser, so the runtime sets the listed id on each one and replaces the copy (CANVAS-EDIT).
- **Runtime slot.** When `runtime` is given (HTML, typically one `<script data-uo-runtime>`),
  it is written first in the head: right after the `head` start tag when the source has one,
  else right after the `html` start tag, else right after the doctype, else at the start. Then
  the scripts of the runtime run before any design script.
- **Composed blocks.** CANVAS-TOKEN-008's token block comes first in the head, after the
  runtime slot, then CANVAS-MODEL-017's font block (with `fontFaces`, CSS text of further
  `@font-face` rules, at its end). CANVAS-COMP-014's component CSS and head tags come last in the
  head. Component instances are expanded as CANVAS-COMP says.
- **Assets.** Every `asset:<id>` reference is replaced by `assetUrls[id]`. References are in
  the values of `src`, `href`, `xlink:href`, `poster`, each URL of `srcset`, and CSS `url()`
  in `style` attributes, `style` elements and composed blocks. This is the one list of places an
  asset is named, for every file. An id missing from `assetUrls` is left as written and listed in
  `missingAssets`; without `assetUrls` every reference stays as written, which is the render form
  the agent reads use (CANVAS-AGENT-009, -015).

Rendering is a read. It changes nothing, and the same canvas and arguments give the same
string.

**Acceptance:**

- Chromium's `DOMParser` on the render form gives the source's tree, plus the runtime slot,
  plus the composed blocks. After applying `unmarked`, every element carries its own
  `data-uo-id`.
- `<img src="asset:a1">` with `assetUrls: { a1: 'blob:x' }` renders as
  `<img src="blob:x" data-uo-id="e5">`.
- With an explicit `<head>`, the runtime slot is its first child. With no `head` or `html` tag,
  it is still the head's first child.

### CANVAS-EL-010: The agent form

The agent form is what agents read and write: `canvas.frameHtml(frame, { form: 'agent' })`.
It is the source form, with ` data-uo-id="eN"` written into each start tag as in the render
form, and with component instances collapsed to their use tag (CANVAS-COMP owns this). It has
no runtime slot, no composed blocks, and `asset:` references stay as written. Writing the agent
form back unchanged with `setDocument` changes nothing: the batch returns no changes, and the
source is byte-identical. `{ form: 'agent', ids: false }` leaves the ids out.

The same forms apply to one element: `canvas.elementHtml(frame, element, { form?, inner? })`
(CANVAS-EL-033).

**Acceptance:**

- For every corpus document, `setDocument` with its agent form is a no-op.
- `canvas.frameHtml(f, { form: 'agent' })` of `<p>a</p>` written as a whole document contains
  `<p data-uo-id="e4">a</p>`, and the implied `html`, `head` and `body` carry no attribute.

### CANVAS-EL-011: What a write never stores

Before anything is parsed for a write, the engine removes these from the written HTML:

- every `data-uo-id` attribute, with the whitespace before it (after using it for identity,
  CANVAS-EL-007);
- every `data-uo-rt-*` attribute, with the whitespace before it;
- every element carrying `data-uo-runtime`, with its contents;
- every block composed at render (`data-uo-tokens`, `data-uo-fonts`, `data-uo-component-css`,
  `data-uo-component-head`), with the issue `supplied_block`.

Then the inline-data rule applies (`inline_data`, CANVAS-AGENT-021). It also applies to every
attribute value and style value an operation sets.

**Acceptance:**

- `setDocument` with the render form of a frame stores the source form, byte-identical to what
  was there.
- `insertElements` with `<img src="data:image/png;base64,iVBOR…">` is refused with
  `inline_data`.

### CANVAS-EL-012: Locks

An element is **locked** when it or an ancestor has `data-uo-locked="true"`, or its frame is
locked (CANVAS-MODEL). An operation **changes** an element when it changes its attributes or
text, adds, removes or reorders its children, or removes it. Changing a descendant counts as
changing the element. Moving an element or its ancestor to another place, or duplicating it,
does not change it.

A batch that changes a locked element is refused with `locked`, for people and agents alike.
Consequential rewrites (CANVAS-AGENT-001) are not refused: they reach locked elements.
Writes that replace a region (`setDocument`, `replaceElement`, `replaceChildren`) may contain
a locked element only if they keep it unchanged. Keeping it means a new element claims its id
(CANVAS-EL-007), has the same parent id, and has the same outer source after
`data-uo-id` attributes are removed.

`{ type: 'setLocked', frame, elements, locked }` sets (`true`) or removes (`false`) each
element's own `data-uo-locked`. It is allowed on locked elements. It leaves ancestors' locks
alone, so an element under a locked ancestor stays locked. Setting a state the element already
has changes nothing.

**Acceptance:**

- With `e5` locked, `setStyle` on `e5`, on a descendant of `e5`, and `removeElements` of the
  parent of `e5` are each refused with `locked`.
- `moveElements` of the parent of locked `e5` succeeds, and `e5`'s bytes are unchanged.
- `setDocument` with the agent form, changing only text outside `e5`, succeeds. The same write
  with a word changed inside `e5` is refused with `locked`.
- `setLocked` with `locked: false` on `e5` succeeds, and `e5` is editable afterwards.

### CANVAS-EL-013: Writing changed nodes

An operation marks the nodes it changes. Only those are rewritten, as follows:

- **One attribute set, added or removed.** Only that attribute's bytes change. An attribute
  that came from a stray `html` or `body` start tag is edited in that tag. An attribute added
  to an implied element is written into its first stray start tag, if any. Otherwise the
  element gets an explicit start tag at the place the parser implied it. A set
  attribute's value is replaced, keeping its name's spelling, as `="value"`. An added attribute
  is written as ` name="value"` after the last attribute (before `/>` when self-closing). A
  removed attribute is cut with the whitespace before it. Values escape `&`, `"`, U+00A0, `<`
  and `>` as `&amp;`, `&quot;`, `&nbsp;`, `&lt;`, `&gt;`.
- **Inline style.** `setStyle` edits the `style` value as a list of declarations (the CSS
  syntax standard's declaration-list parsing). A changed declaration keeps its property's bytes,
  and its value and priority become `: value` or `: value !important`. A removed declaration is
  cut with its `;` and the whitespace after it. A new declaration is written at the end as
  `prop: value;` (or `prop: value !important;`). When the list's text does not end in `;`
  (ignoring whitespace), a `;` is written first. A new declaration is separated from the
  previous one by one space. A list left empty or blank removes the attribute.
  Values are kept as given: no colour, length or shorthand normalization, and `var()` stays.
  One exception keeps shorthands right. Before a property is set or removed, each declared
  shorthand that sets it is written as its longhands, in its place and with its priority. The
  shorthands are `border`, `border-top`, `-right`, `-bottom` and `-left`, `border-width`,
  `border-style`, `border-color`, `border-radius`, `margin`, `padding`, `inset` and `gap`.
  `border` gives `border-width`, `border-style` and `border-color`, each of which is split
  again when a side is edited. A value with `var()`, `env()`, `attr()` or a comment, or one the
  shorthand does not take, is not split. Setting or removing a shorthand also removes the
  longhands it sets.
- **Text.** A changed text node is written with `&`, `<`, `>` and U+00A0 escaped. In raw-text
  parents (`script`, `style`, `xmp`, `iframe`, `noembed`, `noframes`, `noscript`,
  `plaintext`) it is written raw. In `textarea` and `title`, `&` and `<` are escaped.
- **Moved and copied nodes** keep their own bytes, with an end tag added to every non-void
  element in the subtree that has none, written as `</name>`.
- **Nodes the engine makes** (a wrapper, a link, a demoted link) are written by the standard's
  HTML fragment serialization algorithm. That means lowercase names for HTML, the SVG case
  tables for foreign elements, attributes in order and double-quoted with the escapes above,
  and no end tag for void elements.
- **HTML given to an operation** keeps the given text, minus what CANVAS-EL-011 removes, when
  the resulting document parses to the intended tree (CANVAS-EL-014). Otherwise the engine
  writes the parsed nodes with the serializer.

**Acceptance:**

- `setStyle` of `color: red` on `<p style="margin:0">` gives `<p style="margin:0; color: red;">`.
- `setStyle` of `margin: null` on `<p style="margin:0; color: red;">` gives
  `<p style="color: red;">`. Removing `color` as well removes the attribute.
- `setStyle` of `padding-top: null` on `<p style="padding:8px">` gives
  `<p style="padding-right: 8px; padding-bottom: 8px; padding-left: 8px">`.
- `setAttribute` of `title` to `a<b` gives `title="a&lt;b"`.
- Moving `<li>one` (no end tag) to after its next sibling writes `<li>one</li>`.

### CANVAS-EL-014: Parse stability

After every batch, parsing the frame's new source must give exactly the engine's new tree:
the same nodes, names, namespaces, attributes and text. The same applies to every frame the
batch touched. A batch whose result would parse differently is refused with
`invalid_structure`, and the message names the operation and the element. Examples:

- a block element (`address`, `article`, `aside`, `blockquote`, `div`, `dl`, `fieldset`,
  `figure`, `footer`, `form`, `h1`–`h6`, `header`, `hr`, `main`, `nav`, `ol`, `p`, `pre`,
  `section`, `table`, `ul`, …) placed inside a `p`;
- an `a` inside an `a`, a `form` inside a `form`, or a `button` inside a `button`;
- any child for a void element (`area`, `base`, `br`, `col`, `embed`, `hr`, `img`, `input`,
  `link`, `meta`, `source`, `track`, `wbr`), and any element in a raw-text or RCDATA element;
- anything but their own children in `table`, `thead`, `tbody`, `tfoot`, `tr`, `colgroup`,
  `select`, `optgroup` and `datalist`, under the current `select` rules;
- an HTML element inside SVG or MathML other than in an integration point (`foreignObject`,
  `desc`, `title`, `annotation-xml`);
- removing `html`, `head` or `body`.

A full reparse of the frame is the reference check. An implementation may check less, but only
where it gives the same answer.

**Acceptance:**

- `moveElements` of a `div` to `last` inside a `p` is refused with `invalid_structure`.
- `insertElements` of `<tr><td>x</td></tr>` at `last` inside a `tbody` succeeds.
- `removeElements` of the `body` is refused with `invalid_structure`.
- After 1,000 random valid operations on the corpus, every frame's source reparses to its tree.

### CANVAS-EL-015: Setting an attribute

`{ type: 'setAttribute', frame, element, name, value }` sets the attribute `name` to `value`
(a string), or removes it when `value` is `null`. On HTML elements `name` is lowercased. On
foreign elements it is kept as given and matched with the SVG case table. A name must be 1–256
characters, with no whitespace, control characters, `"`, `'`, `>`, `/` or `=`
(`invalid_value`). `style` is allowed and replaces the whole value. CANVAS-EL-006 lists the
refused names. Setting an attribute to its current value, or removing an absent one, changes
nothing.

`{ type: 'setClass', frame, element, add?, remove? }` edits the `class` value, split on ASCII
whitespace. Each name in `add` that is missing is appended after one space. Each name in
`remove` is cut with the whitespace before it, or after it when it is first. When the value is
left blank, the attribute is removed. Class names must be non-empty and have no whitespace
(`invalid_value`).

**Acceptance:**

- `setAttribute` with `name: 'viewBox'` on an `svg` sets `viewBox`. On a `div` it sets
  `viewbox`.
- `setClass` with `add: ['b']` and `remove: ['a']` on `class="a  c"` gives `class="c b"`.
- The reverse of any `setAttribute` restores the attribute's exact previous bytes.

### CANVAS-EL-016: Setting inline styles

`{ type: 'setStyle', frame, element, styles, important? }` edits the element's `style`
attribute. `styles` is `{ [property]: value | null }` (a field named `style` is read as
`styles`). `null` or `''` removes the declaration.
`important` lists properties of `styles` to write with `!important`. A property set without
being in `important` loses any `!important` it had. Rules:

- Property names are lowercased, except custom properties (`--name`), which are kept as given.
  A name must match `-?[a-z][a-z0-9-]*` or `--[^\s:;]+` (`invalid_value`).
- A value must be 1–10,000 characters. It must not contain `;` or `!` outside strings and
  brackets, unbalanced quotes or brackets, `/*`, or a newline (`invalid_value`). Values are not
  checked against the property's grammar: the browser decides what they mean.
- When the same property appears several times in the attribute, the last one is edited and the
  others are removed.
- Writing follows CANVAS-EL-013. The reverse restores the attribute's previous bytes exactly,
  including its absence.

**Acceptance:**

- `setStyle` with `{ translate: '12px 4px' }` and `important: ['translate']` writes
  `translate: 12px 4px !important;`.
- `setStyle` with `{ color: 'red; display:none' }` is refused with `invalid_value`.
- `setStyle` with `{ '--Accent': 'var(--brand)' }` writes `--Accent: var(--brand);`.

### CANVAS-EL-017: Setting text

`{ type: 'setText', frame, element, index, text }` replaces the data of the element's child
node at `index` (from 0, among all child nodes). That node must be a text node
(`invalid_value` otherwise), and `text` must be non-empty (`invalid_value`). The text is
written as CANVAS-EL-013 says for its parent. In `script` and `style`, a text containing
`</script` or `</style` (any case) is refused with `invalid_structure`.

**Acceptance:**

- `setText` of index 0 in `<p>a &amp; b</p>` to `x < y` writes `<p>x &lt; y</p>`.
- `setText` with an index that names an element child is refused with `invalid_value`.

### CANVAS-EL-018: Replacing an element's children

`{ type: 'replaceChildren', frame, element, html }` parses `html` with the fragment parsing
algorithm, with the element as context. The result replaces the element's children (a
`template`'s contents). For raw-text and RCDATA elements, `html` is the new text, and in `script` and `style` it
may not contain `</script` or `</style` in any case. For void elements, the operation is
refused with `invalid_structure`. Identity follows
CANVAS-EL-007, and parse stability follows CANVAS-EL-014. An empty `html` removes every child.

This is the commit of text editing (CANVAS-EDIT): the runtime sends the element's live
children, with ids, and every unchanged run keeps its elements.

**Acceptance:**

- `replaceChildren` of a `p` with `Hello <b data-uo-id="e9">world</b>`, where `e9` was a child
  of that `p`, keeps `e9`.
- `replaceChildren` of a `ul` with `<li>a<li>b` gives two `li` elements.
- `replaceChildren` of an `img` is refused with `invalid_structure`.

### CANVAS-EL-019: Replacing an element

`{ type: 'replaceElement', frame, element, html }` parses `html` with the fragment parsing
algorithm, with the element's parent as context. The resulting nodes (none, one or several)
take the element's place. Identity follows CANVAS-EL-007, including the same-root rule. `html`,
`head` and `body` cannot be replaced (`invalid_structure`). Use `setDocument` for those.

**Acceptance:**

- Replacing `e7` with `<h2>a</h2><p>b</p>` gives two siblings where `e7` was. When neither is
  claimed, both get fresh ids, and `e7` is in the change record's removed ids.
- Replacing with the empty string removes the element.

### CANVAS-EL-020: Inserting elements

`{ type: 'insertElements', frame, to, html, renameIds?, ids? }` parses `html` with the fragment
parsing algorithm, with the parent `to` implies as context. It inserts the resulting nodes,
text included, at `to`. `place` `before` and `after` need a target with a parent other than the
document (`invalid_structure`).

- `renameIds` (`none` by default, `clashes` or `all`) renames HTML `id` attributes in the new
  nodes as CANVAS-EL-029 says.
- `ids` is for restoring. It is a list of element ids, one per new element in tree order.
  Each must be an id the frame has issued and that no element has now (`invalid_value`). A
  reverse batch uses it to bring removed elements back with their ids. Without `ids`, new
  elements get fresh ids, and `data-uo-id` attributes in `html` are ignored (issue
  `element_id_dropped`).

**Acceptance:**

- Inserting `<li>x</li>` at `{ element: 'e4', place: 'after' }` (an `li`) puts it right after
  `e4`.
- `removeElements` of `e4`, then its reverse, gives back `e4` with its id, its bytes and its
  place.
- Inserting at `before` the `html` element is refused with `invalid_structure`.

### CANVAS-EL-021: Removing elements

`{ type: 'removeElements', frame, elements }` removes each listed element that is not inside
another listed one. Text and comments around them stay. The reverse inserts each removed
element back at its place with its ids.

**Acceptance:**

- Removing `e3` and its child `e4` removes `e3` once. The reverse restores both with their ids.
- Removing an element whose descendant is locked is refused with `locked`.

### CANVAS-EL-022: Moving elements

`{ type: 'moveElements', frame, elements, to }` moves the listed elements that are not inside
another listed one. They move as one run, in tree order, to `to`. The target may not be one of
them or inside them (`invalid_structure`). Each element keeps its id and its bytes
(CANVAS-EL-013). Whitespace text around an element stays where it was. A move that leaves
everything in place changes nothing. Moving between frames is `insertElements` in the
destination and `removeElements` in the source, in one batch (CANVAS-EDIT).

**Acceptance:**

- Moving `[e5, e3]` (with `e3` before `e5` in the tree) to `last` inside `e9` gives `e9`'s
  last two children as `e3`, `e5`.
- Moving an element into its own child is refused with `invalid_structure`.

### CANVAS-EL-023: Restacking elements

`{ type: 'reorderElements', frame, elements, move }` restacks the listed elements among their
element siblings. `move` is one of `forward`, `backward`, `front` or `back`. Elements are
grouped by parent, and the order among the members of a group is kept.

- `forward`: going from the group's last member to its first, each member moves to right after
  the first non-member element sibling that follows it. A member with no such sibling stays.
- `backward`: the mirror image, going from first to last, moving each member to right before
  the first non-member element sibling that precedes it.
- `front`: the group's members move to the end of the parent's element children. `back`: to
  the start.

Later siblings paint on top, so tree order is the stacking order. A move that changes nothing
is not an error.

**Acceptance:**

- With children `a b c d` and members `a b`, `forward` gives `c a b d`. `front` gives
  `c d a b`.
- With members `c d`, `forward` changes nothing.

### CANVAS-EL-024: Duplicating elements

`{ type: 'duplicateElements', frame, elements, renameIds? }` inserts a copy of each listed
element that is not inside another listed one, right after the original, with the same
whitespace between. `renameIds` defaults to `all` (CANVAS-EL-029). Copies get fresh ids, in
tree order. A copy keeps every attribute, `data-uo-locked` included, except where
CANVAS-COMP says a copied component main becomes an instance. The change record lists the copies
in the order of their originals.

**Acceptance:**

- Duplicating `<div id="card">` gives a copy with `id="card-copy"`, and a
  `<label for="card">` inside the copy becomes `for="card-copy"`.
- Duplicating `e3` and `e5` gives two copies with ids, each right after its original.

### CANVAS-EL-025: Wrapping elements

`{ type: 'wrapElements', frame, elements, tag?, attributes? }` puts the listed elements in a new
element. They must all have the same parent (`invalid_value` otherwise). The new element is
`tag` (default `div`, or `g` when the parent is in the SVG namespace), in the parent's
namespace, with `attributes` (`{ name: value }`, in the given order; the CANVAS-EL-006 rules
apply). It takes the place of the first listed element in tree order. The listed elements move
into it in tree order. Other nodes between them stay after the new element. The new element
gets a fresh id. Later operations in the batch name it with `{ new: n }`. The parent's content
model must allow the result (CANVAS-EL-014).

**Acceptance:**

- Wrapping `e4` and `e6` (siblings, with `e5` between) gives
  `<div data-uo-name="Group">e4 e6</div> e5` when `attributes` names the group.
- A batch of `wrapElements` then `setStyle` on `{ new: 0 }` styles the new wrapper.
- Wrapping two `li` of a `ul` in a `div` is refused with `invalid_structure`.

### CANVAS-EL-026: Unwrapping elements

`{ type: 'unwrapElements', frame, elements }` replaces each listed element with its child
nodes, which keep their ids and bytes. `html`, `head`, `body`, `template` and void elements
cannot be unwrapped (`invalid_structure`). The result must be parse-stable.

**Acceptance:**

- Unwrapping `<div><p>a</p> <p>b</p></div>` leaves the two paragraphs and the space between,
  with their ids.

### CANVAS-EL-027: Hiding elements

`{ type: 'setHidden', frame, elements, hidden }` hides or shows elements with the layer eye:

- **Hide** (skipped when `data-uo-hidden="true"` is already set): when the style has a
  `display` declaration, its value and priority are written to `data-uo-display` (as `flex` or
  `flex !important`). Then `data-uo-hidden="true"` is set, and `display: none !important` with
  `setStyle`.
- **Show** (skipped when not hidden): when `data-uo-display` is set, the `display`
  declaration takes its value and priority again, in place. Otherwise the `display`
  declaration is removed, and an empty `style` with it. Both attributes are removed.

The hidden state shows in every browser and in exports, because it is ordinary CSS. The
`visibility` control of the design panel is something else (CANVAS-EDIT).

**Acceptance:**

- Hiding `<div style="display:flex">` gives
  `<div style="display: none !important" data-uo-display="flex" data-uo-hidden="true">`.
  Showing it again gives `<div style="display: flex">`.
- `canvas.element(f, id).hidden` is `true` after hiding. An element inside a hidden one has
  `hiddenByAncestor: true`.

### CANVAS-EL-028: Hyperlinks

The **hyperlink of an element** (an `a`, not a data link, CANVAS-LINK) is found in this order:

1. the element itself, when it is an HTML `a`;
2. its only element child, when that is an `a` and the element has no non-whitespace text of
   its own;
3. its parent, when that is an `a` whose only element child is the element and which has no
   non-whitespace text of its own;
4. its nearest `a` ancestor.

`canvas.hyperlink(frame, element)` returns `{ element, href, target }`, where `element` is the
`a`'s id, or `null` when the element has no hyperlink.

`{ type: 'setHyperlink', frame, elements, href, target? }` processes each listed element that is
not inside another listed one:

- **Set** (`href` a string, 1–2,048 characters): when the element has a link, that `a` gets
  `href`, and `target` when given (`null` removes it). Otherwise, when the element is void,
  `img`, `picture`, `video`, `canvas`, `iframe`, `object` or an outer `svg`, it is wrapped in a
  new `<a href>`. An element inside SVG is refused with `invalid_structure`. Otherwise its
  children move into a new `<a href>` inside it. Any `a` among them becomes a `span` that keeps
  its id and every attribute except `href`, `xlink:href`, `target`, `rel`, `download`,
  `hreflang`, `ping`, `referrerpolicy` and `type`.
- **Remove** (`href: null`): when the link is the element itself, it loses `href` and `target`.
  When the link is another element, that `a` is replaced by its children (CANVAS-EL-026).

`href` is stored as given. Which schemes the editor follows is CANVAS-EDIT's.

**Acceptance:**

- `setHyperlink` on a `p` holding `Read <b>more</b>` gives
  `<p><a href="…">Read <b>more</b></a></p>`.
- `setHyperlink` on an `img` gives `<a href="…"><img …></a>`. The `img` keeps its id.
- `setHyperlink` with `null` on that `img` removes the wrapping `a`.
- `canvas.hyperlink` on a `span` inside `<a href="/x"><span>…` returns the `a`.

### CANVAS-EL-029: Renaming HTML ids in new elements

`renameIds` decides how `insertElements` and `duplicateElements` treat HTML `id` attributes in
the new elements. With `none` they are kept. With `clashes`, only ids already used in the frame
are renamed. With `all`, every one is renamed. A renamed id `x` becomes `x-copy`, or, when that
is taken, `x-copy-2`, `x-copy-3`, … (the smallest free number). References inside the new
elements follow the renames:

- `href` and `xlink:href` values `#x`;
- the space-separated lists of `for`, `form`, `list`, `headers`, `aria-labelledby`,
  `aria-describedby`, `aria-controls`, `aria-owns`, `aria-activedescendant` and
  `aria-details`;
- `url(#x)` in any attribute value, `style` attribute or `style` element text;
- `#x` selectors in `style` elements among the new nodes.

The `frame.html` change record lists the renames in `elements.renamedHtmlIds` as `{ from, to }`
(CANVAS-AGENT-002).

**Acceptance:**

- Inserting `<svg><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/></svg>` with
  `clashes`, into a frame that has `id="g"`, gives `id="g-copy"` and `fill="url(#g-copy)"`.

### CANVAS-EL-030: The carried CSS block

`{ type: 'setHeadBlock', frame, html }` keeps at most one carried CSS block, a
`style data-uo-carried`, in the head. `html` is the block's full markup: one `style` element
carrying `data-uo-carried` (`invalid_value` otherwise). When the block exists, it is replaced in
place. Otherwise it is written as the last child of the head. `null` removes it. CANVAS-EDIT-039
says how carried CSS is merged. Fonts have no stored block (CANVAS-MODEL-017).

**Acceptance:**

- Setting the block twice leaves one `style data-uo-carried` with the second content.
- With `null`, the block and the whitespace before it are removed.

### CANVAS-EL-031: Replacing the whole document

`{ type: 'setDocument', frame, html, ids? }` replaces the frame's source with `html`, after
CANVAS-EL-011, as given. It is the only operation that writes text that need not parse to an
intended tree: the parse of `html` is the tree. Identity follows CANVAS-EL-007. `ids`, for
restoring, gives one id per element of the new tree, in tree order. Each must be unused now
and issued before (`invalid_value`). The reverse of `setDocument` is `setDocument` with the
old source and old ids. CANVAS-MODEL says when a frame version is saved first.

**Acceptance:**

- `setDocument` then its reverse gives the old source byte for byte and the old ids.
- `setDocument` with an empty string gives a tree of implied `html`, `head` and `body` and an
  empty source.

### CANVAS-EL-032: Reading the tree

`canvas.elementTree(frame, { from?, depth? })` returns the elements in tree order, starting at
`from` (default the root `html`) and going down `depth` levels (default all). Each is:

```
{ id, tag, namespace, parent, depth, childCount, implied, name, locked, ownLock,
  hidden, hiddenByAncestor, drawing }
```

`tag` is the local name. `parent` is `null` for `html`. `depth` counts from `html` = 0.
`childCount` counts element children. `name` is `data-uo-name` or `null`. `locked` follows
CANVAS-EL-012, and `ownLock` is the element's own attribute. `hidden` is its own
`data-uo-hidden`. `drawing` is `data-uo-drawing` or `null`.

**Acceptance:**

- The tree of a fresh document lists `html`, `head` and `body` with `implied: true` when the
  source has no tags for them.
- With `{ from: 'e9', depth: 1 }`, the result is `e9` and its element children.

### CANVAS-EL-033: Reading an element

- `canvas.element(frame, element)` returns the tree entry above, plus
  `{ attributes: [{ name, value }], children: [id], index, previous, next }`. `index` is the
  position among the parent's element children. `previous` and `next` are the neighbouring
  element siblings' ids, or `null`.
- `canvas.childNodes(frame, element)` returns the child nodes as `{ kind: 'element', id }`,
  `{ kind: 'text', text }` or `{ kind: 'comment', text }`.
- `canvas.ancestors(frame, element)` returns `[{ id, tag, name }]` from `html` down to the parent.
- `canvas.elementHtml(frame, element, { form?, inner? })` returns the element's outer HTML, or
  its inner HTML with `inner: true`, as a string in `source` (default), `agent` or `render` form
  (the render form without `assetUrls`, CANVAS-EL-009). The source form returns its bytes as
  stored. An implied element's outer HTML is written with the serializer. Bounded reads of it are
  CANVAS-AGENT-009's.
- `canvas.hyperlink(frame, element)`: CANVAS-EL-028.

**Acceptance:**

- `canvas.element(f, 'e5').attributes` lists attributes in source order with decoded values.
- `canvas.elementHtml(f, 'e5', { form: 'agent' })` contains `data-uo-id` on `e5` and its
  descendants. The source form contains none.

### CANVAS-EL-034: Change records for elements

Element operations are recorded in the batch's one `frame.html` record per frame
(CANVAS-AGENT-002), whose `elements` is `{ added, removed, changed, renamedHtmlIds? }`: ids
added, ids removed, ids whose own attributes or children changed, and CANVAS-EL-029's renames.
CANVAS-AGENT-002 gives their order. `{ new: n }` counts in operation order, then tree order
(above), which is not the order of `added`.

**Acceptance:**

- `duplicateElements` of `e3` returns a record whose `added` is the copy's id.
- `setStyle` on `e3` returns `changed: ['e3']` and nothing else.

### CANVAS-EL-035: Limits

| Limit                                                                         | Value                                                     | Refusal         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- | --------------- |
| A frame's source                                                              | 3,000,000 bytes of UTF-8                                  | `too_large`     |
| Elements in a frame                                                           | 100,000                                                   | `too_large`     |
| HTML given to one operation                                                   | 3,000,000 bytes                                           | `too_large`     |
| HTML written by one batch, all operations together                            | 16,000,000 bytes (16 MB)                                  | `too_large`     |
| HTML parsed by one batch or one read, all frames and forms, re-parses counted | 96,000,000 bytes (96 MB)                                  | `too_large`     |
| Elements listed in one operation                                              | 10,000                                                    | `too_large`     |
| Attribute name                                                                | 1–256 characters                                          | `invalid_value` |
| Style value                                                                   | 10,000 characters                                         | `invalid_value` |
| Tree depth                                                                    | none; deep markup follows Chromium's rule (CANVAS-EL-004) | —               |

These are the only statements of these limits; other files refer to this table. The parse
budget counts the UTF-8 bytes the tokenizer reads; `canvas.parseCount()` returns the bytes
tokenized since the handle was made (for tests and the caller's budgets). A batch or read over it
is refused whole and changes nothing; the message says to make the change in smaller steps.
(doop's 2-second parse-time budget is the caller's to enforce, since the engine reads no clock.)
A limit is never met by truncating.

The tokenizer, tree builder, serializer, identity matching and every tree walk use explicit
stacks, never recursion, so no input can overflow the call stack.

**Acceptance:**

- `setDocument` of 3,000,001 bytes is refused with `too_large`, and the frame is unchanged.
- A document of 100,001 empty `span` elements is refused with `too_large`.
- `<div>` repeated 90,000 times and unclosed parses without overflow and matches Chromium's
  tree.
- A batch whose writes would tokenize more than 96,000,000 bytes is refused and the canvas is
  unchanged; `canvas.summary()` leaves `parseCount()` unchanged.
