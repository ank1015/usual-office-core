# Documents: writing, alone and together

The Word references in `spec/reference/word/` describe the document editor.

## The tab

### DOCS-TAB-001: Opening a document

Home lists local documents. New document opens an empty document named “Untitled document” with the caret in its first paragraph. Opening a saved file returns to its own document route. Home supports rename, Word download and deletion with confirmation.

### DOCS-TAB-002: Its ribbon

While a document is open, the ribbon has File, then "Home" and the tabs of DOCS-VIEW-001
(tab list "Document commands"). Each tab has one horizontal row of controls in a ribbon card of consistent height, dividers and space below. At narrower widths, groups that no longer
fit move into "More options" from the right.

Home keeps Undo, Clipboard, Font, Paragraph, Styles and Editing in that order. Redo is in Undo's
menu. "More options" has Cut and Copy under Clipboard, and Increase Font Size, Decrease Font Size,
Clear All Formatting, Subscript and Superscript under Font. All six groups fit at 1280 pixels.
File provides Open, Export and Print.

### DOCS-TAB-003: Its status bar

Under the tab bar, at its left: "Page N of M" (the page the caret is on, of all of them) and
"N words" ("X of N words" while text is selected; a word is what is between spaces); at its
right, the zoom: "Zoom Out", a slider, "Zoom In" and its percentage, 10% at a time from 50% to
500%, 100% as a document opens. Zoom makes the pages and their text larger or smaller.

## Pages

### DOCS-PAGE-001: How the document is shown

The document is shown as Word shows it: white pages, each the document's page size (816 × 1056
pixels at 100% for Letter), a thin grey border round each, one under the other 16 pixels apart,
centred on the editor's grey, scrolled up and down. The canvas begins 4 pixels below the ribbon
card. Above the first page it keeps a 16-pixel inset at every document zoom. Text is inside its
margins (96 pixels at 100% for an inch).

### DOCS-PAGE-002: Text runs on to the next page

A paragraph whose lines do not fit on a page goes on, from the line that does not fit, at the
top of the next page's text. As text is written or taken out, pages are added and removed, and
lines move between them.

## Writing

### DOCS-EDIT-001: Typing

A click on a page puts the caret at the nearest place in its text. What is typed is put at the
caret, with the marks of the text before it (or those just chosen: Ctrl+B with no text
selected makes what is typed next bold), and replaces the selection, if there is one. What
keyboards in other languages compose is put in as they compose it. The browser marks words it
does not know, as on any page.

### DOCS-EDIT-002: Moving and selecting

The arrow keys, Home and End, Page Up and Page Down, Ctrl+← and Ctrl+→ (a word at a time),
Ctrl+Home and Ctrl+End (the document's start and end) move the caret; with Shift they select.
Dragging selects; a double click selects a word, a triple click its paragraph; Ctrl+A selects
everything. A selection may span paragraphs and pages.

### DOCS-EDIT-003: Enter, Backspace and Delete

Enter ends the paragraph at the caret (DOCS-MODEL-005): at the end of a heading, the next
paragraph is Normal. Backspace takes out the character before the caret, and at a paragraph's
start joins it onto the one before; Delete the character after it, and at its end joins the next
onto it. Ctrl+Backspace and Ctrl+Delete take out a word. With text selected, each takes it out,
across paragraphs too: what is left of the first and last paragraphs is joined.

### DOCS-EDIT-004: Cut, copy and paste

Ctrl+X, Ctrl+C and Ctrl+V cut, copy and paste the selection. Copied, it is text (its paragraphs
on lines of their own) and HTML (bold, italic, underline, strikethrough, colour, font, size,
headings and lists). Pasted: from a document, with its marks, styles and lists; from elsewhere,
HTML keeps bold, italic, underline, strikethrough, headings and lists, and other text is
plain; each line of plain text a paragraph. Ctrl+Shift+V pastes text only.

### DOCS-EDIT-005: Undo and redo

Ctrl+Z undoes and Ctrl+Y (or Ctrl+Shift+Z) redoes, as the ribbon's Undo and Redo do: typing a
word at a time (what was typed until a space, a move of the caret or another change), and every
other change at once. After undo or redo the caret is where the change was.

## Home

### DOCS-FONT-001: The font of the selection

The Font group shows the selection's font and size, as Word's: blank where the selection has
more than one; Bold, Italic, Underline, Strikethrough, Subscript and Superscript pressed while
all of it has that mark. Font names are listed in their own font; sizes are 8, 9, 10, 10.5, 11,
12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48 and 72, and any typed from 1 to 1638.

### DOCS-FONT-002: Changing it

Each control in the Font group sets its mark on the selected text, or on what is typed next at
the caret: Font, Font Size, Increase Font Size and Decrease Font Size (the next size of the
list), Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), Strikethrough, Subscript (Ctrl+=),
Superscript (Ctrl+Shift+=), Text Highlight Color (yellow, and its menu of Word's 15 colours
and "No Color") and Font Color (red, and its menu as Word's: Automatic, theme colours,
standard colours, `spec/reference/word/14-font-color.jpg`). Bold, Italic, Underline and the
others take the mark off when all of the selection has it. Clear All Formatting takes out every
mark and makes the paragraphs Normal.

### DOCS-PARA-001: Lists

Bullets and Numbering toggle a list for all selected paragraphs. Their libraries
offer the symbols and formats in DOCS-PARA-102 and None. Typing a list marker
followed by a space converts the paragraph to a list. In a list, Tab at the start
of a paragraph moves it a level in and Shift+Tab out. Enter
in an empty list paragraph ends the list; Backspace at its start takes it out of the list.

### DOCS-PARA-002: Indent, alignment and spacing

Decrease Indent and Increase Indent move a list paragraph a level out or in, and another by half
an inch. Align Left (Ctrl+L), Center (Ctrl+E), Align Right (Ctrl+R) and Justify (Ctrl+J), one
pressed for the selection's paragraphs. Line and Paragraph Spacing
(`spec/reference/word/13-line-spacing.jpg`): 1, 1.15, 1.5, 2, 2.5 and 3, the paragraphs' one
checked, and "Add Space Before Paragraph" (12 points) and "Remove Space After Paragraph", each
becoming its opposite when the paragraphs have that space.

### DOCS-STYLE-001: Styles

The Styles gallery shows Normal, No Spacing, Heading 1, Heading 2, Heading 3, Title, Subtitle and
Quote, each drawn in its look, the caret's paragraph's one chosen. Choosing one makes the
selected paragraphs that style. Ctrl+Alt+1, 2 and 3 make them Heading 1, 2 and 3, and
Ctrl+Shift+N Normal.

## Finding and replacing

### DOCS-FIND-001: The Editing group

Home's last group, Editing, has Find, Replace and Select side by side, each named on hover.
Select's menu has "Select All" (Ctrl+A), which selects the whole document. Ctrl+F does
what Find does and Ctrl+H what Replace does (⌘ on a Mac, where ⌘+Shift+H does it too, as ⌘+H
hides the app), wherever the keyboard is in the editor, never the browser's own find. Opened
with text selected in one paragraph, each searches for that text; else for what was last
searched for.

### DOCS-FIND-002: Find

Find opens Word's Navigation pane, "Navigation", at the pages' left, the keyboard in its box,
"Search document". What is typed in it is found as it is typed: every match is highlighted in the
text, the first at or after the selection is selected (and scrolled to, more strongly
highlighted), it says "N of M results" (the selected one of all; "1 of 1 result"; "No results"
when there are none), and its "Results" list each match in the words round it. Next result
(Enter) and Previous result (Shift+Enter) select the next and the previous match, round past
the document's end to its start and back; choosing one in the list selects it. Match case finds
only the text in the case typed; Whole words only, only where no letter, digit or `_` is just
before or after it. Text is found within a paragraph, never across two, as typed (never as a
pattern). The matches follow the document as it
changes, by anyone. Escape and ✕ close the pane, the keyboard back in the text, the match
selected.

### DOCS-FIND-003: Replace

Replace opens the "Find and Replace" dialog, as Word for the web's, over the document without
dimming it: "Find what" and "Replace with" (each shared with the Find pane's box), Match case and
Whole words only, then Replace, Replace All, Find Next and Cancel. Find Next (Enter) selects the
next match after the selection, round the document. Replace replaces the selected match and
selects the next; with no match selected, it first selects the next. Replace All replaces every
match and says "All done. We made N replacements." When nothing is found, it says "We couldn't
find what you were looking for." What is put in has the marks of the text it replaces (its first
character's). Each Replace, and each Replace All, is one change, undone at once (DOCS-EDIT-005).
Its matches are highlighted as the Find pane's are; Escape, Cancel and ✕ close it, the keyboard
back in the text.

### DOCS-PARA-101: Paragraph settings

The Paragraph launcher, Line Spacing Options and the text context menu open Paragraph.
Selected paragraphs accept alignment, left and right indents, first-line or hanging indents,
spacing before and after, single, multiple, exact or minimum line heights and contextual
spacing. Pagination honours widow/orphan control, keep with next, keep lines together and
page break before. Home can set paragraph direction, shading and individual borders.
Word interchange keeps these settings.

### DOCS-PARA-102: List libraries and values

The Bullet Library offers Word's symbols and Define New Bullet. Numbering offers the
five decimal, letter and Roman formats with a period, closing parenthesis or enclosing
parentheses. Typed list markers include a), A., i., 1) and decimal starts above one.
Multilevel List offers nine-level decimal outlines, alternating numbers and bullets.
Numbering and the list context menu can restart, continue or set a list's value.

### DOCS-PARA-103: Word list instances

Each numbering instance counts independently by level, including across intervening
prose. Level overrides, start values, heading style links and ancestor placeholders
determine the marker. Export preserves the numbering and its level definitions.

### DOCS-PARA-104: Tab stops and formatting marks

Tabs align following text to a left, centre, right or decimal stop, with optional dotted,
dashed or underlined leaders. Bar stops draw a rule. Tabs offers Set, Clear, Clear All and
the default interval. Ruler clicks add stops and dragging moves them. Word interchange
keeps stops and tab characters. Pasting text and replacing matches preserve literal tabs. Show/Hide ¶ toggles paragraph and whitespace marks in the
editor, including manual breaks. Ctrl+Shift+8 or Cmd+8 toggles the same setting.
