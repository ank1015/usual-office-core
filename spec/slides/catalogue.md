# Slides: feature catalogue

This is the working list for the Slides tab, from three sources:

- PowerPoint for the web (December 2026): every ribbon tab, the transition and animation
  galleries, the layouts, the slide menu and the File menu.
- PowerPoint for the desktop: features a .pptx file can hold even though the web app cannot
  add them. We must at least keep and show these.
- The agent-built deck "The Last Boring Slide" and the conversation about how to build software
  for decks like it. These features are marked **Extra**.

Each line ends with the phase that delivers it (P1–P5, see the plan at the end). **Keep** means
we read it, show it as well as we can and write it back unchanged, without an editor for it.
**Not planned** means left out on purpose.

Settled on 2026-12-09: the status bar (SLIDES-TAB-007), the Not planned rows, and a PowerPoint-saved
half of the corpus made in PowerPoint for the web.

## 1. Files and compatibility

| Feature                                                       | Scope                                                                                     | Phase |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----- |
| Open .pptx                                                    | presentation, slides, layouts, masters, themes, notes, comments, media, embedded fonts    | P2    |
| Save .pptx                                                    | the same parts; a file we opened and did not change is written back with the same content | P2    |
| Unknown parts and XML                                         | kept byte for byte and written back (OLE objects, ink, 3D models, add-in data, `extLst`)  | P2    |
| .potx templates, .ppsx shows                                  | open as a deck; save as .pptx                                                             | P2    |
| `mc:AlternateContent`                                         | read the choice we support, keep the rest                                                 | P2    |
| Embedded fonts                                                | read and use; write back                                                                  | P2    |
| PDF export                                                    | slides, notes pages, handouts (three to a page), as PowerPoint for the web prints them    | P3    |
| PNG / JPEG / SVG per slide                                    | Export to images: every slide a PNG in a .zip, as PowerPoint for the web                  | P3    |
| Print                                                         | PowerPoint for the web's three: full page slides, slides with notes, handouts             | P3    |
| Video export (MP4/WebM)                                       | made frame by frame, so a frame is the same every time; transitions, animations, timings  | P4    |
| One-file HTML show (Extra)                                    | a deck that plays offline with no server, like the artifact                               | P4    |
| Copy a slide or object between decks, and from a canvas frame | keep the source formatting, or use the destination theme                                  | P3    |
| Open Google Slides / Keynote                                  | through their .pptx export, nothing extra                                                 | —     |
| ODP                                                           | Not planned for now                                                                       | —     |

## 2. Deck structure

| Feature                             | Scope                                                                                                                                                                                    | Phase             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Slide size                          | Widescreen 16:9 (13.333 × 7.5 in), Standard 4:3, custom, portrait; when the size changes, choose "maximize" or "ensure fit"                                                              | P2                |
| Master → layout → slide inheritance | text styles, placeholders, background, theme; every property resolved through the chain                                                                                                  | P2                |
| Placeholders                        | title, centre title, subtitle, body, content, picture, chart, table, SmartArt, media, date, footer, slide number; prompt text ("Click to add title")                                     | P2                |
| The 11 default layouts              | Title Slide, Title and Content, Section Header, Two Content, Comparison, Title Only, Blank, Content with Caption, Picture with Caption, Title and Vertical Text, Vertical Title and Text | P2                |
| Slide operations                    | new (with a layout), duplicate, delete, move, hide, cut/copy/paste, change layout, reset slide                                                                                           | P2 engine, P3 app |
| Sections                            | add, rename, collapse, move, delete with or without slides                                                                                                                               | P2/P3             |
| Header and footer                   | date (fixed or updating), slide number, footer text, hidden on the title slide, first slide number                                                                                       | P2/P3             |
| Speaker notes                       | rich text per slide; notes master                                                                                                                                                        | P2/P3             |
| Hidden slides, custom shows         | kept, honoured in the show                                                                                                                                                               | P2/P4             |
| Link to a slide                     | hyperlinks to slides and back                                                                                                                                                            | P3                |
| Slide Master view                   | PowerPoint for the web's: edit masters and layouts on the stage, Insert Placeholder (content, text)                                                                                      | P3                |

## 3. Objects (DrawingML)

| Feature                                 | Scope                                                                                                                                                                          | Phase                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Preset shapes                           | all 187 DrawingML preset geometries with their adjust handles: lines, rectangles, basic shapes, block arrows, equation, flowchart, stars and banners, callouts, action buttons | P2                   |
| Custom geometry                         | freeform and scribble drawing, edit points                                                                                                                                     | P2 model, P3 tool    |
| Connectors                              | straight, elbow, curved; glued to connection sites, rerouted when a shape moves                                                                                                | P2/P3                |
| Fill                                    | none, solid, gradient (linear, radial, rectangular, path; stops, angle), picture or texture (stretch, tile), pattern, slide background; transparency                           | P2                   |
| Line                                    | colour, width, the 11 dash types, compound lines, caps, joins, arrowheads (type and size)                                                                                      | P2                   |
| Effects                                 | outer, inner and perspective shadow, reflection, glow, soft edges, bevel, 3D rotation and depth (bevel and 3D drawn approximately)                                             | P2 model, P3 drawing |
| Shape styles and theme styles           | the theme's style matrix, Quick Styles                                                                                                                                         | P2/P3                |
| Transform                               | position, size, rotation, flip, lock aspect ratio                                                                                                                              | P2                   |
| Arrange                                 | bring forward, bring to front, send backward, send to back, group/ungroup/regroup, align (to the slide or the selection), distribute, rotate 90°, flip                         | P2/P3                |
| Merge shapes                            | union, combine, fragment, intersect, subtract                                                                                                                                  | P3                   |
| Selection pane                          | names, order, hide, lock                                                                                                                                                       | P3                   |
| Alt text, decorative                    | per object                                                                                                                                                                     | P2/P3                |
| Smart guides, rulers                    | as PowerPoint for the web                                                                                                                                                      | P3                   |
| Gridlines, drawing guides, snap to grid | Not planned: PowerPoint for the web has none; a file's grid and guide settings are kept                                                                                        | —                    |
| Format painter                          | objects and text                                                                                                                                                               | P3                   |
| Action settings                         | hyperlink or run on click or hover (next slide, a URL, a slide)                                                                                                                | P2/P4                |

## 4. Text

| Feature               | Scope                                                                                                                                                                                                                                   | Phase                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Text bodies           | in shapes, placeholders and table cells: paragraphs and runs                                                                                                                                                                            | P2                   |
| Character             | font, size, grow/shrink, bold, italic, the underline styles, single and double strikethrough, superscript/subscript, character spacing, change case, highlight, colour, gradient text fill, text outline, text shadow, clear formatting | P2/P3                |
| Paragraph             | left, centre, right, justify, distributed; line spacing; space before and after; indents and hanging indent; tab stops                                                                                                                  | P2/P3                |
| Lists                 | bullets (character, picture), numbering schemes, start at, size and colour relative to the text, 9 levels, increase/decrease list level                                                                                                 | P2/P3                |
| Text box properties   | vertical alignment, insets, wrap, columns (count and spacing), direction (horizontal, rotate 90°/270°, stacked)                                                                                                                         | P2/P3                |
| AutoFit               | do not autofit, shrink text on overflow (font scale and line spacing reduction, as PowerPoint computes them), resize shape to fit text                                                                                                  | P2                   |
| WordArt               | the WordArt styles and text transform (warp) presets                                                                                                                                                                                    | P2 model, P3 drawing |
| Hyperlinks            | web, email, slide                                                                                                                                                                                                                       | P3                   |
| Find and replace      | across slides and notes                                                                                                                                                                                                                 | P3                   |
| Spelling and language | browser spelling, the language tag kept                                                                                                                                                                                                 | P3                   |
| Symbols               | insert symbol                                                                                                                                                                                                                           | P3                   |
| Equations (OMML)      | Keep and show from the file's fallback picture; editing Not planned for now                                                                                                                                                             | P2                   |
| Paste options         | keep source formatting, use destination theme, picture, text only                                                                                                                                                                       | P3                   |

## 5. Pictures, icons and media

| Feature                                                                      | Scope                                                                                                                                           | Phase                 |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Pictures                                                                     | insert from the device and from the workbook's assets; PNG, JPEG, GIF (animated), SVG, WebP; EMF/WMF Keep, shown from the fallback              | P2/P3                 |
| Crop                                                                         | free crop, crop to a shape, aspect ratios, fill and fit                                                                                         | P2/P3                 |
| Picture adjustments                                                          | brightness/contrast, sharpen, saturation, colour tone, recolour, transparency, picture styles (frames, shadows)                                 | P2/P3                 |
| Artistic effects                                                             | Keep                                                                                                                                            | P2                    |
| Change picture, reset picture, compress pictures                             | as PowerPoint                                                                                                                                   | P3                    |
| Icons                                                                        | an icon set we can ship (SVG), convert to shape                                                                                                 | P3                    |
| Stock images, Cameo, Rehearse with Coach, Copilot, Immersive Reader, Dictate | Not planned                                                                                                                                     | —                     |
| Video                                                                        | insert, poster frame, trim, fade in/out, volume, start (automatic, on click, in click sequence), loop, play full screen, hide while not playing | P2 model, P4 playback |
| Audio                                                                        | the same, plus play across slides and in the background                                                                                         | P2/P4                 |
| Media bookmarks                                                              | as animation triggers                                                                                                                           | P4                    |

## 6. Tables

| Feature       | Scope                                                                                        | Phase |
| ------------- | -------------------------------------------------------------------------------------------- | ----- |
| Insert table  | grid picker and rows × columns                                                               | P3    |
| Table styles  | the built-in styles, derived from the theme                                                  | P2    |
| Style options | header row, total row, banded rows, first column, last column, banded columns                | P2/P3 |
| Structure     | insert and delete rows and columns, merge and split cells, distribute rows and columns, size | P2/P3 |
| Cells         | shading, borders, margins, vertical alignment, text direction                                | P2/P3 |

## 7. Charts and SmartArt

| Feature              | Scope                                                                                                                                                                                   | Phase               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Charts               | the sheets engine's chart model and drawing, reused (`crates/sheets/src/objects/chart.rs`); data in the chart's own small table, or linked to a sheet in the same workbook (data links) | P3                  |
| Chart parts in .pptx | `c:chartSpace` and the embedded workbook read and written                                                                                                                               | P2                  |
| SmartArt             | open: the file's drawing, shown and editable as a group, data kept. Insert and relayout (list, process, cycle, hierarchy, relationship, matrix, pyramid, picture) with a text pane      | P2 Keep, P5 layouts |

## 8. Design

| Feature                       | Scope                                                                                         | Phase |
| ----------------------------- | --------------------------------------------------------------------------------------------- | ----- |
| Themes and variants           | Not planned for now: decks keep their files' themes, and a new deck uses Usual                | —     |
| Theme parts                   | the 12 theme colours, major/minor fonts, effects, background styles; custom colours and fonts | P2/P3 |
| Format background             | solid, gradient, picture, pattern; hide background graphics; apply to all                     | P2/P3 |
| Slide size                    | see §2                                                                                        | P2/P3 |
| Design suggestions / Designer | instead: an agent can be asked to restyle a slide (P5)                                        | P5    |

## 9. Transitions

| Feature                  | Scope                                                                                                                                                                                                                            | Phase        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Subtle (11)              | Morph, Fade, Push, Wipe, Split, Reveal, Cut, Random Bars, Shape, Uncover, Cover                                                                                                                                                  | P4           |
| Exciting (27)            | Fall Over, Drape, Curtains, Wind, Prestige, Fracture, Crush, Peel Off, Page Curl, Airplane, Origami, Dissolve, Checkerboard, Blinds, Clock, Ripple, Glitter, Vortex, Switch, Flip, Gallery, Cube, Doors, Box, Comb, Zoom, Random | P4           |
| Dynamic content (6)      | Pan, Conveyor, Rotate, Window, Orbit, Fly Through                                                                                                                                                                                | P4           |
| Options                  | effect options (direction, shape, etc.), duration, sound, advance on click and/or after a time, apply to all, preview                                                                                                            | P2 model, P4 |
| Morph                    | matches objects by name (and the `!!` prefix), by words, or by characters; interpolates position, size, rotation, fill, line and text                                                                                            | P4           |
| Older files' transitions | every transition a .pptx can name, played by its nearest equivalent                                                                                                                                                              | P4           |

## 10. Animations

| Feature                                        | Scope                                                                                                                                               | Phase        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Entrance (web 17)                              | Appear, Fade, Fly In, Split, Wipe, Random Bars, Grow & Turn, Zoom, Basic Zoom, Blinds, Box, Checkerboard, Expand, Peek In, Rise Up, Stretch, Strips | P4           |
| Emphasis (web 6)                               | Spin, Grow/Shrink, Transparency, Line Color, Fill Color, Font Color                                                                                 | P4           |
| Exit (web 14)                                  | Disappear, Fade, Fly Out, Split, Wipe, Random Bars, Zoom, Basic Zoom, Blinds, Box, Checkerboard, Peek Out, Stretchy, Strips                         | P4           |
| The rest of desktop's effects and motion paths | played from the file's timing tree, at least the common ones; the others kept                                                                       | P4           |
| Timing                                         | start on click, with previous, after previous; duration, delay, repeat, rewind; triggers (on click of an object, on a media bookmark)               | P2 model, P4 |
| Sequences                                      | by paragraph or as one object; by word or by letter; dim after animation                                                                            | P4           |
| Animation pane                                 | the list, reorder, timeline                                                                                                                         | P4           |
| Animation painter                              | as PowerPoint                                                                                                                                       | P4           |

## 11. Slide show

| Feature                         | Scope                                                                                                                                                                             | Phase |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Start                           | from the beginning, from the current slide                                                                                                                                        | P4    |
| Keys and clickers               | N/P, Space, arrows, Page Up/Down, number + Enter, B/W (black/white screen), Esc, Home/End                                                                                         | P4    |
| Presenter view                  | current and next slide, notes (text size), timer, clock, see all slides, zoom in, laser pointer, pen and highlighter ink on the show (kept or discarded at the end), black screen | P4    |
| Second window                   | the show on another display, presenter view on this one (Window Management API where the browser has it)                                                                          | P4    |
| Set up show                     | loop until Esc, kiosk, use timings, show without animations, custom shows                                                                                                         | P4    |
| Rehearse timings                | record the time per slide                                                                                                                                                         | P4    |
| Summary, slide and section zoom | Keep, then play                                                                                                                                                                   | P4    |
| Preloading                      | the next slides are drawn ahead so a transition never waits                                                                                                                       | P4    |
| Subtitles, record narration     | Not planned for now                                                                                                                                                               | —     |

## 12. Review, view and draw

| Feature                                           | Scope                                                                                       | Phase              |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------ |
| Comments                                          | threaded, resolve, on a slide or an object; read and written in .pptx (modern comments)     | P3                 |
| Version history                                   | the workbook's                                                                              | P3                 |
| Accessibility checker                             | missing alt text, slide titles, reading order, contrast                                     | P5 (from the lint) |
| Show changes                                      | the hosted product's                                                                        | P5                 |
| Views                                             | Normal, Slide Sorter, Slide Master; the status bar's Slide Show from the current slide      | P3                 |
| Outline view                                      | Not planned: PowerPoint for the web has no such view                                        | —                  |
| Notes Page view                                   | Not planned: PowerPoint for the web has no such view                                        | —                  |
| Reading view                                      | Not planned: PowerPoint for the web has no such view                                        | —                  |
| Panes                                             | slide thumbnails (collapsible), notes pane, ruler, Selection Pane, Format Options, Alt Text | P3                 |
| Add-ins, Sketched outlines, Set Proofing Language | Not planned                                                                                 | —                  |
| Zoom                                              | slider, fit to window                                                                       | P3                 |
| Draw                                              | pens, highlighter, eraser, lasso select, ruler; ink stored as `p:contentPart`               | P3 Keep, P5 tools  |

## 13. Extra: agent-built decks

These come from the conversation about "The Last Boring Slide": one HTML file where every slide
is drawn on a WebGL canvas and each transition is its own small simulation (fold, wash, tear,
flaps, slam, daybreak, line, portal). The idea we keep: **draw every slide into a picture on the
GPU, and make a transition a function of the old picture, the new picture and progress 0–1.**
Then agents can invent effects while the slides stay ordinary and editable.

| Feature                      | Scope                                                                                                                                                                                                                | Phase                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Slides drawn to GPU textures | the show renders each slide to a texture at any resolution; transitions only see textures                                                                                                                            | P4                            |
| Transition plugins           | `{ name, duration, params schema, create(ctx) → render({ from, to, progress, out }) }`; the 44 built-in transitions are written against the same contract                                                            | P4 contract, P5 custom        |
| Scenes                       | a live slide or object: `render(time, params)` plus `anchor()` points that transitions can tie into (the fold in the deck does this)                                                                                 | P5                            |
| Element effects              | a shader on one object (glow, distortion, particles) with parameters                                                                                                                                                 | P5                            |
| Deterministic output         | the same progress or time always gives the same frame, so previews, scrubbing, tests, video export and agent checks agree                                                                                            | P4                            |
| Shared helpers               | noise, colour-space conversion, blur, shadows and similar, so a plugin is tens of lines, not hundreds                                                                                                                | P5                            |
| Stored in the deck           | plugins live in the file by name with plain parameters, like canvas components and libraries                                                                                                                         | P5                            |
| Fallbacks on export          | a custom transition becomes the nearest built-in one; a scene becomes a still frame, a video, or both; text stays real text. Our own data rides in an extension, so our .pptx opens back with the plugins            | P5                            |
| Sandboxing                   | plugins run in a sandboxed iframe or worker, no network, only our asset API; GPU watchdog and context loss; machines without WebGL2 get the fallback                                                                 | P5                            |
| Headless preview             | slide N to PNG; the frame at time t of a transition; a contact sheet at 0, .25, .5, .75, 1                                                                                                                           | P5                            |
| Lint                         | text overflow, low contrast, outside the safe area, missing alt text, missing fonts, off-slide objects; precise, machine-readable                                                                                    | P5                            |
| Performance budget           | frame-time check; flag effects that drop frames                                                                                                                                                                      | P5                            |
| Shader errors                | reported with the line number in the plugin's own source                                                                                                                                                             | P5                            |
| Agent API                    | read deck, apply operations, render preview, lint, list and create plugins, export; small targeted operations, never a rewrite; undo and history for every agent edit. Interfaces in core, MCP in the hosted product | P2 reads and ops, P5 the rest |
| Design tokens                | the theme as tokens an agent builds on, instead of guessing colours                                                                                                                                                  | P2                            |

## The plan

### Choices the plan rests on

1. **Its own engine, `crates/slides`, with a PresentationML-shaped model.** An HTML tab is a canvas
   file, but slides should not be: .pptx fidelity needs masters, layouts, placeholders and their
   inheritance, and DrawingML properties as PowerPoint defines them. Turning those into HTML
   frames and back would lose things on every round trip. The engine still follows the others:
   JSON native format (`usual-office/slides` v1), operations with exact reverses, assets by hash,
   comments, versions, a published operation schema like `sheet-op.schema.json`.
2. **A new tab kind and part.** `TabKind::Slides` and `Part::Slides { tab, ifRevision }` in
   `crates/book`, decision 0039. The hosted product needs a transform mover for the new part.
3. **One drawing path.** The engine resolves inheritance and lays out each slide into a display
   list: geometry paths, fills, pictures, positioned text lines. One painter draws that list
   into a 2D canvas (editor, thumbnails, PNG, PDF), which the show uploads as a WebGL texture
   (transitions, video).
   Text is measured the way the docs engine measures it (`apps/web/src/doc/lineMetrics.ts`).
   This is what makes frames deterministic and lets transitions work on textures.
4. **Reuse.** `crates/ooxml` for zip and XML. The DrawingML readers and writers in the docx and
   xlsx code move into a shared crate, so shapes match across tabs. Charts come from the sheets
   engine. Scenes reuse the canvas frame host and sandbox.
5. **Chrome.** PowerPoint's single-line ribbon, as Sheets follows Excel's, with the shared
   header, tab strip and status bar. Status bar contents follow the choices made for Sheets.

### How it lands

All of it is built on one branch, `slides`, and merged to `main` only when every phase is done.
`main` is merged into `slides` as it moves, so the branch never falls far behind. CI runs on every
push to `slides`. Larger pieces of a phase may go through pull requests into `slides`.

### Phase 1: catalogue and specs (no code)

- Settle this catalogue with you.
- Write `spec/slides/` with requirement ids: SLIDES-MODEL, -SHAPE, -TEXT, -THEME, -TABLE,
  -CHART, -PPTX, -MOTION, -AGENT, -RENDER, -SHOW, -PLUGIN, -EDIT, -RIBBON, -TAB.
- Decision 0039 (Slides tabs) with the choices above.
- Reference captures of PowerPoint for the web in `spec/reference/powerpoint/`, as for Word.
- A .pptx test corpus we make ourselves, covering every catalogue row marked P2.

Done when: the specs, decision, captures and corpus are on `slides` and you have settled the
catalogue.

### Phase 2: the engine

- `crates/slides`: the model, inheritance resolution, all 187 preset geometries, text bodies,
  AutoFit, tables, pictures, groups, connectors, themes, notes, sections, transitions and
  animation timing as data.
- Operations and reverses; reads for agents (outline, summary, one slide, selectors); the
  operation schema.
- .pptx read and write, with unknown parts kept.
- The display list (choice 3).
- `TabKind::Slides`, `Part::Slides`, wasm bindings and the TS wrapper in `packages/core`.
- Then in colab: the transform mover and the plugin's holder, so hosted rooms take slides tabs.

Done when: every corpus file opens, lays out and saves back; untouched files come back with the
same content; files we change open in PowerPoint (checked by hand on a sample).

### Phase 3: the editor

- The tab in the app: storage, tab strip, new-tab menus, route, File menu, export.
- The painter; Normal view (thumbnails, slide, notes); select, move, resize, rotate, adjust
  handles; smart guides, rulers, guides.
- Text editing in place, with the docs engine's measuring.
- Ribbon tabs Home, Insert, Design, Review, View, and the contextual Shape, Picture, Table and
  Chart tabs.
- Slide Sorter; Slide Master view.
- Tables, charts (sheets engine, data links), pictures and crop, icons, comments, find and
  replace, format painter, paste options.
- PDF, PNG and print.

Done when: the Phase 3 rows of this catalogue work in the app and its acceptance tests pass.

### Phase 4: motion and the show

- The texture renderer and the transition contract.
- The 44 built-in transitions and Morph, all written as plugins of that contract.
- The animation engine: timing tree, triggers, sequences, the web gallery, desktop effects found
  in files, motion paths; the Animation pane.
- Ribbon tabs Transitions, Animations, Slide Show.
- Slide show, presenter view, ink on the show, second window, rehearse timings.
- Video and audio playback.
- Video export and the one-file HTML show.

Done when: every built-in transition and the web animation gallery play the same frame for the
same time, and decks with transitions and animations from the corpus play as in PowerPoint.

### Phase 5: agent-built decks

- Custom transitions, scenes and element effects stored in the deck; the shared shader helpers.
- Sandbox, GPU watchdog, WebGL2 fallback.
- Fallbacks on .pptx export, with our extension so our own files open back with their plugins.
- Headless preview and contact sheets, lint, frame budget, shader errors on the right line.
- The full agent API as interfaces in core; MCP tools and the agent side in colab.
- SmartArt layouts, the draw tools, the accessibility checker.
- A first set of agent-made example decks, to prove the loop: an agent builds a deck like
  "The Last Boring Slide" that still opens as an editable .pptx.

Done when: an agent, through the API alone, makes a deck with a custom transition and a scene,
checks it with previews and lint, and exports a .pptx that opens in PowerPoint with fallbacks.
