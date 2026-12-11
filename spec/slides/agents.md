# Slides: agents

What agents read and write, and what keeps their work safe next to people's. The model is the
canvas's (spec/canvas/agents.md): authors on every batch, change records, revisions, conflicts,
dry runs and compact reads. Agents mostly fail because they cannot see what they made, so a deck
also gives them pictures of it, and a lint (Phase 5).

### SLIDES-AGENT-001: Authors

Every batch's `context.author` is stored where the batch leaves a mark: a slide's, layout's or
master's `updatedBy` and `updatedAt`, a comment's author, and each change record. The rules for
authors are CANVAS-AGENT-001's.

**Acceptance:**

- After an agent's batch on `s2`, `deck.slide('s2')` gives `updatedBy` with the agent's id and
  `kind: 'agent'`.

### SLIDES-AGENT-002: Change records

Each successful batch returns change records, plain JSON with no text content:

| Kind                                                         | Fields                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `deck.meta`                                                  | `fields` (`size`, `properties`, `sections`, `shows`, `headerFooter`, `showSettings`)      |
| `slide.created`, `slide.removed`                             | `slide`, `index`                                                                          |
| `slide.moved`                                                | `slides`, `to`                                                                            |
| `slide.meta`                                                 | `slide`, `fields` (`hidden`, `layout`, `background`, `transition`, `advance`, `colorMap`) |
| `shape.created`, `shape.removed`                             | `shape`, `on`, `kind`                                                                     |
| `shape.changed`                                              | `shape`, `on`, `fields`                                                                   |
| `text.changed`                                               | `target`, `on`                                                                            |
| `animation.changed`                                          | `slide`, `effects`                                                                        |
| `layout.*`, `master.*`                                       | as the slide kinds, with `affects`: the slides that show the change                       |
| `theme.changed`                                              | `theme`, `affects`                                                                        |
| `asset.added`, `asset.removed`, `font.added`, `font.removed` | the id                                                                                    |
| `comment.*`                                                  | as CANVAS-COMMENT's                                                                       |

`on` is the slide, layout or master. A batch that changes nothing returns no records and moves
no revision.

**Acceptance:**

- A batch that types into `s1-1` and moves `s1-2` returns one `text.changed` and one
  `shape.changed` with `fields: ['x', 'y']`.
- Changing the master title style returns `master.changed` whose `affects` lists every slide.

### SLIDES-AGENT-003: Revisions

Each slide, layout and master has a `revision`: 1 when it is created, and up by exactly 1 for
each batch that changes it, its objects, its text, its notes, its animations or its transition.
The deck has a revision: 0 when created, up by 1 for each batch that changes anything. A change
to a layout, master or theme does not move the revisions of the slides that show it, which its
records' `affects` names. Revisions are kept in the native file.

**Acceptance:**

- A new slide has revision 1; two batches editing its title make it 3.
- Editing `l2` moves `l2`'s revision and not that of the slides on `l2`.

### SLIDES-AGENT-004: Conflicts by revision

`context.ifRevision` names slides, layouts or masters with the revisions the caller read. If any
differs, the batch is refused with `conflict` and `details.revisions: [{ id, revision }]`, the
current revisions of those that differed. One that does not exist is `not_found`. As on the
canvas, an agent passes the revisions it read, and a person's gesture passes the ones the editor
showed when it began.

**Acceptance:**

- Read `s2` at 4; another batch makes it 5; a batch with `ifRevision: { s2: 4 }` is refused with
  `conflict` and `details.revisions: [{ id: 's2', revision: 5 }]`.

### SLIDES-AGENT-005: Dry run

`deck.dryRun(ops, context)` checks a batch and returns what `apply` would (`changes`, `issues`,
and the refusal it would throw), and changes nothing.

**Acceptance:**

- A dry run of a valid batch returns its records, and `deck.revision()` is unchanged.

### SLIDES-AGENT-006: Describing a slide

`deck.describe(slide, options?)` gives a compact view of a slide for an agent's context: the
slide's id, layout, revision, background, transition, and each object front to back as one line
with its id, kind, name, placeholder type, box, rotation, resolved fill colour and the first 200
characters of its text, then its animations in order. `options.text: 'full'` gives all the text.
`deck.describe()` with no slide gives every slide's line from `deck.summary()` and the deck's
theme colours and fonts. A describe stays under 4,000 characters for a slide of up to 50
objects with the default options.

**Acceptance:**

- `deck.describe('s1')` of a new deck names `s1-1` as an empty `ctrTitle` with its box.

### SLIDES-AGENT-007: Selectors

`deck.select(selector)` gives the ids of the objects that match, in slide and stacking order:

| Selector                                                                    | Matches                                          |
| --------------------------------------------------------------------------- | ------------------------------------------------ |
| `#s256-4`                                                                   | The object with that id                          |
| `slide(3)`, `slide(#s257)`                                                  | The objects of the third slide, or of that slide |
| `[kind=picture]`, `[placeholder=title]`, `[name="Logo"]`, `[name^="Chart"]` | By field                                         |
| `:text("Revenue")`                                                          | Objects whose text contains it, ignoring case    |
| `layout(#l2)`, `master(#m1)`                                                | The objects of a layout or master                |

Parts join with a space (within) and a comma (either). A selector that does not parse is refused
with `invalid_value` and the position of the fault.

**Acceptance:**

- `deck.select('slide(2) [placeholder=title]')` gives the second slide's title.
- `deck.select('[kind=picture], :text("Q3")')` gives both kinds, in order.

### SLIDES-AGENT-008: The operation schema

`contracts/ops/slides.op.schema.json` is a JSON schema of every operation, generated from the
engine's types, as `contracts/ops/sheets.op.schema.json` is. Each operation has a description and an
example. A test checks that every example applies to a new deck, or to the fixture it names.

**Acceptance:**

- Every operation type the engine accepts is in the schema, and every example applies.

### SLIDES-AGENT-009: Issues

`apply` returns issues that do not refuse the batch, and `deck.issues(slide?)` gives the current
ones:

| Code              | When                                                                 |
| ----------------- | -------------------------------------------------------------------- |
| `overflow`        | Text does not fit its shape and AutoFit is off (needs a measurer)    |
| `off_slide`       | An object lies wholly outside the slide                              |
| `autofit_pending` | AutoFit could not be worked out without a measurer (SLIDES-TEXT-006) |
| `missing_asset`   | An object names an asset whose bytes are not here                    |
| `missing_font`    | Text is drawn with a substitute font (SLIDES-MODEL-016)              |
| `approximated`    | An object is drawn approximately                                     |
| `kept_changed`    | A kept object was resized, which PowerPoint may lay out again        |

Each issue is `{ code, slide, shape?, message }`.

**Acceptance:**

- Typing past the bottom of a 100 px text box with AutoFit off returns `overflow` for it.

### SLIDES-AGENT-010: Lint (Phase 5)

`deck.lint(options?)` checks a deck the way a careful designer would, with precise and
machine-readable findings `{ code, severity, slide, shape?, message, fix? }`, where `fix` is a
batch that would fix it when one is certain:

| Code                | Finding                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `text_overflow`     | Text overflows its shape, or shrinks below 60%                                           |
| `low_contrast`      | Text against what is behind it is below WCAG AA (4.5:1, or 3:1 from 18 pt or 14 pt bold) |
| `outside_safe_area` | An object is outside the slide less 5% at each edge, or off the slide                    |
| `missing_alt_text`  | A picture, chart, media or scene without alt text that is not decorative                 |
| `missing_title`     | A slide without a title; duplicate titles                                                |
| `reading_order`     | The order a screen reader reads differs from top-to-bottom, left-to-right placement      |
| `missing_font`      | A family drawn with a substitute                                                         |
| `small_text`        | Text below 12 pt on a slide (not notes)                                                  |
| `frame_budget`      | A scene, effect or transition that drops frames (SLIDES-PLUGIN-009)                      |

`options` picks codes and slides. The Accessibility checker (SLIDES-RIBBON-008) shows the
accessibility codes.

**Acceptance:**

- Grey 9 pt text on white gives `low_contrast` and `small_text` for that object.

### SLIDES-AGENT-011: Pictures of the deck (Phase 5)

Agents see what they made through the same painter people see (SLIDES-RENDER):

- `renderSlide(slide, { width, step?, time?, prompts? })` gives a PNG of a slide at a build step
  and time of its animations;
- `renderTransition(slide, { at: [0, 0.25, 0.5, 0.75, 1], width })` gives a contact sheet of the
  transition into a slide;
- `renderDeck({ width, columns })` gives a contact sheet of every slide.

They run in a browser, in the app or a headless one, and are deterministic.

**Acceptance:**

- `renderSlide` twice with the same arguments gives the same bytes.

### SLIDES-AGENT-012: Comments

Comments are threads on a slide, at a point on it, or on an object, as CANVAS-COMMENT's are:
`addComment`, `replyComment`, `editComment`, `deleteComment`, `resolveComment`, with mentions.
They are read from and written to PowerPoint's modern comments, with their authors, and legacy
comments are read.

**Acceptance:**

- A corpus file's modern comment thread opens with its replies and authors, and saves back.

### SLIDES-AGENT-013: The design context

`deck.designContext()` gives what an agent needs to build on the deck's design instead of
guessing: the theme's colours resolved, its fonts, each layout with its placeholders' boxes and
types, the text styles' sizes by level, the slide size and the table and shape styles. Agents
should use theme colours and placeholders, and `describe` marks objects that use neither.
`deck.themes()` gives its themes alone.

**Acceptance:**

- `deck.designContext()` of a new deck lists eleven layouts and the Usual theme's twelve
  colours.

### SLIDES-AGENT-014: The agent API, in engine terms (Phase 5)

The hosted product gives agents tools. Each is one or a few engine calls, so this repository
defines the calls and the hosted product defines the tools:

| Tool                    | Engine                                                   |
| ----------------------- | -------------------------------------------------------- |
| read deck               | `summary`, `describe`, `designContext`, `select`, `text` |
| apply operations        | `apply` with `ifRevision`, or `dryRun`                   |
| render a preview        | SLIDES-AGENT-011                                         |
| lint                    | SLIDES-AGENT-010                                         |
| list and create plugins | SLIDES-PLUGIN-002, -008                                  |
| export                  | `toPptx`, PDF, video, the one-file show (SLIDES-SHOW)    |

Every agent edit is one batch with its author, so it is one undo step and stays in the history.

**Acceptance:**

- An agent test drives a deck through these calls alone: it makes three slides, describes them,
  fixes a lint finding and saves a .pptx that opens again.
