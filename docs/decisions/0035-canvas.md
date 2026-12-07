# Canvas tabs

A workbook gets a third tab kind, the **canvas**: a design surface where people and AI agents lay
out frames of real HTML, as in [doop](https://github.com/doop-design/doop). The requirements are
in `spec/canvas/`.

- **Built for agents.** Anything a person can do on a canvas, an agent can do through the
  engine's API. Every feature is specified as engine reads and operations first, and the editor
  is one caller of them. The MCP server, agent runners, presence and the activity feed belong to
  the collaboration product, not to this repository. The engine gives them what they need: an
  author on every batch, a revision per frame, change records, compact reads, and lookups by
  selector and edits by element id.
- **A frame is an HTML document.** Agents write HTML best, and the result looks exactly like the
  web. Frames run in iframes sandboxed with `allow-scripts` and without `allow-same-origin`, so a
  design's scripts run but cannot reach the app, the workbook or other tabs. This replaces
  decision 0034's reason for keeping executable web content out: "local first" means the app
  needs no server, not that it avoids web content.
- **The engine owns an element tree, not a string.** The `usual-canvas` crate parses each
  frame's HTML into elements with stable ids and edits them with small operations, each with an
  exact reverse. Unedited source is kept byte for byte. An element's id is written into the HTML
  the iframe and agents see (`data-uo-id`), never into the stored source, so the browser's DOM
  and the engine's tree match even where the browser restructures markup.
- **Our own HTML parser.** As with `usual-ooxml`, the engine depends on no external parsing
  crate. The tokenizer follows the WHATWG HTML standard; tree building covers the standard's
  rules for the markup designs use and records where it simplifies.
- **One engine handle per canvas tab.** A canvas holds pages, pages hold frames, and frames hold
  elements. Components, design tokens and themes, prototypes, comments and frame versions
  belong to the canvas. Another canvas tab of the same workbook can serve as a component
  library: it publishes versions, and the tabs that use it pull updates when they choose. Links
  between workbooks remain out (decision 0033).
- **Assets live in the canvas file.** Pictures and font files are stored as bytes in the canvas,
  as document pictures are, and frames refer to them by asset id. Writes that embed base64 data
  in HTML are refused, so files stay compact and agents use assets.
- **Layout and pixels stay in the browser.** Element geometry, computed styles, screenshots,
  fit-to-content and PNG, SVG and PDF export come from the frame's iframe or an off-screen one.
  The engine supplies the exact document to render and maps element ids to DOM nodes.
- **A design tool's chrome.** The canvas editor keeps the app's top bar, status bar and theme,
  with a purple accent, but where the other tabs have a tab row and ribbon it has a small
  menubar. A floating toolbar holds the tools, and docked sidebars (pages and layers at the left;
  design, prototype and HTML at the right) frame the stage, as in doop's docked layout and Figma's.
- **AGPL.** The open core is licensed AGPL, so doop's code may be adapted where it fits.
  Features that need doop's server (website, GitHub and live-app imports, public image URLs,
  billing, sharing, webhooks) are left out. Guidelines are left out as well.
- **The native canvas file starts at version 1** with the format tag `usual-office/canvas`.
