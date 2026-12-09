# Slides: specifications

A slides tab is a deck of slides that opens and saves PowerPoint files (decision 0039). People
build it in the editor, and AI agents build it through the same engine API. As on the canvas,
every feature is an engine read or operation first, and then what the editor shows. The list of
features, with the phase that brings each one, is `catalogue.md`.

| File          | Prefix          | What it covers                                                                                                                                                   |
| ------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.md`    | `SLIDES-MODEL`  | The deck, slide size, masters, layouts, slides, placeholders and inheritance, sections, notes, headers and footers, custom shows, assets, fonts, the native file |
| `shapes.md`   | `SLIDES-SHAPE`  | Objects on a slide: shapes, geometry, position, fill, line, effects, pictures, media, groups, connectors, kept objects, arranging                                |
| `text.md`     | `SLIDES-TEXT`   | Text bodies: runs, paragraphs, lists, text box properties, AutoFit, fields, links, text operations, style inheritance                                            |
| `theme.md`    | `SLIDES-THEME`  | Colours and their modifiers, theme fonts, effect and style matrices, backgrounds, built-in themes                                                                |
| `tables.md`   | `SLIDES-TABLE`  | Tables and table styles                                                                                                                                          |
| `charts.md`   | `SLIDES-CHART`  | Charts on slides, from the sheets engine                                                                                                                         |
| `render.md`   | `SLIDES-RENDER` | Layout, the display list, measuring text, the painter, fonts, pictures of slides                                                                                 |
| `motion.md`   | `SLIDES-MOTION` | Transitions and animations: what the deck stores, how they play, Morph, the transition contract                                                                  |
| `show.md`     | `SLIDES-SHOW`   | The slide show, presenter view, show settings, timings, video and HTML exports                                                                                   |
| `pptx.md`     | `SLIDES-PPTX`   | PowerPoint files in and out, and what is kept                                                                                                                    |
| `agents.md`   | `SLIDES-AGENT`  | What agents read and write: summaries, revisions, the operation schema, previews, lint                                                                           |
| `plugins.md`  | `SLIDES-PLUGIN` | Agents' transitions, scenes and effects: contracts, storage, sandbox, fallbacks                                                                                  |
| `editor.md`   | `SLIDES-EDIT`   | The editor: views, panes, selection, handles, text editing, guides, clipboard                                                                                    |
| `ribbon.md`   | `SLIDES-RIBBON` | The chrome and every ribbon tab, after PowerPoint for the web                                                                                                    |
| `workbook.md` | `SLIDES-TAB`    | The slides tab in a workbook: storage, changes, menus, address, exports                                                                                          |

The engine files (`model`, `shapes`, `text`, `theme`, `tables`, `charts`, `pptx`, `agents`, and
the stored parts of `motion`) are written in full now, for Phase 2. `render`, `editor`, `ribbon`,
`workbook`, `show`, the playing parts of `motion`, and `plugins` set the rules their phase builds
on. Each is completed with acceptance criteria before its phase starts, as the root README
asks.

## Conventions for every file

**The handle.** `@usual-office/core/slides` exports `Deck`. One handle holds one slides tab.
`Deck.create()` makes a new deck (SLIDES-MODEL-001). `Deck.fromJson(json, assetData?)` opens a
native file, and `deck.toJson()` writes one. `Deck.fromPptx(bytes)` opens a PowerPoint file and
`deck.toPptx()` writes one (SLIDES-PPTX). `free()` or `using` releases it.

**Operations.** Every change is an operation `{ type, … }`. `deck.apply(op | op[], context)`
applies one operation, or an array as one atomic batch, where
`context = { author, at, ifRevision? }`:

- `author` is the canvas's (`{ id, kind: 'person' | 'agent', name }`, CANVAS README).
- `at` is the time in milliseconds since the epoch. The engine never reads a clock.
- `ifRevision` is optional, as `{ [slide, layout or master id]: revision }`. When any named one's
  revision is different, the whole batch is refused with `conflict` (SLIDES-AGENT-003).

A batch applies every operation or none. On success, `apply` returns
`{ reverse, changes, issues }`:

- `reverse` is the batch that undoes it, in the order to apply it.
- `changes` are change records (SLIDES-AGENT-002).
- `issues` are warnings that did not refuse the batch, such as text that overflows its shape
  (SLIDES-AGENT-009 lists every issue code).

A refused batch changes nothing and throws `CoreError` with a `code`:

| Code            | Meaning                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `not_found`     | A named object (slide, layout, master, shape, section, asset, comment, show, plugin) is not there |
| `duplicate_id`  | A new object's id is already used in this deck                                                    |
| `invalid_value` | A field is out of its range or the wrong shape                                                    |
| `locked`        | The target is locked against this change (SLIDES-SHAPE-004)                                       |
| `conflict`      | `ifRevision` did not match                                                                        |
| `too_large`     | A size or count limit would be passed                                                             |
| `in_use`        | The target is still used: a layout with slides, an asset that a shape names                       |
| `kept`          | The target is content the engine keeps but does not edit (SLIDES-SHAPE-015)                       |
| `invalid_file`  | The file is not a version 1 deck, or not a PowerPoint file the engine can open                    |

A message after the code says what was wrong.

**Identifiers.** The caller supplies the id of everything it creates: slides, layouts, masters,
shapes, sections, comments, assets, custom shows, animation effects and plugins. Ids are 1–64
characters of `A–Z a–z 0–9 _ -`, unique across all of them in the deck, so a shape id alone
names one shape. In a change they are given in the operations, as CHANGE-ID-001 requires. A
deck opened from a .pptx gets ids worked out from the file (SLIDES-PPTX-003). Two names are not
ids: a notes body is `<slide>:notes`, and a table cell is `<table>:<row>:<column>`, by the row's and column's ids
(SLIDES-TABLE-001). The `:`
keeps them apart from every id.

**Field names.** As on the canvas: a field that names an object is the object's kind (`slide`,
`layout`, `master`, `shape`, `section`, `asset`, `comment`), `slides` and `shapes` for lists,
and `id` for the object an operation creates. In reads an object's own id is `id`.

**Numbers and units.** Every number must be finite.

- Positions, sizes, insets and offsets are CSS pixels, 1/96 inch. One pixel is 9,525 EMU, and
  the engine keeps the nearest whole EMU. A widescreen slide is 1280 × 720.
- Font sizes are points, to 0.01 pt, from 1 to 4,000. Line widths are points, from 0 to 1,584.
  Character spacing is points, from −4,000 to 4,000.
- Angles are degrees. Fractions are numbers from 0 to 1 (a 75% luminance modifier is `0.75`),
  except where a field says it can go past 1.
- Durations and delays are milliseconds.
- A colour is SLIDES-THEME-002's: `#rrggbb`, or an object naming a theme colour or a fixed colour
  with modifiers.

**Reads.** A read is a method on the handle that returns plain JSON and never changes the deck.
A read gives two kinds of values. _Own_ values are what the object itself sets. _Resolved_
values are what it shows after inheritance from its layout, master and theme
(SLIDES-MODEL-008). Each read says which it gives.

**Undo.** The editor keeps the undo stack (at most 100 steps) and applies reverse batches. One
gesture is one batch. Batches join a step as on the canvas: same join key, within 1,500 ms.

**Browser-only facts.** Text needs measures from the browser (SLIDES-RENDER-002). Without
measures the engine still applies operations and gives every read except layout, the display
list, and the issues that depend on layout. Those need a measurer.

**Out of scope here.** Live collaboration, presence, accounts, sharing, server rendering, MCP
servers and agent runners belong to the hosted product (decision 0039). This spec gives them
engine reads and operations, and nothing more.

**Acceptance.** Each requirement ends with criteria a test can check. Engine requirements are
tested in `spec/acceptance/slides-*.test.ts` through the Node wasm loader, with the .pptx corpus
in `spec/slides/corpus/` (`corpus/README.md`). Editor requirements are tested in
`spec/acceptance/slides-*.spec.ts` in Chromium.
