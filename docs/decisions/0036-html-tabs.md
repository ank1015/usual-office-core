# HTML tabs

A workbook gets a fourth tab kind, the **HTML tab**. It holds one web page of the workbook's own:
HTML with its styles and scripts, shown across the whole tab as a browser shows it and edited
in place as a canvas frame is. The requirements are in `spec/html/`.

- **A canvas with one frame.** An HTML tab is stored and edited with the canvas engine
  (`usual-canvas`, decision 0035). Its native file is a canvas file marked `kind: 'html'`, which
  holds exactly one page and one frame. Element ids, element operations and their reverses,
  assets, fonts, tokens, comments, frame versions, data links and anchors are therefore the
  canvas's, unchanged, and agents use the same API. The engine refuses the operations a page
  cannot take, such as adding a frame or a page.
- **Shown like a browser, not on a stage.** The page fills the tab and scrolls inside itself.
  Desktop, Tablet and Phone set its width. The visible area is the page's viewport, so `100vh`
  is the window's height, as it is on the web. A canvas frame instead has a fixed size and is
  cut off at its height. The frame's stored `width` and `height` are the viewport used where
  there is no window: in exports, thumbnails and agents' screenshots.
- **Edited as a frame is.** The canvas frame runtime runs in the page's iframe: pick, move and
  resize elements, edit text in place, use the Design pane, and edit the HTML as text. A
  separate Interact mode passes clicks and keys to the page's own scripts. Elements that the
  scripts made are not in the source, and are changed through the code.
- **A frame becomes a tab as a copy.** "Open as HTML Tab" on a canvas frame makes a new tab from
  a copy of the frame: its source and the assets, fonts, tokens and data links it uses.
  Component instances are detached. The frame stays on the canvas. After that, editing one does
  not change the other.
- **Data from the workbook, two ways, read-only.** Elements show linked values, as canvas
  elements already do (`data-uo-link`, CANVAS-LINK). Scripts read live values through
  `usual.links.get(reference)` and `usual.links.watch(reference, onChange)`. A reference is the
  link text form (LINK-REF-002), and a value is a link value (LINK-VALUE-001). Both go through
  the app's resolver (LINK-RESOLVE-001), so a script reads exactly what a link shows. Canvas
  frames get the same API, because they run the same runtime.

**Why.** Agents build their best work as web pages, and people want to tweak what an agent made
without reading code. Reusing the canvas engine gives an HTML tab every editing feature the
canvas has and keeps a single model of HTML for agents. Showing the page as a browser does
makes viewport units and scrolling work as the page's author expected.

**Not chosen.**

- **A new engine for pages.** It would be a second HTML model with its own ids, operations and
  agent API.
- **A tab that stays linked to its frame.** A frame lives among a canvas's pages, components and
  prototypes. Keeping two homes for one source in step would add merge rules for little gain.
- **Scripts that write cells.** The closed product's pages did this, on a person's click.
  Writes are left for later. Reading covers dashboards and reports, and a page that never writes
  cannot change the file by being opened.
- **Bindings or `data-bind`.** These were dropped for the same reasons as in the closed product
  (its decision 0026). An element shows a link, and a script reads by reference.
