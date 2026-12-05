# Documents: Insert, Layout and References

Phase 3 of `docs/plans/docs.md` in the app, over the engine of `spec/docs/engine-blocks.md`
(decision 0030). Word for the web is the reference: `spec/reference/word/03-insert-ribbon.png`,
`04-layout-ribbon.png`, `05-references-ribbon.png`.

### DOCS-TAB-004: The tabs

While a document is open the ribbon has File, "Home", "Insert", "Layout", "References", "Review"
and "View", in that order. With the caret in a table, "Table Design" and "Table Layout" follow.
Each uses the single-row ribbon of DOCS-TAB-002, including the table styles gallery and Layout's
Indent and Spacing fields.

## Insert

### DOCS-INSERT-001: Page break

Insert's "Page Break" (and Ctrl/⌘+Enter) ends the paragraph at the caret and starts the rest on a
new page (`pageBreakBefore`). The page break is shown at the end of the page before it as Word
shows one with formatting marks hidden: the page simply ends.

### DOCS-INSERT-002: Tables

"Table" opens a grid of 10 × 8 squares ("Insert Table"): hovering shows `N x M Table`, a click
puts in a table of that many columns and rows after the caret's paragraph, as wide as the text,
columns equal, style Table Grid, the caret in its first cell; and "Insert Table…", a dialog with
Number of columns and Number of rows. In a table, Tab moves to the next cell (at the last, a new
row), Shift+Tab to the one before, and the arrow keys move between cells at a cell's edges.
Typing, formatting, Enter and the rest work in a cell as in the body. Column borders can be
dragged to change the widths.

### DOCS-INSERT-003: Table Design and Table Layout

Table Design: the table styles (DOCS-TABLE-001) drawn as Word draws them, "Shading" (a colour for
the selected cells) and "Borders" (All Borders, Outside Borders, Inside Borders, No Border).
Table Layout: "Insert Above", "Insert Below", "Insert Left", "Insert Right"; "Delete" (Delete
Cells… as Delete Columns and Delete Rows, Delete Columns, Delete Rows, Delete Table); "Merge
Cells" and "Split Cells"; "Repeat Header Rows"; and the cell's alignment top, centre and bottom.
Selecting across cells selects cells, shaded as Word shades them.

### DOCS-INSERT-004: Pictures

"Pictures" › "This Device…" puts in a picture from a file (PNG, JPEG, GIF, WebP, SVG) at the caret,
as large as it is up to the text's width. A picture pasted or dropped is put in the same way.
Clicking a picture selects it, with Word's eight handles: dragging a corner resizes it keeping its
shape, as one change. "Edit Alt Text…" in its menu (right click) sets its alternative text.
Delete and Backspace take it out as a character.

### DOCS-INSERT-005: Links

"Link" (and Ctrl/⌘+K) opens "Insert Link": "Text to display" (the selection's text) and
"Address", and "Insert". With the caret in a link it is "Edit Link", with "Remove Link". A link
is drawn in the Hyperlink style; Ctrl/⌘+click opens it in a new tab, a click puts the caret in it.
Typing a URL and a space makes it a link.

### DOCS-INSERT-006: Header and footer

"Header & Footer" opens the header of the caret's page for editing: the body is dimmed, the
header and footer are edited as text is, and "Close Header and Footer" (and Escape) ends it. A
double click in a page's top or bottom margin does the same. The header and footer are shown on
every page. Edits in them are the document's (`setDocPart` to make one, then paragraph edits).

### DOCS-INSERT-007: Page numbers

"Page Numbers" opens a menu: "Top of Page" and "Bottom of Page", each with "Left", "Center" and
"Right"; "Page X of Y" at the bottom centre; and "Remove Page Numbers". Each makes the header or
footer one with the page's number (and the number of pages) in it, aligned so.

### DOCS-INSERT-008: Symbols and emoji

"Symbol" opens a menu of Word's common symbols (© ® ™ § ¶ € £ ¥ ° ± × ÷ ≠ ≤ ≥ ∞ … — – • → ←), a
click typing it. "Emoji" opens a picker of emoji by group, with a search box; a click types it.

### DOCS-INSERT-009: A value from the workbook

Insert's "Workbook" group has "Cell Value": a dialog "Insert Cell Value" with "Cell" (an address
with its sheet, as `Data!B2`, and a list of the workbook's sheets) and "Insert". It puts in the
cell's value as its sheet shows it, kept up to date as the sheet changes, shaded light grey as
Word shades fields when the caret is in it.

### DOCS-INSERT-010: A table from the workbook

Insert's Workbook group has "Sheet Table". "Insert Sheet Table" has "Range" (a sheet-qualified
address), a "Sheet" list, "Use the sheet's formatting" (checked), and "Insert". It puts the
range after the caret's paragraph. Its rows flow across pages and print as shown. Clicking a
cell selects the whole table. "Edit in Sheet" selects its source range. "Convert to Table"
makes its shown cells editable in one change. With sheet formatting off, Table Design sets
its table style.

## Layout

### DOCS-LAYOUT-001: Page setup

Layout's "Margins" (Normal, Narrow, Moderate, Wide as Word's, each with its sizes, and "Custom
Margins…", a dialog with Top, Bottom, Left and Right in inches), "Orientation" (Portrait,
Landscape), "Size" (Letter, Legal, Executive, A4, A5, Tabloid, each with its size) and "Breaks"
(Page) change the document's page (`setDocPage`), one pressed for the page as it is. Every page
follows.

### DOCS-LAYOUT-002: Paragraph

Layout's Paragraph group: Indent "Left" and "Right" (inches) and Spacing "Before" and "After"
(points), as Word's spin boxes, for the selected paragraphs; blank where they differ. On the
one-row ribbon an icon stands for each field's name, which is its accessible name, and its tooltip
reads "Indent Left", "Indent Right", "Spacing Before" or "Spacing After". Every Layout group fits at
1280 pixels.

### DOCS-LAYOUT-003: Page background

"Page Color" (Word's colour menu and "No Color") and "Page Borders" (a dialog: None or Box; style,
colour and width) set the page's colour and border, on every page.

### DOCS-LAYOUT-004: Columns

Layout's “Columns” sets One, Two, Three, Left (narrow left) or Right (narrow right).
“More Columns…” sets the number, equal column width or individual widths, spacing and
a line between columns. Body text, pictures and table rows fill each column in turn,
then the next page, on screen and in print. “Breaks” → “Column” splits at the caret
and starts the following text in the next column. Headers, footers and footnotes span
the page; contents entries give the physical page number.

## References

### DOCS-REF-001: Table of contents

"Table of Contents" ("Insert Table of Contents") puts one in at the caret's paragraph, with a
"Contents" heading before it; "Remove Table of Contents" takes it out. It lists the headings
(levels 1 to 3), each with dots to its page's number at the right; a click on an entry goes to
its heading. It changes as headings and pages do. Update Table of Contents is not there: it is
never out of date.

### DOCS-REF-002: Footnotes and endnotes

"Insert Footnote" (Ctrl/⌘+Alt+F) puts a footnote's reference at the caret and the caret in its
text, at the bottom of the reference's page under a short line; "Insert Endnote" (Ctrl/⌘+Alt+D)
the same, after the document's last paragraph. References are superscript numbers, footnotes
1, 2, 3 and endnotes i, ii, iii, in their order. "Show Footnotes" and "Show Endnotes" move to
them. A double click on a note's number goes to its reference and back.
