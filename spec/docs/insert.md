# Documents: Insert, Layout and References

The editor uses the document blocks in `engine-blocks.md` and the Insert, Layout and References ribbon references in `spec/reference/word/`.

### DOCS-TAB-004: The tabs

While a document is open the ribbon has File, "Home", "Insert", "Layout", "References", "Review",
"View" and "Help", in that order. With the caret in a table, "Table Design" and "Table Layout" follow.
Each uses the single-row ribbon of DOCS-TAB-002, including the table styles gallery and Layout's
Indent and Spacing fields.

## Insert

### DOCS-INSERT-001: Page break

Insert's "Page Break" (and Ctrl/⌘+Enter) ends the paragraph at the caret and starts the rest on a
new page (`pageBreakBefore`). The page break is shown at the end of the page before it as Word
shows one with formatting marks hidden: the page simply ends. Page Break and its
shortcut are unavailable in table cells, headers, footers and notes.

### DOCS-INSERT-002: Tables

"Table" opens a grid of 10 × 8 squares under "Insert Table": hovering (or the arrow keys) shows
`N x M Table`, a click puts in a table of that many columns and rows after the caret's paragraph,
as wide as the text, columns equal, style Table Grid, the caret in its first cell; and "Choose row
and column", the Insert Table dialog with Number of columns and Number of rows. In a table, Tab moves to the next cell (at the last, a new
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

"Pictures" › "This Device" (under "Insert Picture From") puts in a picture from a file (PNG, JPEG, GIF, WebP, SVG) at the caret,
as large as it is up to the text's width. A picture pasted or dropped is put in the same way.
Clicking a picture selects it, with Word's eight handles: dragging a corner resizes it keeping its
shape, as one change. "Edit Alt Text…" in its menu (right click) sets its alternative text.
Delete and Backspace take it out as a character. "Shapes" opens Word's gallery, each shape under
its heading (Lines, Rectangles, Basic Shapes, Block Arrows, Callouts); Basic Shapes' first, "Text
Box", puts in a box to type in.

### DOCS-INSERT-005: Links

"Link" (and Ctrl/⌘+K) opens "Insert Link": "Text to display" (the selection's text) and
"Address", and "Insert". With the caret in a link it is "Edit Link", with "Remove Link". A link
is drawn in the Hyperlink style; Ctrl/⌘+click opens it in a new tab, a click puts the caret in it.
A bare e-mail address in the dialog gets a mailto destination. Typing a URL or e-mail
address followed by Space or Enter makes it a link. Link's ⌄ has "Insert Link" (with its
shortcut) and "Linked Content…" (live links to other files).

### DOCS-INSERT-011: Table of Contents and Bookmarks

Insert's "Table of Contents" puts in the contents as References' "Insert Table of Contents" does.
"Bookmarks" opens a menu: "New Bookmark", the Bookmark dialog (name, Add, Delete, Go to, the
hidden ones on request; also Ctrl/⌘+Shift+F5), and "All Bookmarks", the Navigation pane's
Headings, which lists the bookmarks among the headings where each starts; a click selects one.

### DOCS-INSERT-006: Header and footer

"Header & Footer" opens the header of the caret's page for editing: the body is dimmed, the
header and footer are edited as text is, and "Close Header and Footer" (and Escape) ends it. A
double click in a page's top or bottom margin does the same. The header and footer are shown on
every page. Edits in them are the document's (`setDocPart` to make one, then paragraph edits).

### DOCS-INSERT-007: Page numbers

"Page Numbers" opens a menu as Word's: under "Add to Header or Footer", six pages drawn with the
number where each puts it (Top Left, Top Center, Top Right, Bottom Left, Bottom Center, Bottom
Right); "Include Page Count", a check box for "Page X of Y"; "Manage Page Number", the Page Number
Settings dialog (Number format; Continue from previous section or Start at); and "Remove Page
Numbers". Each place makes the header or footer one with the page's number (and, with the count,
the number of pages) in it, aligned so.

### DOCS-INSERT-008: Symbols and emoji

Symbol and Emoji open compact galleries. Choosing a glyph replaces the selection with it.

### DOCS-INSERT-010: More Symbols and More Emojis

More Symbols opens the Symbol dialog with a font, Unicode subset, character grid, recently used
symbols and hexadecimal character code. More Emojis opens a searchable picker with categories.

### DOCS-INSERT-009: Equations

Insert › Equation opens the Equation Tools pane, as Word's: a box that accepts a linear
expression with fractions, radicals, subscripts and powers, its typeset preview, and "Insert on
page" (or Enter), which puts it at the caret and gives the keyboard back to the page; the pane
stays open. Its tabs: Recent (the equations last inserted, and common equations), Symbols (by
group) and Structures (Subscripts and Superscripts, Fractions, Brackets, Radicals, Large
Operators, Functions), each choice put at the box's caret. Double-click opens an existing
equation in the pane, with "Update equation". Each equation occupies one text position.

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

"Page Color" (Word's colour menu and "No Color") and "Page Borders" (DOCS-LAYOUT-007) set the
page's colour and border.

### DOCS-LAYOUT-004: Columns

Layout's “Columns” sets One, Two, Three, Left (narrow left) or Right (narrow right).
“More Columns…” sets the number, equal column width or individual widths, spacing and
a line between columns. Body text, pictures and table rows fill each column in turn,
then the next page, on screen and in print. “Breaks” → “Column” splits at the caret
and starts the following text in the next column. Headers, footers and footnotes span
the page; contents entries give the physical page number.

### DOCS-LAYOUT-005: More Paper Sizes

Size › “More Paper Sizes…” opens Paper Size with Width and Height. The measurements accept units
as in DOCS-LAYOUT-006. Both dimensions must be between 1 and 22 inches and leave at least an inch
inside the existing margins. OK applies the dimensions in one undoable change.

### DOCS-LAYOUT-006: Measurement units and limits

Layout’s Indent and Spacing fields accept decimal numbers, optionally followed by inches
(`"`, `″`, `in`), `cm`, `mm`, `pt` or `pc`. Unsuffixed values use the field’s displayed unit.
Indent accepts −22 to 22 inches and spacing 0 to 1584 points. Steppers stop at those limits.
A typed measurement outside the range restores the previous value and displays Word’s range
message.

### DOCS-LAYOUT-007: Page Borders

Page Borders is a menu, as Word's. Under Border Options a row of buttons turns the Box and each
edge (Top, Bottom, Left, Right) on and off at once, pressed while drawn. Weight (¼ to 6 pt),
Style (Single, Double, Dashed, Dotted) and Color change the line, adding a box when there is no
border yet. Apply to offers the whole document, its first page only or all pages except the
first. Remove Page Border takes it off. More Border Options… opens the dialog: None, Box, Shadow,
3-D and Custom; line style, color and width; the edges in Custom; Apply to; and Options, the four
distances in points, measured from paper edges or text margins. The editor and print use the same border. The native file and Word file retain
the supported border settings.

### DOCS-LAYOUT-008: Line Numbers

Line Numbers offers None, Continuous, Restart Each Page, Restart Each Section, Suppress for
Current Paragraph and Line Numbering Options. Options sets the starting number, distance from
text and count interval. Numbering counts body text lines in reading order, including wraps, and
draws the numbers to the left of the text in the editor and on paper. Tables, notes, contents
and suppressed paragraphs are skipped. Imported section boundaries can restart numbering.
The native document preserves the settings and Word interchange uses `w:lnNumType` and
`w:suppressLineNumbers`. Undo restores the previous settings.

## References

### DOCS-REF-001: Table of contents

"Table of Contents" ("Insert Table of Contents") puts one in at the caret's paragraph, with a
"Contents" heading before it; "Remove Table of Contents" takes it out. It lists the headings
(levels 1 to 3), each with dots to its page's number at the right; a click on an entry goes to
its heading. It changes as headings and pages do. An imported hand-formatted contents list\nkeeps its text and page numbers until Update Table rebuilds it from the headings. Undo restores\nthe imported list.

### DOCS-REF-002: Footnotes and endnotes

"Insert Footnote" (Ctrl/⌘+Alt+F) puts a footnote's reference at the caret and the caret in its
text, at the bottom of the reference's page under a short line; "Insert Endnote" (Ctrl/⌘+Alt+D)
the same, after the document's last paragraph. References are superscript numbers, footnotes
1, 2, 3 and endnotes i, ii, iii, in their order. "Show Footnotes" and "Show Endnotes" move to
them. A double click on a note's number goes to its reference and back.

### DOCS-REF-003: Named ranges and links to places

A bookmark has a document-wide ID, an editable Word bookmark name and an ordered pair of
paragraph IDs and UTF-16 offsets. The ID survives naming and text changes. Both endpoints
move through edits with the same boundary bias and deletion rules as comment ranges.
A heading's paragraph ID identifies its whole current text. Resolving a file ID and anchor
ID gives the current range and its text. Open the file and call `Document.resolveAnchor(id)`.
Paragraph boundaries contribute a newline and inline objects occupy one U+FFFC position. Native files and Word interchange retain named
ranges, including hidden names beginning with an underscore.

Insert › Bookmark adds the current selection, deletes a bookmark or goes to it. The list
sorts by name or location and can include hidden bookmarks. Insert Link › This document
offers headings and bookmarks. Ctrl/⌘+click follows the link. Copy link on its card copies
a local document URL which opens at the destination.

### DOCS-REF-004: Custom table of contents

Custom Table of Contents selects the last included heading level (1–9), tab leader, page
number visibility and alignment, and heading links. Word export writes a TOC field with
the corresponding switches and hyperlinks to stable heading anchors.

### DOCS-REF-005: Note options and continuation

Footnote and Endnote options choose number format, starting number, numbering restart
and placement and convert between note kinds. Footnote Text uses 10 points and reference
marks are superscript. A short separator precedes the first note and a full-width
continuation separator precedes a continued footnote. The body and its break indicators
stay outside the space reserved for notes. Word files retain options and separators.

### DOCS-REF-006: Captions and cross-references

Insert Caption numbers Figure, Table and Equation captions independently with SEQ fields
in the Caption style. Cross-reference inserts text, page number or relative position for
a heading, bookmark, footnote or caption. Update Field refreshes the result. Word files
retain REF and PAGEREF instructions.

**DOCS-REF-007.** Copy Link on selected text creates a hidden bookmark for that range.
Text box paragraphs can own bookmark ranges and numbered captions. Opening a link to a
bookmark inside a text box moves the caret into that box. In Reviewing mode, bookmarks
follow their text through review decisions. An inserted caption or cross-reference can
be accepted or rejected with its text.
