# Slides: text

Text in shapes, text boxes, placeholders, table cells and notes. A text body is DrawingML's
`txBody`: properties of the body, then paragraphs of runs. Text is counted in UTF-16 code units,
as the documents engine counts it (`spec/docs/engine.md`) and as JavaScript's `length` does.

### SLIDES-TEXT-001: Text bodies

A shape, text box, placeholder or table cell has a text body. So does every slide's notes,
named `<slide>:notes`. A body has `properties` (SLIDES-TEXT-005), an optional list style (its
own levels 1 to 9, SLIDES-TEXT-012) and one or more paragraphs. A paragraph has `properties`
(SLIDES-TEXT-003), runs, and the properties of its end mark. A run is one of:

- `{ text, properties? }`, text without line breaks;
- `{ break: true, properties? }`, a line break (`a:br`);
- `{ field, text, properties? }`, a field (SLIDES-TEXT-009).

The body's **plain text** joins paragraphs with `\n`. A line break is `\u000b`, as PowerPoint
writes it to the clipboard, and a field is one `\ufffc`. Offsets into a body (`at`, `from`,
`to`) count that plain text. A body holds at most 100,000 code units and 10,000 paragraphs.

`deck.text(target)` gives the body with own properties. `deck.text(target, { resolved: true })`
gives each paragraph's and run's resolved properties. `deck.plainText(target)` gives the plain
text.

**Acceptance:**

- A body of "Hello" and "World" in two paragraphs has the plain text `Hello\nWorld`, and offset
  6 is the start of "World".
- `deck.text('s9:notes')` for a missing slide is refused with `not_found`.

### SLIDES-TEXT-002: Character properties

A run's `properties`, all optional:

| Property                                             | Values                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `font`, `eastAsianFont`, `complexFont`, `symbolFont` | A family name, or a theme font: `+mj-lt`, `+mn-lt`, `+mj-ea`, `+mn-ea`, `+mj-cs`, `+mn-cs`                                                                                                                                                    |
| `size`                                               | Points                                                                                                                                                                                                                                        |
| `bold`, `italic`                                     | true or false                                                                                                                                                                                                                                 |
| `underline`                                          | `none` or one of DrawingML's 17 styles: `sng`, `dbl`, `heavy`, `dotted`, `dottedHeavy`, `dash`, `dashHeavy`, `dashLong`, `dashLongHeavy`, `dotDash`, `dotDashHeavy`, `dotDotDash`, `dotDotDashHeavy`, `wavy`, `wavyHeavy`, `wavyDbl`, `words` |
| `underlineLine`, `underlineFill`                     | The underline's own line and colour                                                                                                                                                                                                           |
| `strike`                                             | `none`, `single`, `double`                                                                                                                                                                                                                    |
| `baseline`                                           | A fraction of the size: 0.3 for superscript, −0.25 for subscript                                                                                                                                                                              |
| `caps`                                               | `none`, `small`, `all`                                                                                                                                                                                                                        |
| `spacing`                                            | Character spacing in points                                                                                                                                                                                                                   |
| `kern`                                               | The smallest size, in points, that is kerned (0 is never)                                                                                                                                                                                     |
| `fill`                                               | SLIDES-SHAPE-007's fill: solid, gradient, pattern or picture                                                                                                                                                                                  |
| `outline`                                            | SLIDES-SHAPE-008's line                                                                                                                                                                                                                       |
| `effects`                                            | SLIDES-SHAPE-009's shadow, glow and reflection                                                                                                                                                                                                |
| `highlight`                                          | A colour                                                                                                                                                                                                                                      |
| `language`                                           | A BCP 47 tag; `noProof`                                                                                                                                                                                                                       |
| `link`, `hoverLink`                                  | SLIDES-TEXT-010                                                                                                                                                                                                                               |

`color` is accepted as a shorthand for a solid `fill`.

**Acceptance:**

- `formatText { set: { underline: 'zigzag' } }` is refused with `invalid_value`.
- A run with `baseline: 0.3` is drawn raised and smaller (SLIDES-RENDER-002).

### SLIDES-TEXT-003: Paragraph properties

A paragraph's `properties`, all optional:

| Property                                             | Values                                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `level`                                              | 1 to 9 (DrawingML's `lvl` + 1)                                                               |
| `align`                                              | `left`, `center`, `right`, `justify`, `justifyLow`, `distributed`, `thaiDistributed`         |
| `marginLeft`, `indent`                               | Pixels. `indent` is the first line's offset from `marginLeft`, negative for a hanging indent |
| `lineSpacing`                                        | `{ percent }` (1 is single) or `{ points }`                                                  |
| `spaceBefore`, `spaceAfter`                          | `{ percent }` of the line, or `{ points }`                                                   |
| `tabs`, `defaultTab`                                 | Tab stops `[{ at, align: 'left'                                                              | 'center' | 'right' | 'decimal' }]`; the default step in pixels |
| `rtl`                                                | Right to left                                                                                |
| `fontAlign`                                          | `auto`, `top`, `center`, `base`, `bottom`                                                    |
| `eastAsianBreak`, `latinBreak`, `hangingPunctuation` | DrawingML's line-breaking switches                                                           |
| `bullet`                                             | SLIDES-TEXT-004                                                                              |

**Acceptance:**

- `lineSpacing: { percent: 1.5 }` on a paragraph of three lines makes it 1.5 times as tall as at
  1.0, measured in the display list.

### SLIDES-TEXT-004: Bullets and numbering

`bullet` is `{ type: 'none' }`, or:

- `{ type: 'char', char, font? }`, a character, in `font` or the text's font;
- `{ type: 'number', scheme, startAt }`, one of DrawingML's 41 numbering schemes
  (`arabicPeriod`, `arabicParenR`, `romanUcPeriod`, `alphaLcParenBoth`, `circleNumDbPlain`, …),
  from `startAt` (1 to 32,767);
- `{ type: 'picture', asset }`.

Each may set `color` (or follow the text), `size` (`{ percent }` of the text, 0.25 to 4, or
`{ points }`, or follow the text) and `font`. Numbering counts the paragraphs of one level in a
row, and restarts after a paragraph of a lower level or one without numbering, as PowerPoint
counts. `increaseLevel { target, from, to }` and `decreaseLevel` move the paragraphs in a range
one level, between 1 and 9.

**Acceptance:**

- Three paragraphs with `arabicPeriod` show "1.", "2.", "3."; making the second level 2 shows
  "1.", "1." (at level 2), "2.".

### SLIDES-TEXT-005: Text box properties

A body's `properties`:

| Property   | Values                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `insets`   | `{ left, top, right, bottom }` pixels; default 9.6, 4.8, 9.6, 4.8 (0.1 and 0.05 inch)                |
| `anchor`   | `top`, `middle`, `bottom`, `justified`, `distributed`; `anchorCenter` centres the block horizontally |
| `wrap`     | true (wrap in the shape) or false                                                                    |
| `vertical` | `horz`, `vert`, `vert270`, `wordArtVert`, `eaVert`, `mongolianVert`, `wordArtVertRtl`                |
| `rotation` | Degrees the text is turned within the shape; `upright` keeps it upright when the shape turns         |
| `columns`  | `{ count, spacing }`, 1 to 16 columns                                                                |
| `autofit`  | `none`, `{ shrink: { fontScale, lineSpacingReduction } }`, or `resize` (SLIDES-TEXT-006)             |
| `warp`     | One of DrawingML's 41 text warps (`textPlain`, `textArchUp`, `textWave1`, …) with its adjusts        |

A shape's text sits in its geometry's text rectangle (SLIDES-SHAPE-005), less the insets.

**Acceptance:**

- `justified` and `distributed` are drawn at the bottom, as PowerPoint draws them (05-text
  slide 10); `anchorCenter` centres the lines as a block, each where its alignment put it.
- A text box with `anchor: 'bottom'` and one line puts the line's bottom at the box's bottom
  less 4.8 px.
- `columns: { count: 17 }` is refused with `invalid_value`.

### SLIDES-TEXT-006: AutoFit

- `none`: text may overflow the shape. The overflow is drawn, and SLIDES-AGENT-009 reports it.
- `shrink` ("Shrink text on overflow"): when the text is too tall, the engine reduces line
  spacing and then font size, in PowerPoint's steps, to the largest that fits, and stores the
  result as `fontScale` and `lineSpacingReduction`. The text's own sizes do not change. When the
  text fits again, the reduction goes back to none.
- `resize` ("Resize shape to fit text"): the shape's height becomes the text's. With
  `wrap: false` its width does too. The shape grows down, or around its centre or up, as its
  anchor says, as PowerPoint grows it.

A deck opened from a .pptx keeps the file's `fontScale`, `lineSpacingReduction` and sizes until
the text, the box or its formatting changes. Then they are worked out again with a measurer:
`deck.fitText(shape, measurer)` gives the `setBodyProperties` or `updateShape` operations that
bring them up to date (none when they are), and the editor applies them with the edit, in the
same undo step. The values are in the log like any other change, so every copy of the deck gets
the same ones without measuring.

**Acceptance:**

- A 300 × 100 placeholder with `shrink` and ten lines of 24 pt text gets a `fontScale` below 1
  and fits within 100 px in the display list.
- Opening a corpus file with stored `fontScale: 0.85` keeps 0.85 until its text is edited.
- A `resize` text box grows by one line's height when a line is added.

### SLIDES-TEXT-007: Editing text

| Operation                                               | What it does                                                                                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `insertText { target, at, text, properties? }`          | Inserts text, where `\n` starts a paragraph and `\u000b` is a line break. New runs take the formatting at `at`, or `properties`; a paragraph it starts that is still empty ends with that formatting too |
| `deleteText { target, from, to }`                       | Deletes a range. Deleting across a paragraph end joins the paragraphs, keeping the first's properties                                                                                                    |
| `replaceText { target, from, to, text, properties? }`   | Both, as one operation                                                                                                                                                                                   |
| `formatText { target, from, to, set }`                  | Sets character properties on a range; `null` clears one. With `from` equal to `to` it sets the formatting the next typing takes                                                                          |
| `changeCase { target, from, to, case }`                 | Change Case: `sentence`, `lower`, `upper`, `capitalize` or `toggle`, each character keeping its run's formatting                                                                                         |
| `formatParagraphs { target, from, to, set }`            | Sets paragraph properties on every paragraph the range touches                                                                                                                                           |
| `setBodyProperties { target, set }`                     | SLIDES-TEXT-005                                                                                                                                                                                          |
| `setText { target, paragraphs }`                        | Replaces the whole body with structured paragraphs                                                                                                                                                       |
| `setPlainText { target, text }`                         | Replaces the whole body's text, keeping the first paragraph's and first run's formatting for every new one                                                                                               |
| `insertField { target, at, field, link?, properties? }` | SLIDES-TEXT-009                                                                                                                                                                                          |
| `refreshField { target, at, text }`                     | Sets the text the field at `at` shows (a link field's value, SLIDES-TAB-006)                                                                                                                             |

A field is one code unit, so no offset falls inside it. A range that cuts through a surrogate
pair is refused with `invalid_value`. A body that ends up with no
paragraph keeps one empty paragraph.

**Acceptance:**

- `insertText { target: 's1-1', at: 0, text: 'A\nB' }` gives two paragraphs.
- `deleteText` of the `\n` between them joins them into "AB".
- The reverse of `setText` gives back the body, equal in `deck.text`.

### SLIDES-TEXT-008: What text reads give

- `deck.plainText(target)`, SLIDES-TEXT-001.
- `deck.textFormat(target, from, to)`: what the ribbon shows. `run` holds the resolved character
  properties over a range (with `from` equal to `to`, of the run typing there takes: the one
  before the caret, at a paragraph's start the one after it, or an empty paragraph's end mark),
  each left out where the runs differ. `paragraph` holds the properties of the paragraphs the
  range touches, the same way, and `body` the body's AutoFit, anchor, wrap, insets and columns.
- `deck.outline()`: for each slide, its title's plain text and the plain text of its body
  placeholders, by paragraph with levels, as PowerPoint desktop's Outline view lists them.

**Acceptance:**

- `deck.textFormat` over "**bold** plain" gives a `run` without `bold`, and at a caret inside
  "bold" gives `bold: true`.

### SLIDES-TEXT-009: Fields

`field` is `slidenum`, `datetime` or `datetime1` to `datetime13`, `link`, or another DrawingML
field type, which is kept and drawn with its stored text. A `link` field (SLIDES-TAB-006) has its
reference (LINK-REF-001) in `link` and shows its stored text, the reference's `shown` text until
`refreshField` sets the value; in .pptx its type is `usual-office-link:` then the reference as
JSON, which PowerPoint keeps, showing the stored text. `deck.linkFields()` lists the slides' link
fields with their `target`, `at`, `link` and `text`, and `deck.fields(target)` a body's fields
with their `at`, `field`, `link` and `text`.

Copying text in the editor carries its fields: pasting it puts the same fields in with
`insertField`, as PowerPoint does for a slide number. A field of another type is pasted as the text
it shows, and other apps get every field as the text it shows. A slide number field shows the slide's
number (its index plus the first slide number, SLIDES-MODEL-013). A date field shows the time
the caller gives the painter (SLIDES-RENDER-003) in the run's language and the field's format.
The engine never reads a clock. The stored `text` is updated when the deck is saved as .pptx.

**Acceptance:**

- A `slidenum` field on the third slide of a deck numbered from 1 is drawn as "3"; moving the
  slide to the front draws "1".
- `deck.fields` of "Slide ‹#› of ‹link›" gives the `slidenum` field at 6 and the `link` field
  with its reference; inserting them again elsewhere gives the same fields, the number drawn as
  the slide's.

### SLIDES-TEXT-010: Links in text

A run's `link` is SLIDES-SHAPE-018's action, with an optional `tooltip`. A run with a link is
drawn with the theme's hyperlink colour and an underline, unless the run sets its own colour or
underline. After it is followed in the show, it takes the followed-hyperlink colour until the
show ends. `hoverLink` acts on hover.

`setLink { target, from, to, link }` sets the link of a range of text, `link` being
`{ url, tooltip? }`, `{ slide }` (a slide of the deck), `{ jump }` (`first`, `last`, `next` or
`previous`, a jump in the show), or `null` to take it off. A URL is an external relationship of
the slide. `textFormat` gives a range's `link`: the address, `slide:<id>`, `jump:<jump>` or
`none`.

**Acceptance:**

- `setLink` with `{ url: 'https://example.com' }` on "Hello" of "Hello world" makes those five
  characters a link that saves to .pptx as an `a:hlinkClick` with an external relationship.
- A run with `link: { kind: 'url', url: 'https://example.com' }` and no colour is drawn in the
  theme's `hlink` colour.

### SLIDES-TEXT-011: Find and replace

`deck.find(query, options?)` gives every match as `{ target, from, to }`, slide by slide, in
stacking order and then notes. Options: `matchCase`, `wholeWords`, `in` (`'slides'`, `'notes'`
or `'all'`, the default), `slides` (only these). `replaceAll { query, with, …options }` replaces
every match in one batch and returns their count in its change records. Text in kept objects is
found but not replaced.

**Acceptance:**

- With "cat" on two slides and in one note, `deck.find('cat')` gives three matches, and
  `replaceAll { query: 'cat', with: 'dog' }` replaces all three in one batch.

### SLIDES-TEXT-012: Where text formatting comes from

A paragraph's and run's resolved properties come from, first to last:

1. the run's own properties (for a run) or the paragraph's own properties;
2. the body's own list style, at the paragraph's level;
3. for a placeholder, its layout's placeholder's list style, then its master's placeholder's;
4. the master's text styles: `title`, `body` or `other` (SLIDES-MODEL-008), at the level;
5. the deck's default text style, at the level;
6. DrawingML's defaults (18 pt, Calibri as the minor font's fallback, left aligned).

A level's style holds paragraph properties and the character properties of its runs. An empty
paragraph's end mark gives its height.

**Acceptance:**

- A second-level paragraph in a content placeholder of a new deck has the master body style's
  level 2 size, 24 pt in the Usual theme (SLIDES-THEME-007).

### SLIDES-TEXT-013: WordArt

WordArt is text with a text fill, outline and effects (SLIDES-TEXT-002) and often a warp
(SLIDES-TEXT-005). `insertWordArt { id, on, style, text, x?, y? }` adds a text box with one of
the WordArt styles of SLIDES-THEME-006. Warps are drawn by bending the lines' glyphs along the
warp's paths (SLIDES-RENDER-002): two paths make a band, the ink stretched between its top and
bottom; a warp of one path a band at a time (the arches, the circle, the button) carries the
lines at their own size, the middle of their em box on it. Lines go to the bands in order.
Drawn as PowerPoint draws 05-text slide 13.

**Acceptance:**

- Text with `warp: 'textArchUp'` is drawn along an upward arch, and round-trips through `.pptx`.

### SLIDES-TEXT-014: Vertical and right-to-left text

`vert` and `vert270` turn the lines; `eaVert` and `mongolianVert` set East Asian characters
upright in vertical lines; `rtl` paragraphs run right to left with the browser's bidirectional
shaping. Vertical East Asian text is drawn with the browser's vertical metrics where it has
them, and is otherwise approximated, with the issue `approximated`.

**Acceptance:**

- A Hebrew paragraph with `rtl` is drawn starting at the right inset.
