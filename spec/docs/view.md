# Documents: View, Review, printing

Part of phase 4 of `docs/plans/docs.md`: a document's View tab, its Review tab (without comments
and suggestions, which come with their own requirements), and printing. Word for the web is the
reference (`spec/reference/word/06-review-ribbon.png`, `07-view-ribbon.png`).

## The ribbon

### DOCS-VIEW-001: The tabs

While a document is open, the ribbon has File, "Home", "Review" and "View" (tab list "Workbook
commands"), in that order; Insert, Layout and References come in with phase 3 between Home and
Review. Both Review and View use the single-row ribbon of DOCS-TAB-002.

## View

### DOCS-VIEW-002: Zoom

View's Zoom group: "Zoom" (a menu of 50%, 75%, 100%, 150%, 200%, and the zoom as it is), "100%",
"One Page" (a whole page fits the window's height) and "Page Width" (a page fits its width). Each
sets the zoom the status bar shows (DOCS-TAB-003).

### DOCS-VIEW-003: Ruler

"Ruler" (pressed while shown, off as a document opens) shows Word's ruler above the pages: inches
from the page's left edge, its margins shaded, and the caret's paragraph's left indent, first line
indent and right indent as markers. Dragging a marker sets that indent of the selected paragraphs
(`setParagraph`), an eighth of an inch at a time, as one change.

### DOCS-VIEW-004: Navigation

"Navigation" (pressed while open) opens the Navigation pane (DOCS-FIND-001) at "Headings": the
document's headings, indented by their level, the caret's one marked; clicking one puts the caret
at its start and scrolls to it. The pane's "Results" is its search. The list changes as the
document does.

### DOCS-VIEW-005: Immersive Reader

"Immersive Reader" shows the document by itself across the window, its text larger and its lines
apart, with "Text Size" (larger and smaller), "Line Focus" (one, three or five lines shown, the
rest shaded, moved with the arrow keys) and "Exit Immersive Reader" (and Escape), back to the
document where it was. It changes nothing.

## Review

### DOCS-REVIEW-001: Word Count

Review's Proofing group has "Word Count", which opens a dialog "Word Count": Pages, Words,
Characters (no spaces), Characters (with spaces) and Paragraphs, of the selection when text is
selected, else of the document; and "OK". Words as DOCS-TAB-003 counts them; a paragraph is one with
text.

### DOCS-REVIEW-002: Changes and history

Review has "Changes and History", with "Show Changes" and "Version History", as a sheet's Review
has them (decision 0016), on the whole workbook.

## Printing

### DOCS-PRINT-001: Print

File's "Print" (and Ctrl/⌘+P while a document is open) prints the document's pages as they are
shown: each page a sheet of paper of its size, its margins, without the editor's grey, ribbon,
carets, selections or others' marks.

### DOCS-PRINT-002: A PDF

File › Export has "Download as PDF (.pdf)" on a document's tab: it opens the browser's print of the
pages (DOCS-PRINT-001), named after the document, to save as a PDF.
