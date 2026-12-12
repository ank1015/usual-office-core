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
- The workbook copy (`packages/session/src/copy.ts`) holds a `Deck` per slides tab, as it holds a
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

The record keeps earlier versions as a sheet's grids do: when the tab's changes are folded into
it and its newest version is five minutes old or more (or it has none), what it held before
becomes a version, with the assets it named. File › Version History shows them in place of the
editor, as PowerPoint for the web's Version history (`193-version-history.png`): Back to
document; the version shown and Save a Copy, above its thumbnails, its slide, and its notes
behind a Notes button; and the Version History pane listing Current Version and the earlier
ones, newest first, each with ⋯ › Download (a .pptx of it). A version is only looked at; Save a
Copy adds it as a new slides tab named after this one, after the last tab, and shows it.

**Acceptance (Chromium):**

- A slides tab with a picture keeps it after a reload, with the bytes in the asset store once.
- After typing on a new presentation's slide, File › Version History lists Current Version and
  one earlier version; choosing the earlier one shows its slide, and Save a Copy adds "Slides 1
  (2)" with it; Back to document shows the editor again.

### SLIDES-TAB-003: In the menus

- **New Presentation** is in File › New after New HTML Page, and in the tab bar's Add menu after
  New HTML Page. It adds a slides tab after the last tab, named "Slides N" with the smallest
  N ≥ 1 that no tab has (ignoring case), with `Deck.create()`'s deck, and shows it.
- Undo in a tab just added by a New command (Document, Sheet, Canvas, HTML Page or
  Presentation), with nothing of its own to undo, takes the tab away, until anything else
  changes the workbook on this page.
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
  PowerPoint (.pptx), and PowerPoint for the web's Export: Download as PDF and Export to images
  (`74-file-export.jpg`); Video and HTML show (SLIDES-SHOW-007) come with Phase 4. Its Export to
  ODP is Not planned for now. Choose Tabs (DOCS-BOOK-009) includes slides tabs.
- **Print** is PowerPoint for the web's (`75-file-print.jpg`): Print full page slides, Print
  slides with notes, Print handouts.

File › Export › This Presentation lists Download as PowerPoint (.pptx), Download as PDF, Export
to images and Download as Usual Office Workbook (.uoffice). PowerPoint for the web's Save a copy
(Create a copy online, Download a copy, `73-file-save-a-copy.jpg`) is the workbook's File ›
Create a Copy.

- **Print and Download as PDF** use the app's print path, as documents and canvases do
  (DOCS-PRINT-002, CANVAS-IO-006), with no dialog of their own: the pages go straight to the
  browser's print, as PowerPoint for the web's do after "Saving any changes…" (`82-print-saving.jpg`), where Save as PDF writes the file, suggested the tab's name. Print full page
  slides (and Download as PDF, and ⌘P on the slides tab) gives one page per slide at the
  slide's size; Print slides with notes one page per slide at the notes size, the slide above
  its notes (`deck.notesPage`); Print handouts three slides to a page at the notes size, down
  its left, framed. Hidden slides are printed too, as PowerPoint's Print Hidden Slides is on by
  default. Each page sets the browser's page to its own size with no margin. The pages are
  drawn as SLIDES-RENDER-006 says, so text stays text. The pages leave the document when the
  browser's print closes.
- **Export to images** downloads `<tab>.zip` of `Slide1.png`, `Slide2.png`, …, each slide
  1,920 px wide, its height following the slide's shape.

**Acceptance (Chromium):**

- Opening a corpus `.pptx` gives a workbook with one slides tab showing its first slide.
- Download as PowerPoint gives a file that opens again with the same slides.
- Opening a .pptx with pictures keeps them after a reload.
- Upload From Device with a .pptx adds a slides tab named after the file to the open workbook.
- Choose Tabs offers a slides tab and writes it into the `.uoffice` file.
- File › Print lists Print full page slides, Print slides with notes and Print handouts.
- Print full page slides on a deck of three slides, one hidden, prints three pages at the
  slide's size whose text is the slides' text as text; Print slides with notes gives portrait
  pages with each slide's notes; Print handouts gives one page.
- Export to images on a widescreen deck of three slides gives a zip of three 1,920 × 1,080
  PNGs.
- A .pptx with macros shows the notice "Left out: macros (kept, not run)." above the slides,
  and its × dismisses it for good.

### SLIDES-TAB-006: Data links

A slides tab takes part in the workbook's data links (spec/links/links.md):

- a chart can follow a sheet range (SLIDES-CHART-003);
- a text field of kind `link` shows a linked value, a cell, a range's first value or a named
  value, formatted as its source shows it, and updates with it (P3). Cells copied in a sheet of
  the same workbook and pasted into text offer Paste Options' **Link** after PowerPoint's three
  (LINK-UI-002), which puts the field in place of what was pasted. While the editor is open
  each link field follows its sheet: a new value is set with `refreshField`, with no undo step
  of its own; a source that cannot be read leaves the text it shows (LINK-ERROR-001);
- a slide or object can be a link target, with an anchor, so another tab can link to it.

**Acceptance (Chromium):**

- A `link` field to Sheet1!B2 shows "42" and shows "43" after B2 changes.

### SLIDES-TAB-007: The status bar

The shared status bar has the workbook tabs at the left (DOCS-BOOK-004). On the right, for a
slides tab, as PowerPoint for the web's: "Slide 3 of 12"; Notes (shows and hides the notes pane,
in Normal view only); the views Normal, Slide Sorter and Slide Show ("Start Slide Show from
Current Slide"); and zoom − slider + "78%" and Fit Slide to Current Window. PowerPoint's
language and Give Feedback are left out, as the user chose for Sheets' status bar.

**Slide Show** plays the deck from the shown slide full screen, where the browser allows it, and
in the editor's window otherwise, on black (SLIDES-SHOW-002's keys): a click, Space, Enter, N,
→, ↓ and Page Down go to the next slide that is not hidden; P, ←, ↑, Page Up and Backspace to
the one before; Home and End to the first and last. After the last comes a black page, "End of
slide show, click to exit."; going on from it, Escape, or leaving full screen goes back to the
view it was started from, at the slide shown. Its bar, at the bottom left on hover, has
Previous, "3 of 8" and Next. The rest of SLIDES-SHOW comes with Phase 4.

**Acceptance (Chromium):**

- A deck of three slides showing its second says "Slide 2 of 3", and "Slide 3 of 3" after
  New Slide.
- Notes hides and shows the notes pane, and shows it is on.
- The slider, − and + change the zoom from 10% to 400%, and the slide is drawn at that size;
  Fit Slide to Current Window fits it again and shows the fitted percent.
- Normal and Slide Sorter switch views, the view shown pressed (SLIDES-EDIT-009); in Slide
  Sorter the zoom is off and there is no Notes; in Slide Master view the views are off, there is
  no Notes, and it still says "Slide 1 of 3".
- Slide Show on the first of three slides shows it alone on black; → and a click show slides 2
  and 3, skipping a hidden one; the bar's Previous goes back one; after the last, → shows "End
  of slide show, click to exit.", and → again goes back to Normal view at the last slide.
