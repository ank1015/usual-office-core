# Slides tabs

A workbook gets a fifth tab kind: the **slides tab**, a deck of slides that opens and saves
PowerPoint files and that people and AI agents build together. The requirements are in
`spec/slides/`, and the full list of features with the phase that brings each one is
`spec/slides/catalogue.md`.

- **Its own engine, shaped like PowerPoint's model.** The `usual-slides` crate holds a deck as
  PresentationML does. A deck has slide masters. Each master has slide layouts, and slides are
  built on the layouts. Placeholders inherit position, text styles and background through that
  chain. Shapes, pictures, tables, charts and media carry DrawingML's own properties, and the
  theme has DrawingML's colours, fonts and styles. A colour can name a theme colour with
  modifiers, so changing the theme recolours the deck as PowerPoint does. .pptx is the
  interchange format, and a part or element the engine does not model is kept byte for byte and
  written back.
- **Built for agents, like the canvas.** Every feature is an engine read or operation first, and
  the editor is one caller of it (decision 0035). Operations are small and targeted ("set this
  title", "change this transition to Push, 0.8 s"), never a rewrite of the deck. Each one has an
  exact reverse (decision 0012). Each batch carries its author, and a revision per slide lets an
  agent refuse to overwrite a slide someone else changed. A published JSON schema describes
  every operation. The MCP server and agent runners belong to the hosted product.
- **One drawing path.** The engine resolves inheritance and lays out every slide into a display
  list: geometry paths, fills, lines, effects, pictures and positioned lines of text. A single
  painter draws that list into a 2D canvas, for the editor, thumbnails, PNG and PDF alike. The
  show uploads that canvas as a WebGL texture for transitions and video. The browser measures and shapes text. Line
  breaking, AutoFit and placement are the engine's, given those measures. So a slide looks the
  same in every view, and the same input always gives the same frame.
- **Transitions work on pictures of slides.** In the show every slide is drawn into a texture. A
  transition is a function of the old texture, the new texture and progress from 0 to 1, and the
  built-in transitions are written to the same contract that agents' transitions use. This idea
  is taken from agent-made decks such as "The Last Boring Slide", where each transition is a
  small GPU simulation.
- **Agents' effects live in the deck, sandboxed, with fallbacks.** Custom transitions, live
  scenes and effects on one object are plugins stored in the deck by name, with plain
  parameters. They run in a sandboxed frame or worker with no network. Saving as .pptx replaces
  each one with the nearest built-in: a transition becomes a built-in transition, and a scene
  becomes a still picture, a video, or both. Text always stays real text. The plugins
  themselves are saved in an extension of the .pptx, so our own files open back with them.
- **PowerPoint for the web's look.** The editor follows PowerPoint for the web with its
  single-line ribbon, as Sheets follows Excel's (decision 0034). The workbook's header, tab strip
  and status bar are shared, and where the user chose differently for the other tabs, that
  choice wins.
- **Units for people and agents.** Positions and sizes are CSS pixels: a widescreen slide is
  1280 × 720, and 1 px is 9,525 EMU. Font sizes and line widths are points, as PowerPoint's
  controls show them. The native file keeps whole EMU, so a .pptx round trip never drifts.
- **No outside crates.** As with `usual-ooxml` and the canvas's HTML parser, the engine depends
  only on serde, tsify and wasm-bindgen. The zip and XML code is `usual-ooxml`'s. The DrawingML
  readers and writers that the docx and xlsx code has today move into a shared crate, so a
  shape means the same in every tab.
- **The native file starts at version 1** with the format tag `usual-office/slides`. In a change
  the deck's operations travel as their own part, `slides`, with the tab and revisions
  (decision 0037).

**Why.** PowerPoint compatibility rests on masters, layouts and placeholders and on DrawingML's
properties. A model with that shape reads and writes .pptx without translating it. Agents get a
deck they can change with small operations, and they can see what they made through the same
painter people see. Drawing slides as textures is what lets agents invent transitions and
scenes, while the slides themselves stay ordinary, editable and exportable.

**Not chosen.**

- **Slides as canvas frames, as HTML tabs are.** It would reuse the canvas editor, but every
  .pptx open and save would translate DrawingML to HTML and back. Inheritance from masters and
  layouts, theme colour references and AutoFit would be lost or approximated on each round trip.
  Scenes still reuse the canvas's frame host and sandbox.
- **Drawing each slide as DOM or SVG.** Then the editor, the show, thumbnails and video would
  each draw a slide their own way, and a transition would have to grab pixels from the page.
- **Microsoft's themes, stock images, Copilot, Cameo, Rehearse with Coach and Immersive
  Reader.** Themes and icons are our own. The rest is Microsoft's services. Designer's
  suggestions become asking an agent to restyle a slide.
