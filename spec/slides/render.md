# Slides: drawing slides

How a slide becomes pixels. There is one path for every view (decision 0039). The engine lays
the slide out into a display list, and one painter draws the list into a 2D canvas. The editor,
thumbnails, the show, exports and agents' pictures all use that path. The show uploads the
canvas as a WebGL texture for transitions. This file sets the rules Phase 2 (layout and the
display list) and Phase 3 (the painter) build on.

### SLIDES-RENDER-001: The display list

`deck.displayList(slide, options?)` gives a slide's drawing, back to front:

- `path`: an outline in slide pixels, with its resolved fill, line and effects;
- `image`: a picture asset with its box, crop, adjustments and transform;
- `text`: lines of glyph runs, each with its font, size, position, fill, outline, effects and
  decorations (underline, strike, highlight);
- `group`: items with a transform, opacity or clip;
- `media`: a video's or audio's poster, with the object's id, for the show to play;
- `scene`: a plugin's box, for the show to draw (SLIDES-PLUGIN-004);
- `chart`: the sheets chart painter's drawing of a chart.

Every item carries the id of its object, and text items the body's offsets, for hit testing,
carets and animation: each run its `from` and `to`, and each line the offsets of its first and
last unit (a line break that ends it left out). `options` are `step` and `time` (the animation state, SLIDES-MOTION-008),
`prompts` (draw empty placeholders' prompts, for the editor), `now` (the time for date
fields), and `editing` (the object whose text is being edited: drawn without its prompt, and
with a text item of empty lines when it has no text, where the caret goes). The background comes first. The master's and layout's objects follow, unless hidden
(SLIDES-MODEL-008). `deck.layoutLayer(layout)` and `deck.masterLayer(master)` give those layers
alone, so the editor and the show can keep them while slide objects change.

**Acceptance:**

- A new deck's `s1` with typed text has one `text` item for the title, with the id `s1-1`, and
  no item for the empty subtitle unless `prompts: true`.

### SLIDES-RENDER-002: Measuring and laying out text

The engine breaks lines and places text. The browser measures and shapes it. The app gives the
engine a **measurer**, which takes runs (text, font, size, bold, italic, spacing, language) and
returns their advance widths by grapheme cluster, and each font's ascent and descent. The engine
breaks lines by Unicode's line breaking rules (UAX #14), with DrawingML's East Asian and Latin
switches, and works out line heights from the fonts' ascent and descent as PowerPoint does.
Each line keeps whole runs for the painter, so the browser shapes the glyphs it draws.

- Measures are cached by run properties and text.
- Without a measurer, layout reads are refused with `invalid_value` ("no measurer") and
  everything else works (README).
- Line breaks, line heights and AutoFit match PowerPoint's for the corpus's fonts, to within
  one line per text body and 1 px per line, checked against PowerPoint's own pictures of the
  corpus.

**Acceptance:**

- A 400 px wide text box with a 60-word paragraph in 18 pt Carlito breaks into the same lines as
  PowerPoint's picture of the same corpus slide.

### SLIDES-RENDER-003: The painter

`paintSlide(context2d, list, { scale })` in `packages/editor/src/slides/` draws a display list.
Everything it needs is in the list. It draws paths with the 2D canvas's paths, gradients and
patterns, pictures with their adjustments (through filters or an off-screen pass), and text with
`fillText` per run at the engine's positions.

- Shadows, glow, soft edges and reflection are drawn with blurs and composites as PowerPoint
  draws them.
- 3D bevels, extrusion and cameras are approximated with lit gradients and offset copies
  (`approximated`, SLIDES-SHAPE-009).
- The same list, size and fonts on the same browser give the same pixels.

**Acceptance (Chromium):**

- Painting each corpus slide at 1280 wide and comparing with PowerPoint's picture of it gives a
  difference below the threshold recorded per slide in the corpus.

### SLIDES-RENDER-004: Fonts

Before a slide is laid out, the fonts its text uses are loaded: the deck's font faces from
their assets, the app's shipped fonts, and web fonts when online (SLIDES-MODEL-016). A slide
whose fonts are still loading is drawn with them as they come. Each face that finishes loading
lays out the slides that use it again.

**Acceptance (Chromium):**

- A deck with an embedded font shows its text in that font after the first paint, with no other
  font shown first for longer than the loading takes.

### SLIDES-RENDER-005: Speed

The engine lays out only what changed: an edit lays out the objects it touched, and a layout or
master edit the slides that show it.

- A slide of 30 objects and 300 words is laid out and painted at 1280 wide within 16 ms on the
  reference machine of `spec/acceptance/app-performance.spec.ts`. One edit to one object
  repaints within 8 ms.
- Thumbnails are painted at their own size, lazily, and only for slides in view.

The editor keeps its timings as User Timing measures: `slides:layout` (the engine laying out the
slide), `slides:paint` (the painter drawing it) and `slides:frame` (from the change, an edit
applied or another slide shown, to the paint's end, what showing a slide or an edit costs). In the
frame the editor renders only what the change touches: spelling marks and the edited slide's
thumbnail follow after it. The performance spec runs only with `PERFORMANCE=1`, on the reference
machine, never in CI.

**Acceptance (Chromium):**

- The performance spec's slides case meets both times.
- Of a deck's 64 slides, the thumbnails drawn are those in the pane's view and a pane's height
  above and below it; those scrolled into view are drawn then.

### SLIDES-RENDER-006: Pictures of slides

Every export draws through the painter:

- PNG and JPEG at any width up to 8,192 px (SLIDES-TAB-005);
- PDF with text as real text, through the canvas's PDF writer (CANVAS-IO-006);
- the PNG fallbacks .pptx needs for SVG pictures and for plugins (SLIDES-PPTX-005);
- the .pptx thumbnail;
- agents' pictures (SLIDES-AGENT-011).

A notes page is `deck.notesPage(slide, measurer)`: `{ width, height, slide, items }`, the page
at the deck's notes size, `slide` the box of its slide image placeholder (from the notes page,
else the notes master, else PowerPoint's default), and `items` the notes page's own drawing
(its background, then its objects but the slide image, the notes body with the notes
master's styles, and the page number as the slide's number). The painter draws the slide's
display list into the `slide` box, framed by a 1 px black line, then the items.

The notes pane's text is `deck.notesText(slide, width, measurer)`: the notes body's text item laid
out at `width` px from the top, as tall as it runs, with the id `<slide>:notes` the text
operations take; `null` while the slide has no notes body.

A PDF or printed page keeps text as text and uses the painter's fonts: each page is an SVG of
the page's size; the items before a text item are painted by the painter into a picture under
it, and each run of a text item with a solid fill is an SVG `<text>` at the engine's baseline
and x, with the painter's CSS font (`cssFont`, so the same faces and stand-ins), fill, letter
spacing, underline, strike and highlight. A run with another fill or an outline is painted in
the picture and also written as transparent text, so it can be selected. Text that a later
object covers goes into the picture under that object.

**Acceptance (Chromium):**

- A slide exported to PDF has selectable text equal to its plain text.
- Its text is drawn in the family the painter draws it in (Carlito for Calibri), at the
  engine's positions to within 1 px.
- `deck.notesPage('s1')` on a new deck with notes "Say hi" gives a 720 × 960 page, a slide box
  in its upper half, and a text item "Say hi" below it.
