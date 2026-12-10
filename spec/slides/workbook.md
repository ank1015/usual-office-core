# Slides: the slides tab in a workbook

A slides tab is the workbook's fifth tab kind (decision 0039), next to documents, sheets,
canvases and HTML pages (decision 0033). This file says how it is stored, how its changes
travel, where it is in the menus, and how it is opened and exported. It is wired in Phase 2
(engine and changes) and Phase 3 (the app).

### SLIDES-TAB-001: The tab kind

- `TabKind` in `crates/book` gains `Slides`, written `"slides"`, and the TS `BookTabKind` with
  it.
- A change's parts gain `{ kind: "slides", tab, ops, ifRevision? }`, the deck's operations in
  one tab, with the revisions of SLIDES-AGENT-004 (CHANGE-ENV-001). The book applies a slides
  part to that tab's deck, all or none with the rest of the change, and returns its reverse.
- The workbook copy (`packages/core/src/copy.ts`) holds a `Deck` per slides tab, as it holds a
  canvas per canvas tab.
- The hosted product moves slides parts past each other with a mover of its own, as it does for
  canvases. That mover is built in the colab repository after core's Phase 2.

**Acceptance:**

- A change with a book part that adds a slides tab and a slides part that adds a slide to it
  applies as one, and its reverse removes both.

### SLIDES-TAB-002: Stored

A slides tab is stored as a canvas tab is (CANVAS-IO-001): a tab record with `kind: "slides"`
and the deck's native file as `content`, written without asset bytes. The assets are in the
workbook's asset store by their SHA-256 (CHANGE-ASSET-003), fetched in the background as for
canvases (CHANGE-BACKEND-003). A `.uoffice` workbook file carries the deck and its assets
(DOCS-BOOK-010).

**Acceptance (Chromium):**

- A slides tab with a picture keeps it after a reload, with the bytes in the asset store once.

### SLIDES-TAB-003: In the menus

- **New Presentation** is in File › New after New HTML Page, and in the tab bar's Add menu after
  New HTML Page. It adds a slides tab after the last tab, named "Slides N" with the smallest
  N ≥ 1 that no tab has (ignoring case), with `Deck.create()`'s deck, and shows it.
- Its tab shows a slides icon. Rename, Duplicate, Move Left and Right, Tab Color, Move to Group
  and Delete work as for a canvas tab.
- The workspace has no New menu of its own: a presentation starts in a new workbook with New
  Presentation, or by opening a .pptx (SLIDES-TAB-005).

**Acceptance (Chromium):**

- File › New › New Presentation adds "Slides 1" showing one empty title slide.
- The Add menu's New Presentation after "Slides 1" adds "Slides 2"; renaming it and undo work
  as for a canvas tab.
- One undo after New Presentation takes the tab away.

### SLIDES-TAB-004: Its address

`#/book/<workbook>/<tab>` shows the tab at its first slide, `?slide=<id>` at that slide, and
`?present` starts the show from the first slide (or `?present&slide=<id>`). The address follows
the slide being edited, without adding to the browser's history.

**Acceptance (Chromium):**

- Clicking the second thumbnail changes the address to `?slide=<its id>` with no new history
  entry; reloading shows that slide.
- An address naming a slide the deck does not have shows the first slide.
- `?present` starts the show at the first slide (Phase 4).

### SLIDES-TAB-005: Opening and exporting

- **Open.** Home Import and File › Open take `.pptx`, `.pptm`, `.potx`, `.ppsx` and the rest of
  SLIDES-PPTX-001. Opening one makes a workbook named after the file with one slides tab named
  after it. Upload From Device adds a slides tab to the workbook. The "Left out" notice lists
  SLIDES-PPTX-006's findings.
- **Export** (File › Export, and the Export dialog's choices, CANVAS-IO-003): Download as
  PowerPoint (.pptx), Download as Template (.potx), PDF (slides, notes pages or handouts,
  SLIDES-RENDER-006), PNG or JPEG of the current slide or every slide, Video (SLIDES-SHOW-007),
  and HTML show (SLIDES-SHOW-007). Choose Tabs (DOCS-BOOK-009) includes slides tabs.
- **Print** prints slides, notes pages or handouts (1, 2, 3, 4, 6 or 9 to a page), as PDF does.

**Acceptance (Chromium):**

- Opening a corpus `.pptx` gives a workbook with one slides tab showing its first slide.
- Download as PowerPoint gives a file that opens again with the same slides.
- Opening a .pptx with pictures keeps them after a reload.
- Upload From Device with a .pptx adds a slides tab named after the file to the open workbook.
- Choose Tabs offers a slides tab and writes it into the `.uoffice` file.

### SLIDES-TAB-006: Data links

A slides tab takes part in the workbook's data links (spec/links/links.md):

- a chart can follow a sheet range (SLIDES-CHART-003);
- a text field of kind `link` shows a linked value, a cell, a range's first value or a named
  value, formatted as its source shows it, and updates with it (P3);
- a slide or object can be a link target, with an anchor, so another tab can link to it.

**Acceptance (Chromium):**

- A `link` field to Sheet1!B2 shows "42" and shows "43" after B2 changes.

### SLIDES-TAB-007: The status bar

The shared status bar has the workbook tabs at the left (DOCS-BOOK-004). On the right, for a
slides tab: "Slide 3 of 12"; Notes (shows and hides the notes pane); the views Normal, Slide
Sorter and Reading View; and zoom − slider + "78%" and Fit Slide to Current Window. PowerPoint's
language and Give Feedback are left out, as the user chose for Sheets' status bar.

**Acceptance (Chromium):**

- A deck of three slides showing its second says "Slide 2 of 3", and "Slide 3 of 3" after
  New Slide.
- Notes hides and shows the notes pane, and shows it is on.
- The slider, − and + change the zoom from 10% to 400%, and the slide is drawn at that size;
  Fit Slide to Current Window fits it again and shows the fitted percent.
- Slide Sorter and Reading View switch views (later rounds).
