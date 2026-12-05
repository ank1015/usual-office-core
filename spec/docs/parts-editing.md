# Editing document parts

These interactions revise the contents-entry click in DOCS-REF-001 and the editing-view break
display in DOCS-INSERT-001.

### DOCS-PART-101: Page numbers in an occupied margin

Adding Page X of Y keeps authored footer paragraphs and their formatting and adds the centered
numbering on its own line. Removing the numbers leaves the authored content. Undo restores the
previous footer.

### DOCS-PART-102: Returning to the body

Double-clicking body text while editing a header or footer resumes typing at the clicked
character boundary. Escape from the margin returns to the saved body selection.

### DOCS-PART-103: Selecting and removing a table of contents

Clicking the title or a row selects that table of contents. It can also receive keyboard focus
as a whole. Delete, Backspace and Remove Table of Contents remove the selected table. Undo
restores it in its original position.

### DOCS-PART-104: Following a contents entry

A plain click selects the table. Cmd-click on Mac or Ctrl-click on Windows follows the entry
and places the caret at the start of its heading.

### DOCS-PART-105: Comment anchors and margin cards

Clicking commented text marks the matching margin card as current. Clicking the card text
selects its anchored passage and gives the document the keyboard. Typing replaces the
selection. Reply and other controls keep their usual actions.

### DOCS-PART-106: Continuing after a link

After linking selected text, the caret is collapsed at the end of the label. Punctuation
typed next follows the intact link, outside its formatting.

### DOCS-PART-107: Inspecting a hyperlink

Hovering over or clicking a link shows its destination and Open, Edit and Remove actions.
Open follows the destination. Edit opens that link's dialog. Remove keeps its label as text.
Inspecting the destination does not move the caret on hover.

### DOCS-PART-108: Manual break markers

When Show/Hide ¶ is enabled, a manual page or column break has a dotted marker labelled “Page Break” or “Column Break”
in the editing view. Removing the break removes its marker. Markers contribute no text to
the document and do not print.

### DOCS-PART-109: Selecting a suggestion

Clicking a suggestion's description selects its affected text in the document and identifies
the current card. Accept and Reject continue to act on their own suggestion.

### DOCS-PART-110: Finding text in every part

Find lists matches in the body, headers, footers, footnotes and endnotes. Each repeated
header or footer is searched once. Moving between results keeps focus in Find. Closing Find
returns the keyboard to the selected match in its part.

### DOCS-PART-111: Following a note number

Clicking a footnote or endnote reference takes the caret to the note. Clicking its return
number takes it back just before the reference. The existing double-click gestures also work.

### DOCS-SECTION-001: Word breaks and sections

Manual line breaks stay inside their paragraph. Manual page breaks and page-break-before
start a new page. Layout › Breaks inserts a Next Page, Continuous, Even Page or Odd Page
section at the selection. Show/Hide ¶ displays one marker with its section break type. The marker can be deleted, and undo restores the break. Print and Print Preview omit these marks. Sections
keep their page size, margins, orientation and columns in the editor and Word files.

### DOCS-SECTION-002: Section headers, footers and page numbers

Header & Footer opens the active page's margin. Its contextual tab switches margins or
sections, links a margin to the preceding section, selects different first or odd/even
pages, removes the active header or footer and closes margin editing. Each variant
inherits its own preceding story until unlinked. The default center and right tab stops
are 3.25 and 6.5 inches from the left text margin on Letter with normal margins.

Format Page Numbers selects decimal, upper/lower Roman or upper/lower letter numbering
and a start value or continuation. PAGE follows that numbering, NUMPAGES counts physical
document pages and SECTIONPAGES counts the section's pages. Word interchange retains the
section properties and story relationships. Version 1 documents without section data
keep their original page setup, header and footer. A paragraph’s optional `sectionEnd` stores
the setup for the section ending at its paragraph mark. The document page stores the final
section. A missing margin variant inherits independently from the preceding section.
