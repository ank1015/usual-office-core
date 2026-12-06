# Canvas: components

One design used in many places. A component's **main** is an ordinary element in a frame. An
**instance** is that design written out in full in the frame that uses it, marked as following
the component, so everything that reads frame HTML (the iframe, exports, comments, links, layers,
agents) needs no idea that components exist. People make components from any element; agents
make, use and change them through the same operations, and read instances in a short form,
`<uo-use>`.

A canvas tab of the same workbook can be a **library**: it publishes versioned snapshots of its
components, and other canvas tabs use and pull them (CANVAS-COMP-028 to 032). A component from
another workbook is a one-time copy.

Behaviour adapted from doop: `shared/components.ts`, `server/componentEngine.ts`,
`server/componentActions.ts`, `server/componentCss.ts`, `shared/frameCompose.ts`. Element ids,
the render form, the agent form and the write pipeline are CANVAS-EL and CANVAS-AGENT; this file
says what components add to them.

Codes this file adds: `deleted` (the component is soft-deleted), `nesting` (a template would
contain itself, or nest deeper than allowed), `id_clash` (an import would replace a component of
this tab with the same id). It also uses the shared `linked` (README): a library component is
changed on its library tab.

## The model

### CANVAS-COMP-001: A component definition

A component's definition (read with `canvas.component(id)`, CANVAS-COMP-027) has:

| Field                | Value                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | caller-supplied id (README). Markup refers to a component by id, so a rename breaks nothing                                                               |
| `name`               | 1–80 characters, trimmed; unique among the tab's active components, ignoring case                                                                         |
| `description`        | 0–1000 characters: when to use it (agents choose by it)                                                                                                   |
| `template`           | the main's markup as a template (CANVAS-COMP-013): every element keyed, nested instances as `<uo-use>`                                                    |
| `css`                | the component's rules scoped to its instances (CANVAS-COMP-014)                                                                                           |
| `rawCss`             | the same rules unscoped, as the main's own stylesheet holds them                                                                                          |
| `head`               | 0–20 head tags it needs: `<link rel="stylesheet" …>` or `<script src=…></script>`, each ≤ 2000 characters                                                 |
| `props`              | its props (CANVAS-COMP-004)                                                                                                                               |
| `slots`              | `[{ name, suggested }]` (CANVAS-COMP-007)                                                                                                                 |
| `rev`                | the revision: 1 when made, +1 on every change of `template`, `css`, `head`, `props` or `slots`                                                            |
| `renderRev`          | the newest revision at which `template` or `props` changed; instances are marked with it                                                                  |
| `main`               | `{ frame, element }` of its main, or `null` when the main is gone                                                                                         |
| `code`               | `null` or `{ path?, name?, snippet? }` (≤ 500, ≤ 200, ≤ 4000 characters): where it lives in code                                                          |
| `source`             | `null`, a library link `{ kind: 'library', tab, component, version }`, or a copy record `{ kind: 'copy', workbook, tab, at }` with the names it came from |
| `status`             | `active` or `deleted` (with `deleted: { by, at }`)                                                                                                        |
| `created`, `updated` | `{ by, at }`: the author's name and the time                                                                                                              |

- A canvas tab holds at most 500 active components (`too_large`). Deleted ones do not count and
  are never purged.
- A name or description change does not raise `rev`.
- `rendersSame(a, b)` (same template markup and same props) decides whether a change raises
  `renderRev`: a change of `css` or `head` alone leaves it, so every revision from `renderRev` to
  `rev` renders the same instance markup.

**Acceptance:**

- A new component reads back `rev: 1`, `renderRev: 1`, `status: 'active'`.
- Changing only its CSS gives `rev: 2`, `renderRev: 1`; then changing its template gives `rev: 3`,
  `renderRev: 3`.
- A 501st active component is refused with `too_large`; after deleting one, it is accepted.
- Renaming to another active component's name in other case is refused with `invalid_value`.

### CANVAS-COMP-002: Mains

A main is the element whose start tag carries `data-uo-component="<component id>"`.

- Editing a main with any operation edits the component: the batch folds the main into the
  definition (CANVAS-COMP-013) and the component's instances follow (CANVAS-COMP-015).
- A main's frame keeps the component's CSS in its source as
  `<style data-uo-component-source="<id>">rawCss</style>` in its head. Editing that element's text
  edits the component's CSS, as `updateComponent { css }` does.
- A main is not an instance: no `data-uo-instance` on it. An element inside an instance cannot be
  a main.
- When a batch removes the main, `main` becomes `null` and the component lives on; its instances
  keep following. When a later batch brings back an element with the marker (undo, a paste, a
  version restore) and the component has no main, that element becomes the main again.
- A second element carrying the marker of a component that has a main (a copy of the main) is
  made an instance of it in the same batch (CANVAS-COMP-011 takes its differences as overrides).
- A main for a library component (`source.kind: 'library'`) pasted into this tab is made an
  instance; library components are changed on their library tab.
- A main of a deleted component is ordinary markup of its frame: editing it changes that frame
  only, and does not bring the component back.

**Acceptance:**

- Setting the text of a main's bound element changes the definition's template in the same batch.
- Duplicating a main's element gives an instance (`data-uo-instance`), not a second main.
- Removing the main reads `main: null`; undoing the removal reads the main back at the same
  element id.
- Editing the `data-uo-component-source` style text raises `rev` and leaves `renderRev`.

### CANVAS-COMP-003: Instances in frame markup

An instance is stored written out in full in the frame's source. Its root's start tag carries:

| Attribute           | Value                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `data-uo-instance`  | the component id                                                                                                                |
| `data-uo-rev`       | the `renderRev` it was rendered at                                                                                              |
| `data-uo-props`     | its prop values as JSON with sorted keys; absent when none                                                                      |
| `data-uo-overrides` | its part overrides as JSON with sorted keys, without slot content and nested instances (read from the markup); absent when none |
| `data-<prop>`       | each enum prop's value (CANVAS-COMP-006)                                                                                        |

Every element rendered from the template keeps its `data-uo-part` key. The instance's id is its
root element's id (CANVAS-EL); there is no other instance id.

**Element identity across renders.** When the engine renders an instance again (a propagation, a
reset, a change of props), each rendered element keeps the element id of the element that had
the same path of part keys from the instance root before, nested instances included. Elements new
to the template get new ids; elements the template no longer has are removed with their ids. So a
comment (CANVAS-COMMENT), a link anchor (CANVAS-LINK) or an interaction on an element inside an
instance survives a change to the main.

Identical state serializes identically (sorted keys, no empty objects), so re-rendering an
instance whose state and component did not change leaves its source byte for byte.

**Acceptance:**

- An instance's stored source holds every template element with its `data-uo-part`, and
  `data-uo-instance` and `data-uo-rev` on its root.
- Changing a main's text leaves the element ids of every instance's elements as they were.
- Adding an element to the main gives each instance one new element with a new id; removing it
  removes that element from each instance.
- Re-rendering an unchanged instance leaves the frame's source byte for byte.

### CANVAS-COMP-004: Props and bindings

`props` is a list of `{ name, kind, default?, options?, description? }`:

- `name`: `^[a-z][a-z0-9-]{0,39}$`, not `component`, `id`, `class`, `style`, `overrides`,
  `slot`, and not starting with `data-uo-`. A label becomes a name by lowercasing, runs of other
  characters becoming `-`, leading non-letters and trailing `-` dropped, cut to 40, and `value`
  when nothing is left (`toPropName`).
- `kind`: `text`, `image`, `link`, `enum` or `boolean`.
- `default`: enum and boolean only. A text, image or link prop's default is the template's own
  content.
- `options`: enum only, 1–50 distinct values of 1–100 characters.
- `description`: 0–1000 characters.

A template element binds props with `data-uo-prop`, a comma-separated list of `target:prop` or a
bare `prop` (split at the last `:`):

- a bare name fills the element's text; on `img`, `source`, `video`, `audio`, `iframe` and
  `embed` it fills `src`, on `input` it fills `value`;
- `href:link`, any attribute name: fills that attribute;
- `style.color:ink`: fills one inline style property;
- `--accent:accent`: fills one custom property in the inline style.

A binding writes only when the instance sets that prop; otherwise the template's content shows.
A name that is not a valid prop name binds nothing.

The props a template uses are derived on every fold (`derivePropsAndSlots`): in template order,
each bound prop with the declared kind, or `image` for a `src` target, `link` for `href`, else
`text`; each prop a condition names (CANVAS-COMP-005) as a declared kind or `boolean` with default
`'true'`; and every declared enum. A declared prop that nothing binds any more is dropped from the
definition with the issue `prop_unbound`; instances keep their value for it, which shows again if
it is bound again.

`canvas.componentSignature(id)` reads `Button(label: text, tone: primary|ghost = primary) slots: icon`.

**Acceptance:**

- `data-uo-prop="photo"` on an `img` binds `src`; an instance with `photo` set shows that `src`.
- `data-uo-prop="href:link,style.color:ink,--accent:accent"` fills all three from one instance's props.
- A prop named `class` is refused with `invalid_value`.
- Removing the only binding of `title` drops it from `props` with a `prop_unbound` issue, and an
  instance's `data-uo-props` still holds its `title`.

### CANVAS-COMP-005: Conditions

`data-uo-if` on a template element keeps the element only when its condition holds:
`name`, `!name`, `name=value`, `name!=value` (`^(!?)([a-z][a-z0-9-]*)(?:(!?=)(.*))?$`, the value
trimmed). The prop's value is the instance's, else the declared default. A bare name holds when
the value is set and is not `false`. An unreadable condition is kept as an attribute and holds.

**Acceptance:**

- With `data-uo-if="show-icon"` and `show-icon` default `'true'`, an instance setting
  `show-icon: 'false'` renders without the element; resetting brings it back with the same element id.
- `tone!=ghost` keeps the element for `tone: 'primary'` and drops it for `tone: 'ghost'`.

### CANVAS-COMP-006: Enum variants

An enum prop exists only in the definition. Its value is written on the instance root as
`data-<name>="<value>"`, and variants are styled with CSS on that attribute
(`.btn[data-tone="ghost"] { … }`). A variant's markup differences are conditions
(CANVAS-COMP-005). Setting a value not among `options` is refused (`invalid_value`) by an
operation and reported (`invalid_prop_value`) in a written `<uo-use>`.

**Acceptance:**

- An instance with `tone: 'ghost'` has `data-tone="ghost"` on its root; without a value it has
  the default's.
- An operation setting `tone: 'pink'` is refused with `invalid_value` naming the options.

### CANVAS-COMP-007: Slots

`data-uo-slot="<name>"` on a template element makes its children each instance's own. An empty
value names the slot `default`. Slot names follow the prop name pattern, or are `default`.
`data-uo-slot-suggest` lists component names or ids, comma-separated, that fit there (guidance
only, removed from rendered instances). An instance's slot content is read from its markup, not
from `data-uo-overrides`. A slot an instance has not filled shows the template's children.

**Acceptance:**

- An instance whose slot holds new children keeps them when the main changes elsewhere.
- Clearing a slot override shows the template's children again.

### CANVAS-COMP-008: The use tag

`<uo-use component="<id or name>" …>children</uo-use>` writes an instance in short form. It is
accepted wherever a frame write takes HTML (CANVAS-EL), and is how the agent form shows outermost
instances (CANVAS-AGENT). It is expanded in the same write into the instance written out in full;
the stored source never holds a `<uo-use>` outside a template.

- `component`: an id (exact, deleted or not) or a name (the active component with that name; a
  deleted one only when no active one has it, so the issue says it is deleted).
- Attributes: a declared prop gives its value; `style` adds to the root's inline style; `class` is
  appended to the root's classes; any other `data-*` or `aria-*` goes on the root; `overrides`
  holds part overrides as JSON (CANVAS-COMP-010); `data-uo-id` keeps an existing element's
  identity (CANVAS-EL). A template-only attribute (`data-uo-prop`, `data-uo-if`, `data-uo-slot`,
  `data-uo-slot-suggest`) is dropped with `ignored_attribute`, which says what to write instead.
  Any other attribute is dropped with `unknown_prop`, which lists the props.
- Children: an element with `slot="<name>"` (or a `<template slot="<name>">`'s content) fills that
  slot; other children and non-blank text fill the first slot. An unknown slot name fills the
  first slot.
- `<uo-use … />` is complete. A `<uo-use>` never closed in a whole write is taken as empty and
  reported (`unclosed_use`). Within a table, `<uo-use>` stands where the component's root may
  stand (a row's component inside `<tbody>`).
- A `<uo-use>` naming an unknown or deleted component is left out with `unknown_component` or
  `deleted_component`; the rest of the write lands.
- Inside an attribute value, a script, style, textarea, title or comment, `<uo-use` is text.

**Acceptance:**

- Writing `<uo-use component="Button" label="Buy" tone="ghost"></uo-use>` stores the expanded
  instance with `data-uo-props='{"label":"Buy","tone":"ghost"}'` and no `<uo-use>`.
- `<uo-use component="Button" data-uo-if="x">` stores the instance and reports `ignored_attribute`.
- A `<uo-use component="Nope">` is left out with an `unknown_component` issue and the rest of the
  frame is written.
- A row component used inside `<tbody>` stays inside the table.

### CANVAS-COMP-009: Rendering an instance

Rendering takes a template at a revision, an instance's state and its root id:

1. Refuse when the component is already being rendered higher up, or the chain of templates is
   8 deep: the nested copy is skipped with `nesting_cycle`. Refuse below 32 nested instances
   (slot content counts): skipped with `too_deep`. An empty template renders nothing, with
   `empty_template`.
2. For each element, from the root down: apply its bindings (only props the instance sets),
   remove `data-uo-slot-suggest`, apply the element's part override (CANVAS-COMP-010). Then an
   `html` override replaces its children; a slot takes its `slot` override or keeps its children;
   a `text` override stops there; otherwise go on into its children.
3. Children whose condition fails, or whose override is `hidden`, are left out. A `<uo-use>`
   child renders the nested component with its own state (the part's `use` override, else the
   tag's attributes) and keeps its part key on the nested root.
4. Mark the root (CANVAS-COMP-003).

A template is parsed once per revision, not once per instance.

**Acceptance:**

- A template that nests itself renders the nested copy as nothing and reports `nesting_cycle`.
- 33 levels of nested instances render 32 and report `too_deep`.

### CANVAS-COMP-010: Overrides

An instance's state is `{ props?, parts? }`, `parts` keyed by part key, each
`{ attrs?, style?, tag?, text?, html?, hidden?, slot?, use? }`:

| Field    | Meaning                                                                           |
| -------- | --------------------------------------------------------------------------------- |
| `attrs`  | attribute values; `null` removes an attribute the template has                    |
| `style`  | inline style properties; `null` removes one                                       |
| `tag`    | the element rendered as another tag (`^[a-z][a-z0-9-]*$`): a `button` made an `a` |
| `text`   | the element's text                                                                |
| `html`   | the element's children replaced: an edit no finer override can hold               |
| `hidden` | the element left out                                                              |
| `slot`   | a slot's content                                                                  |
| `use`    | a nested instance's own state                                                     |

Every edit is held by the narrowest override: a bound element by its prop; an attribute or one
style property by a part override; a removed element by `hidden`; moved, added or rewritten
children by an `html` override on that one element, while everything above and beside it stays
linked. A value set back to the template's own removes the override (CANVAS-COMP-011 step 5).
No edit needs a detach.

**Acceptance:**

- Changing one style property of an instance's element stores only that property in
  `data-uo-overrides`.
- Removing an element of an instance stores `hidden: true` for its part, and the next change of
  the main does not bring it back.
- Moving two children of one element stores an `html` override on that element only; a change of
  the main's text elsewhere still reaches the instance.

### CANVAS-COMP-011: Reconciling an edited instance (the three-way merge)

After the operations of a batch apply, every instance whose markup the batch changed (outermost
first; a nested instance through its outer one) is reconciled:

1. Read its marker: component, `data-uo-rev`, props and overrides. The **base revision** is the
   state at that mark: the definition when the mark is in `renderRev..rev`, else the kept
   revision whose span holds it (CANVAS-COMP-012). With none kept, the marker and the slot and
   nested content read from the markup stand, and nothing is diffed.
2. The **base** is that revision rendered with the marker's overrides, nested instances and slots
   left as stubs.
3. Diff the base against the edited markup, from the root key down:
   - a different tag gives `tag`;
   - attributes (ignoring `data-uo-instance`, `-rev`, `-props`, `-overrides`, `-part` and the
     injected `data-uo-id`): on the root, `data-<enum>` gives that prop; an attribute bound to a prop
     gives the prop; any other gives `attrs` (`null` when removed);
   - style properties one by one: one bound to a prop gives the prop; any other gives `style`;
   - a slot gives `slot` when its children differ from the template's (whitespace collapsed);
   - a part that already has an `html` override takes its children again when they differ;
   - two leaves give their text: the bound prop, else `text`;
   - children: when every edited child has a key, the keys keep the base's order, and the direct
     text is the same, each keyed child is diffed in turn, a base child missing gives `hidden`,
     and a nested instance is reconciled itself and gives `use` unless its state equals what the
     template's own `<uo-use>` gives; otherwise the element gets an `html` override.
4. Merge into the marker's state.
5. Prune: a prop equal to its default or (text, image, link) to the template's value, and part
   values equal to the template's (`attrs`, `style`, `text`, `tag`, `hidden: false`), are removed.
6. Render at the **current** revision with the merged state (CANVAS-COMP-009). An instance whose
   input needed nothing is left byte for byte.

So markup rendered from an older main (pasted from an earlier copy, a version restore, an import)
is merged, not mistaken for overrides. A marker naming a component the tab does not have makes
the element plain markup (its instance attributes and part keys removed), with
`unknown_component`.

**Acceptance:**

- Pasting an instance rendered at an older revision, unedited, gives an instance at the current
  revision with no overrides.
- Pasting that instance with one changed text gives the current revision plus that one `text`
  override.
- Editing an instance's text back to the template's removes its override.
- An instance whose revision is older than every kept revision keeps its marker's state and is
  rendered at the current revision.

### CANVAS-COMP-012: Revisions

Before each change that raises `rev`, the definition's previous state is kept as a revision
`{ rev, renderRev, template, rawCss, head, props, slots, saved: { by, at } }`. The newest 20 per
component are kept, oldest dropped. A revision is never changed.
`canvas.componentRevisions(id)` lists them newest first (without `template` and `rawCss` unless
`{ full: true }`). Rules-only revisions use up kept history without putting a mark out of reach,
because a kept revision is found by any mark in its `renderRev..rev` span.

`{ type: 'restoreComponentVersion', component, rev }` makes the definition what it was at `rev`
(a kept revision), as a new revision, and propagates it.

**Acceptance:**

- After 25 changes, 20 revisions are listed and the oldest is the 6th.
- Restoring revision 3 gives a new `rev` whose template equals revision 3's, and every instance
  renders it.
- Restoring a revision that is not kept is refused with `not_found`.

### CANVAS-COMP-013: Folding a main into its definition

When a batch changes a main, the engine, in the same batch:

1. **Keys every element** below and including the main that has no `data-uo-part`, and re-keys
   any key used twice (a copy pasted inside the main). Keys are `k1`, `k2`, … from a counter per
   component, never reused. `style` and `script` elements are keyed too.
2. Takes the **template**: the main's markup without its main marker and without element ids,
   nested instances in short form.
3. When the main was **rewritten** (`updateComponent { html }`, or a replace of its markup), aligns
   keys first: a new child that names a key matches the old child with that key, never by place; a
   child that names none takes the key of the old child in its place with the same tag that nothing
   claimed; a key named anywhere in the new markup is not handed out again. Then **carries
   bindings**: an element that took an old element's key and binds nothing gets that element's
   `data-uo-prop` back, when the prop is still wanted, bound nowhere else, and (for text) the
   element holds no elements; `data-uo-prop=""` means bind nothing there. Reported as
   `binding_carried`.
4. Derives props and slots (CANVAS-COMP-004) and opens one new revision. One
   `updateComponent` is one revision, however many steps it takes.

**Acceptance:**

- A main pasted into with a copy of its own child gets a fresh key on the copy.
- Rewriting a main with one element inserted before a keyed one keeps the keyed element's
  overrides on every instance.
- A rewrite that drops a binding an earlier create inferred gets it back with `binding_carried`.

### CANVAS-COMP-014: Component CSS and head tags

- **What a component keeps.** CSS given to `createComponent` or `updateComponent` is the
  component's own. A rule is kept when its selector names one of the main's elements (by class,
  id, tag or attribute, compared without a layout engine, so it may keep a rule too many), or when
  it is **anchored** to the component though it matches nothing yet: one of its compounds names a
  class or id of the main's own elements, or the root's tag in an attribute state (states such as
  `.faq-row[open] summary::after`, script-added elements, theme classes such as `html.dark .card`),
  reported as `css_unmatched` in case it is a typo. A rule that is not anchored (`.hero h1`, a
  nested component's own `.btn .label`) is left out and named in `css_not_kept`. CSS that does not
  read is reported with an excerpt from where reading went wrong (`css_not_read`).
- **From the page.** Creating from an element also takes the rules of the frame's stylesheets that
  match the main; a rule whose subject is inside a nested component is taken only when it reaches
  there from one of this component's own elements (`.plan .btn`). Inherited declarations and the
  custom properties the main uses from `html`, `body` and `:root` are written onto the root's rule.
  Stylesheet links and framework scripts the main relies on become `head`.
- **Scoping.** A matched rule's selector becomes `<selector>:where([data-uo-instance="<id>"])` on
  its subject (no added specificity); an anchored rule that matched nothing becomes
  `:is(<selector>):where([data-uo-instance="<id>"], [data-uo-instance="<id>"] *)`; a
  pseudo-element stays outside `:is()`. Rules keep their order. `@charset`, `@import` and `@layer`
  statements stay first. `@media`, `@supports`, `@container` and `@layer` blocks keep their
  rules scoped inside them.
- **In the render form** (CANVAS-EL): each component an instance in the frame uses, with every
  component those are built from (dependencies first, deleted ones included), adds
  `<style data-uo-component-css="<id>">css</style>` and its `head` tags marked
  `data-uo-component-head="<id>"`, at the end of the head, after the token and font blocks
  (CANVAS-EL-009). None of these is stored in a frame's source; a write that includes one has it
  removed, with the issue `supplied_block` (CANVAS-EL-011).
- A host frame's own rules for the same class still reach an instance (no `@scope`).

Adapted from doop `server/componentCss.ts` and `shared/frameCompose.ts`.

**Acceptance:**

- `css: '.card{padding:8px} .hero h1{color:red}'` keeps the first rule, scoped, and names the
  second in `css_not_kept`.
- `.faq-row[open] .icon{rotate:90deg}` on a main with `.faq-row` is kept with `css_unmatched`.
- A frame with an instance of Card, which nests Button, renders Button's stylesheet before Card's,
  both after the token block.
- Writing a frame that contains `<style data-uo-component-css="x">` stores it without that element
  and reports `supplied_block`.

### CANVAS-COMP-015: Propagation

A change to a component reaches every instance of it in **the same batch**: the engine renders
again every instance in every frame of the canvas tab, on every page (innermost first, a pass at a
time, so an outer instance reads its nested one's new markup), reconciling first as in
CANVAS-COMP-011. The reverse batch restores the definition and every frame together, so one undo
step undoes the change and its propagation. Other canvas tabs follow only by pulling (CANVAS-COMP-030).

- A change that leaves `renderRev` (CSS or head only) writes no frame source: only the render form
  changes. `apply` returns `component.changed`; the frames to post again are those
  `componentUsages` lists (CANVAS-COMP-027).
- An instance whose rendering is unchanged is not written.
- Propagation reaches instances in locked frames and under locked elements: following a component
  is not an edit of the frame. A locked instance's own state cannot be changed (`locked`).
- Each frame rewritten gets a `frame.html` record with `cause: 'component'` (CANVAS-AGENT-002).
  Following a component is a consequential change, so the frame's approval (CANVAS-AGENT-025) and
  `updatedBy` are kept.
- A frame that would pass its size limits (CANVAS-EL-035) refuses the whole batch with
  `too_large`.
- Deleted components do not propagate (CANVAS-COMP-024).

**Acceptance:**

- Changing a main's text changes every instance on every page in the same `apply`, and applying
  `reverse` restores every frame byte for byte.
- A CSS-only change returns `component.changed` and leaves every instance's frame source byte
  for byte. Only the main's frame changes, because its source stylesheet holds `rawCss`, and
  that change has one `frame.html` record.
- An instance in a locked frame follows a change of its main.

## Operations

### CANVAS-COMP-016: Create a component from an element

`{ type: 'createComponent', id, name, description?, props?, code?, from: { frame, element }, inferProps? }`

Marks the element as the main in place, keys it, takes its CSS (CANVAS-COMP-014) and, when the
element binds nothing and `inferProps` is not `false`, infers props (CANVAS-COMP-018).

Refused with `invalid_value` for `html`, `head` or `body`, an element that is already a main, an
instance ("detach it first"), or an element inside an instance ("edit its main, or detach");
`locked` under a lock; `too_large` past 500 components. `apply` returns `component.created`;
`canvas.component(id)` lists the inferred props.

**Acceptance:**

- Creating from a card gives a main with `data-uo-component`, part keys, and inferred props
  that `component(id)` lists.
- Creating from an element inside an instance is refused with `invalid_value`.

### CANVAS-COMP-017: Create a component from HTML

`{ type: 'createComponent', id, name, description?, props?, code?, from: { html, css?, width?, height?, frame, page?, x?, y? }, inferProps? }`

Puts the main in a new frame (id `frame`) on the page named "Components", made with id `page`
when the tab has none (refused with `invalid_value` when it is needed and not given). The frame
is `width` × `height` (default 480 × 240), at `x`, `y` (default right of the page's frames), named
after the component. Its document holds the component's head tags, its source style, and a body
with `margin:0;padding:24px;background:transparent`. The HTML must hold one element (several are
wrapped in a `<div>`). A table part is placed inside the table markup it needs. Nothing else is
placed: write `<uo-use>` or use `insertInstance` for that.

**Acceptance:**

- Creating from HTML on a tab without a "Components" page creates that page and one frame.
- A `<tr>` component's frame holds it inside `<table><tbody>`.

### CANVAS-COMP-018: Inferred props

For a main with no bindings, the engine binds up to 12 props: in document order, skipping
`style`, `script`, `svg` and nested instances, for each element that binds nothing and is no slot:
`img[src]` gets `src:<own name or image>`; `a[href]` gets `href:<own name>-link` or `link`; an
element with text and no child elements gets its text bound to its own name or its role. Its own
name is `data-name`, else its last class that is not a utility class (a class with `: [ ] / .`, a
leading `-`, or a Tailwind-style prefix such as `text-`, `p-`, `flex`), shorter than 30
characters. Its role, from the nearest ancestor up to the main: `h1`–`h6` title; `button`, `a`,
`label`, `summary` label; `li` item; `figcaption`, `caption`, `small` caption; `blockquote` quote;
`time` date; `th` heading; `td` cell; the main itself label; otherwise text. Repeated names get
`-2`, `-3`, ….

**Acceptance:**

- A card with `h2`, `p`, `img` and `a` gets props `title`, `text`, `image`, `link` and `label`.
- A thirteenth candidate is not bound.

### CANVAS-COMP-019: Update a component

`{ type: 'updateComponent', component, name?, description?, code?, props?, html?, find?, replace?, css?, head?, expectedRev?, main?: { frame, page? } }`

- `html` rewrites the main (CANVAS-COMP-013 step 3). `find` + `replace` edits the template text:
  refused with `not_found` when `find` is not there (saying whether it is in the CSS) and with
  `invalid_value` when it is there more than once. `css` replaces the stylesheet whole.
- `expectedRev` different from `rev` refuses with `conflict`.
- A component with no main gets a new main from its template, in a new frame `main.frame` on the
  Components page (as CANVAS-COMP-017).
- `code: null` clears it.
- A library component (`source.kind: 'library'`) refuses with `linked`; a deleted one with
  `deleted`.
- The impact is in the `frame.html` records with `cause: 'component'`; `componentUsages` gives it
  beforehand.

**Acceptance:**

- `find` matching twice is refused with `invalid_value`.
- An update with `expectedRev` one behind is refused with `conflict`.
- A rename alone leaves `rev` and every frame as they were.

### CANVAS-COMP-020: Insert an instance

`{ type: 'insertInstance', frame, component, props?, to? }`

`to` is a place (CANVAS-EL: `{ element, place }`, `place` one of `before`, `after`, `first`,
`last`); without it, the instance goes last in the body. Props are checked as in
CANVAS-COMP-006 (`invalid_value`, `not_found` for an unknown prop). A deleted component is refused
with `deleted`. The new root's element id is the first in the `frame.html` record's `elements.added`.

**Acceptance:**

- Inserting `after` an element puts the instance right after it, with its props.
- Inserting a deleted component is refused with `deleted`.

### CANVAS-COMP-021: Change instances

`{ type: 'changeInstances', frame, changes: [{ instance, props?, overrides?, reset?, detach? }] }`

- `props` merges over the instance's; `''` clears one back to the component's value.
- `overrides` merges per part key over the existing part override.
- `reset: true` clears every prop and override; a list of part keys clears those parts.
- `detach: true` detaches it (CANVAS-COMP-022).
- Changes apply innermost first. An instance of a deleted component takes only `detach`
  (`deleted` otherwise). An unknown instance id is `not_found`.

**Acceptance:**

- `{ props: { label: '' } }` removes `label` from `data-uo-props`.
- `reset: ['k3']` removes only part `k3`'s override.
- Changing two instances in one operation is one batch with one reverse.

### CANVAS-COMP-022: Detach

Detaching makes an instance plain markup with the look it has: `data-uo-instance`, `-rev`,
`-props`, `-overrides` and every `data-uo-part` of its own elements are removed, and its root gets
`data-uo-detached-from="<component id>.<rev>"`. Instances of other components inside it stay
instances. The frame keeps a frozen copy of the component's CSS at that revision, scoped to that
mark, as `<style data-uo-detached-css="<id>.<rev>">` in its head: one per component revision per
frame, removed when no element in the frame carries the mark. Head tags the component brought stay
as the frame's own. Element ids are kept.

`{ type: 'detachAllInstances', component }` detaches every instance on the tab.

**Acceptance:**

- A detached instance looks the same in the render form and has no instance attributes.
- Detaching two instances of one component in one frame adds one detached stylesheet.
- A change to the main after a detach does not reach the detached element.

### CANVAS-COMP-023: Rename, describe, link to code

`updateComponent` with only `name`, `description` or `code` changes those fields; they are
undoable like any operation. Instances refer by id, so they keep working. `name` follows
CANVAS-COMP-001.

**Acceptance:**

- Renaming and then applying the reverse restores the old name.

### CANVAS-COMP-024: Soft delete and restore

`{ type: 'deleteComponent', component }` sets `status: 'deleted'` and changes **no frame**:

- Its instances keep their markup and stop following (no reconcile, no propagation, no props or
  overrides: `deleted`); detaching still works. Their stylesheet is still in the render form.
- New uses are refused: `insertInstance` with `deleted`, `<uo-use>` left out with
  `deleted_component`.
- Its main is ordinary markup of its frame (CANVAS-COMP-002).
- A component built from it keeps rendering it as it was.
- Its name is free for a new component.

`{ type: 'restoreComponent', component }` makes it active again under its name, or
`<name> (restored)` (then `(restored 2)`, …) when that is taken. Its main is the element still
carrying its marker, read through a fold so edits made meanwhile become a new revision; with
none, a main is written from the definition (`main: { frame, page? }` required then, else
`invalid_value`). A library component restores with no main.

**Acceptance:**

- Deleting a component leaves every frame's source byte for byte.
- After restoring, editing the main reaches the instances again.
- Restoring when another component took the name gives `<name> (restored)`.

### CANVAS-COMP-025: Nesting limits

- A template that contains its own component directly or through others, or a chain of templates
  more than 8 deep, is refused when it is created or updated (`nesting`).
- Instances nest at most 32 deep in a frame, slot content included; deeper ones render nothing
  with `too_deep`.
- A component cannot pass its props on to a component nested in its template: the nested one
  takes fixed values, or the place is a slot each instance fills.

**Acceptance:**

- Updating Card's template to contain `<uo-use component="Card">` is refused with `nesting`.

### CANVAS-COMP-026: Issues

Warnings come back in `apply`'s `issues` as `{ code, message, frame?, element?, id? }`
(`id` the component; CANVAS-AGENT-024), never silently: `unknown_component`,
`deleted_component`, `unknown_prop`, `invalid_prop_value`, `nesting_cycle`, `too_deep`,
`empty_template`, `ignored_attribute`, `unclosed_use`, `library_ambiguous`, `css_not_kept`,
`css_unmatched`, `css_not_read`, `binding_carried`, `prop_unbound`, `theme_not_added`
(CANVAS-COMP-029), and `supplied_block` (CANVAS-EL-011). Each message says what is valid.

**Acceptance:**

- An unknown prop's message lists the component's props.

## Reads

### CANVAS-COMP-027: Reads for agents and the editor

- `canvas.components({ query?, status? })`: the catalog, `[{ id, name, description, signature,
use, rev, main, source, status, usage: { instances, frames } }]`, `use` a ready
  `<uo-use component="Name" …>` with every prop at its default. Usage counts come from one scan of
  the tab's frames for instance markers, without parsing (kept per frame until it changes).
- `canvas.component(id)`: the definition (CANVAS-COMP-001) plus `parts: [{ key, tag, bindings,
slot?, condition? }]`.
- `canvas.componentUsages(id)`: `[{ frame, page, instance, nested, props, overriddenParts,
deleted }]`.
- `canvas.instances(frame)`: every instance in a frame, the same shape.
- `canvas.componentRevisions(id, { full? })` (CANVAS-COMP-012).
- `canvas.componentPreview(id, { props? })`: the render-form document of a preview sheet, laid out
  by the browser: one cell per prop combination (a value, or a list of values to compare; at most
  12 cells), 720 px wide, cells 170 px high, growing to fit; it posts its laid-out size as
  `uo:preview-size`. The default is one cell at the defaults.
- `canvas.componentCandidates({ limit?, minOccurrences?, minFrames? })` (defaults 12, 2, 1):
  repeated structures worth making components. An element's shape is its tag, sorted classes and
  child shapes (ignoring text; `style` and `script` skipped; none past 200 elements). Groups of
  equal shape are ranked by size × count; elements inside a reported group are not reported again.
  Each candidate: `{ suggestedName, occurrences, frames, elementsEach, sampleText, example: { frame,
element }, shape }` (shape cut to 160 characters).
- The agent form (CANVAS-EL-010) shows outermost instances as `<uo-use>` with their props, part
  overrides and slot content, unless asked for written-out components; render-supplied blocks are
  absent in both.

**Acceptance:**

- `components()` reports the instance count of a component used three times in two frames as
  `{ instances: 3, frames: 2 }`.
- `componentPreview(id, { props: { tone: ['primary', 'ghost'] } })` returns a document with two cells.
- Two frames each holding the same card shape give one candidate with `occurrences: 2`.
- The agent form of a frame with an instance holds `<uo-use component="…">`, and writing it back
  unchanged leaves the source byte for byte.

## Libraries

### CANVAS-COMP-028: Publishing a library

A canvas tab becomes a library by publishing. Its publication is kept in its file:
`{ version, published: { by, at }, components: [snapshot], tokens: [token], assets: [asset id] }`.
A snapshot is `{ id, name, description, template, css, rawCss, head, props, slots, code, version,
nested: [{ component, library? }] }`: `version` is the publication version at which the snapshot
last changed, `nested` the components it is built from (with the library tab for ones this tab
itself uses from another library). `tokens` are the tokens the published components name, alias
targets included, with their theme values by theme name (CANVAS-TOKEN). `assets` are the assets
their markup and CSS name (CANVAS-MODEL), which consumers copy.

- `{ type: 'publishLibrary', components? }` publishes all active own components, or the named ones
  with what they are built from. A snapshot that differs from the published one (any field but
  `version`) is `changed`; one not published before `new`; others `unchanged`. Publishing all drops
  components the tab no longer has (`removed`). `version` goes up by one when anything changed;
  publishing nothing new changes nothing. Library components this tab uses from another tab are
  not republished from here.
- `{ type: 'unpublishLibrary' }` removes the publication. Tabs using it keep their components.
- `canvas.publishPreview({ components? })`: `[{ component, name, change }]`.
- `canvas.publication()`: the publication, or `null`.

**Acceptance:**

- Publishing twice with no change in between leaves `version` as it was.
- Changing one component and publishing raises `version` by one and only that snapshot's `version`.
- Unpublishing leaves every consumer tab's components and frames unchanged.

### CANVAS-COMP-029: Using a library component

The app gives each canvas handle the publications of the other canvas tabs of its workbook:
`canvas.setLibraries([{ tab, name, publication }])`. This is not an operation and is not stored.

- `{ type: 'useLibraryComponent', library, component }` adds a **linked definition with no main**:
  the snapshot's fields, the same id, `rev: 1`, `source: { kind: 'library', tab, component,
version }`, and what it is built from (from its own library or the one `nested` names). No frame
  is written. A name taken by one of this tab's components gets `" (library)"`, then
  `" (library 2)"`, …. An id that is this tab's own component from elsewhere is refused with
  `id_clash`, before anything is written. A library not supplied is `not_found`.
- **Tokens travel**: each published token the component names that this tab lacks is created with
  its values; themes it names that this tab lacks are created while there is room
  (CANVAS-TOKEN-004), else those values are left out with the issue `theme_not_added`. A same-named token here is left alone.
- **Assets travel**: each asset it names that this tab lacks is copied; an asset id already used
  here for different bytes is copied under a new id and the references rewritten.
- **Resolve on write**: a `<uo-use>` (or a pasted instance) naming a component this tab lacks is
  looked up in the supplied publications and adopted in the same batch. A component of this tab
  always wins the name. A name published by two libraries is `library_ambiguous`, settled by
  `useLibraryComponent` naming the library.
- A linked definition is read-only here: `updateComponent` and `restoreComponentVersion` are
  refused with `linked`. Instances take props and overrides as usual.

**Acceptance:**

- Using a library Card that nests Button adds both, linked, with no frame written.
- Writing `<uo-use component="Card">` on a tab without Card adopts it from the supplied library.
- A colour token Card names is created on the consumer; an existing token of that name keeps its value.
- Updating a linked component is refused with `linked`.

### CANVAS-COMP-030: Updates and pulling

Publishing never changes another tab.

- `canvas.libraryLinks()`: `[{ component, library, version }]` for every linked definition.
- `canvas.libraryUpdates()`: with the supplied publications, `[{ component, name, library, from,
to }]` for each link whose library has a newer snapshot, and `[{ library, missing: true }]` for a
  library that is no longer supplied (tab deleted or unpublished).
- `{ type: 'pullLibrary', library, components? }` brings links up to the publication: the whole
  closure is checked first (an id clash or no room refuses with nothing written), new
  dependencies are adopted, older links take the snapshot as a new local revision (`rev` + 1, with
  history), tokens and assets they start naming are carried, and their instances follow
  (CANVAS-COMP-015). A link deleted on this tab is frozen and skipped.
- **Update everywhere** is the app applying `pullLibrary` to every other canvas tab of the workbook
  that links to the library and is behind. Each tab's pull is one batch and one undo step on that
  tab. The app reports per tab: the components updated and the frames changed.

**Acceptance:**

- After a library publishes a change, a consumer's `libraryUpdates()` lists it; after
  `pullLibrary`, it does not, and every instance shows the change.
- Undoing the pull on the consumer restores its definitions and frames.
- Update everywhere over three consumer tabs, one up to date, pulls into two.

### CANVAS-COMP-031: Copy import from another workbook

`{ type: 'importComponents', source: { workbook, tab }, components: [snapshot], tokens?, assets? }`
copies components, with what they are built from, from a canvas tab of another workbook (or a
`.uoffice` file, CANVAS-IO). `workbook` and `tab` are that file's and tab's names, recorded as
`source: { kind: 'copy', workbook, tab, at }`. Each copy is an own component of this tab with a
main written on its Components page (the operation carries the new frame and page ids), ids kept,
names deduped as in CANVAS-COMP-029 with `" (imported)"`. Tokens and assets are carried as in
CANVAS-COMP-029. Deleted components it is built from come along still deleted, with no main. A
copy is never updated from its source: importing again makes new copies unless the ids match
copies already here from the same source, which are then updated as new revisions. An id that is
this tab's own component from elsewhere is refused with `id_clash`.

**Acceptance:**

- Importing Card from another workbook makes an editable component with a main and a copy source
  naming that workbook and tab.
- A link between workbooks is never resolved: `libraryUpdates()` does not list copies.

### CANVAS-COMP-032: Unlinking a library component

`{ type: 'unlinkComponent', component, main: { frame, page? } }` makes a linked definition an own
component of this tab: `source` becomes a copy record of the library tab's name, and a main is
written on the Components page. Its instances are unchanged. Used when a library is gone, or to
fork a component.

**Acceptance:**

- After unlinking, `updateComponent` on it succeeds and `libraryLinks()` no longer lists it.

### CANVAS-COMP-033: In the file

The canvas file's `components` section (CANVAS-MODEL-002) lists every definition, deleted ones
included, as `Component`: the fields of CANVAS-COMP-001, plus `revisions` (the kept revisions of
CANVAS-COMP-012, oldest first) and `nextPart` (the part key counter of CANVAS-COMP-013). Library
links are definitions' `source`. The `publication` section is CANVAS-COMP-028's publication, or
`null`. Instances are in frame sources. Opening a file reads all of it back; `toJson()` after
`fromJson()` gives the same definitions.

**Acceptance:**

- A tab with components, a deleted component, a library link and a publication round-trips
  through `toJson()` and `fromJson()` unchanged.

## The editor

### CANVAS-COMP-034: Assets in the layers panel

The left pane (CANVAS-STAGE-001) has tabs **Layers**, **Assets** and **Tokens** (CANVAS-TOKEN-013).
Assets lists this tab's components, then a section per library tab of the workbook with what it
publishes and this tab does not use yet:

- Search; a card per component with a live preview (the preview sheet in a sandboxed iframe, no
  pointer input, in a fixed-height well, scaled to fit, refitting on `uo:preview-size`, keyed by
  the component's `rev` and the tab's token values); a linked component wears a book mark.
- Click places it: after the selected element, else at the end of the selected frame, else in a
  new frame named after it on the current page. Dragging a card places it into the frame under
  the pointer, or as a new frame on empty canvas. A locked target says "That layer is locked.".
  A library card is adopted, then placed, on drop.
- A card's menu (its "…" and right-click): Insert instance, Rename (inline; not for linked), Go
  to main (linked: Open library tab), Publish to library…, Pull update, Detach all instances,
  Delete component (with the confirmation "Nothing changes in your designs: its instances keep
  their look and stop following it, and the main stays as an element. You can restore it from any
  of its instances.").
- At the top, what waits: "N unpublished changes" with Publish (opens a checklist with New /
  Changed / Published and Stop sharing), "N library updates" with Update all, and on a library
  tab "N tabs are on an older version" with Update everywhere. The tab label shows a dot while
  something waits.
- "Import from another workbook…" lists local workbooks and lets the person pick a `.uoffice`
  file, then the components of one canvas tab with previews, Select all, and "Already here"
  greyed.
- Empty: "No components yet. Right-click any element and choose Create component."

**Acceptance:**

- Clicking a card with an element selected inserts an instance right after it.
- Dropping a library card on a frame adopts the component and places an instance in that frame.

### CANVAS-COMP-035: The design panel and the element menu

- The design panel (CANVAS-EDIT) starts with a component section when the selection is a main or
  inside an instance (an instance wins over the main around it). Instance: "Instance", Select the
  whole instance, a field per prop (text field; link field with placeholder `https://…`; image
  picker; enum select; boolean switch), Reset this element, "Reset all (N)", Detach, Go to main.
  Instance of a deleted component: "Main component deleted", Restore component, Detach. Main:
  "Main", "Changes here reach N instances." (or "No instances yet."), a description field
  ("When should this be used?"), its props, Make a prop and Make a slot for the selected element
  (named from `data-name`, else its last class, else its tag; an `img` binds `src`).
- The element menu: Create component (⌘⌥K; named at once from `data-name`, else its first class,
  else its tag, in title case, `" 2"`, `" 3"` … when taken), Go to main component, Reset
  overrides, Detach instance, Restore component.
- The layers list marks mains and instances with their own glyphs.

**Acceptance:**

- ⌘⌥K on a `.price-card` makes a component named "Price Card".
- Typing in an instance's text prop field changes `data-uo-props`, one undo step per burst.

### CANVAS-COMP-036: Undo steps

Each operation in this file is one batch and one undo step, its propagation included. The editor
joins typing in a prop field, or in a main's text, into one step per burst as for other typing
(README). A library pull is one step on the tab it changes; Update everywhere is one step on each tab.

Kinds emitted (CANVAS-AGENT-002): `component.created` (create, use from a library, import),
`component.changed` (definition, rename,
description, detach of the last instance, unlink), `component.deleted`, `component.restored`,
`library.published` (publish and unpublish), `library.pulled`, and `frame.html` with
`cause: 'component'` or `'library'` for each frame rewritten by propagation or a pull.

**Acceptance:**

- One undo after `updateComponent` restores the definition and every instance.
