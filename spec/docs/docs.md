# Documents: writing, alone and together

The Word references in `spec/reference/word/` describe the document editor.

## The tab

### DOCS-TAB-001: Opening a document

Home lists local workbooks (`spec/docs/workbooks.md`). New opens a workbook named “Untitled workbook” with one empty document, “Document 1”, with the caret in its first paragraph. Opening a saved workbook returns to its own route, at the document last shown. Home supports rename, Word download and deletion with confirmation.

### DOCS-TAB-002: Its ribbon

While a document is open, the ribbon has File, then "Home" and the tabs of DOCS-VIEW-001
(tab list "Document commands"). Each tab has one horizontal row of controls in a ribbon card of consistent height, dividers and space below. At narrower widths, groups that no longer
fit move into "More options" from the right. At the tab row's right are "Editing" (its mode
menu), "Comments" and a chevron that collapses the ribbon to its tabs ("Collapse the ribbon") and
shows it again ("Expand the ribbon"); choosing a tab also shows it.

Home keeps Undo, Clipboard, Font, Paragraph, Styles and Editing in that order, as Word for the
web's single-line ribbon. Redo is in Undo's menu. Clipboard is one menu: Cut, Copy, Paste, Paste
Text Only and Paste With Merge Formatting. Font ends with "More Formatting Options" (Subscript,
Superscript, Clear Formatting) and Paragraph with "More Paragraph Options" (Special Indent,
Left-to-Right and Right-to-Left Text Direction, Show/Hide ¶). All six groups fit at 1280 pixels.
File provides Open, Export and Print.

### DOCS-TAB-003: Its status bar

At the bottom right, with the document tabs of DOCS-BOOK-004 at the left: "Page N of M" (the page the caret is on, of all of them),
"N words" ("X of N words" while text is selected; a word is what is between spaces), and the
zoom: "Zoom Out", the percentage, "Zoom In" and "Fit". Zoom Out and Zoom In go 10% at a time from
10% to 500%, 100% as a workbook opens (DOCS-BOOK-004). The percentage opens a menu of View's zoom choices. Zoom
makes the pages and their text larger or smaller.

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
plain; each line of plain text a paragraph. Ctrl+Shift+V pastes text only unless it is
applying copied formatting to a selection (DOCS-FONT-003).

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
the caret: Font, Font Size, Grow Font Size and Shrink Font Size (the next size of the
list), Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), Strikethrough, Subscript and
Superscript (DOCS-KEY-012), Highlight (yellow, and its menu, Highlight Color, of Word's 15 colours
and "No Color") and Font Color (red, and its menu as Word's: Automatic, theme colours,
standard colours, `spec/reference/word/14-font-color.jpg`). Bold, Italic, Underline and the
others take the mark off when all of the selection has it. Clear Formatting takes out every
mark and makes the paragraphs Normal.

### DOCS-FONT-003: Format Painter

Click Format Painter beside Paste to copy the selection's character formatting and apply it to
the next selection. A click in a word paints that word. Double-click the ribbon button to keep
painting new selections until Escape or another click on Format Painter. When both source and
destination include an entire paragraph and its mark, the formatting includes its style, list,
alignment, indents and spacing. Ctrl/⌘+Shift+C copies formatting. Ctrl/⌘+Shift+V applies it to a
selection when formatting has been copied. Each application is one undoable edit.

### DOCS-FONT-004: Change Case

The Change Case menu offers “Sentence case.”, “lower case”, “UPPER CASE”, “Capitalize Each Word”
and “tOGGLE cASE”. It changes the selection or the word at the caret and retains the formatting,
links and inline objects. Shift+F3 cycles through lowercase, title case and uppercase. Each
change is one undo step and keeps the text selected.

### DOCS-FONT-005: Font sizing and clearing shortcuts

Grow Font Size and Shrink Font Size sit beside the size box. Ctrl/⌘+Shift+> and
Ctrl/⌘+Shift+< step through the size list. Ctrl/⌘+] and Ctrl/⌘+[ change the size by one point.
Ctrl/⌘+Space clears direct character formatting, including color and highlight, while retaining
links and paragraph settings.

### DOCS-FONT-006: Entering a size and choosing a font

The Font Size box accepts half points and clamps numeric entries to 1–1,638 points. An invalid
entry leaves the old size and shows “This is not a valid number.” The font dropdown lists Theme
Fonts with Headings and Body labels, Most Recently Used fonts, and All Fonts. All Fonts includes
the bundled families and common installed families detected in the browser. Available fonts are
shown in their own face. Typing filters the list and Enter accepts the typed name.

### DOCS-FONT-007: Custom Colors

Font Color and Highlight Color use square color swatches. More Colors opens the Custom Colors
dialog with the selection's current font color, a color spectrum, a Hue slider, a preview, and
editable Hex, Red, Green and Blue fields. The controls stay in sync and are keyboard operable.

### DOCS-FONT-008: Google Fonts

New documents use Calibri with bundled Carlito as its fallback. The font picker lists Google
Fonts after the installed and bundled fonts. The font search includes the catalogue, and
category filters narrow the Google Fonts section. The picker uses the interface font and a
download indicator until a family is ready, and shows when a download is in progress or fails.

Applying a catalogue family or opening a native or Word document that uses one loads it in the
background when the font is unavailable locally. The editor keeps the family name and draws
with a fallback while it waits. When the font is ready, the editor measures and paginates again.
Downloaded fonts are available offline on the same browser. File > Options > Download Google
Fonts when used is on by default and controls new downloads. Word export keeps the family name.

### DOCS-PARA-001: Lists

Bullets and Numbering toggle a list for all selected paragraphs. Their libraries
offer the symbols and formats in DOCS-PARA-102 and None. Typing a list marker
followed by a space converts the paragraph to a list. In a list, Tab at the start
of a paragraph moves it a level in and Shift+Tab out. Enter
in an empty list paragraph ends the list; Backspace at its start takes it out of the list.

### DOCS-PARA-002: Indent, alignment and spacing

Decrease Indent and Increase Indent move a list paragraph a level out or in, and another by half
an inch. Text Alignment shows the paragraphs' alignment and drops down "Alignment", a row of Align
Left (Ctrl+L), Center (Ctrl+E), Align Right (Ctrl+R) and Justify (Ctrl+J), the paragraphs' one
framed. Line Spacing (`spec/reference/word/13-line-spacing.jpg`): 1, 1.15, 1.5, 2, 2.5 and 3, the
paragraphs' one checked, Line Spacing Options (the Paragraph dialog), and "Add Space Before
Paragraph" (12 points) and "Remove Space After Paragraph", each becoming its opposite when the
paragraphs have that space. More Paragraph Options › Special Indent makes a first-line or
hanging indent of half an inch, or none.

### DOCS-PARA-003: List marker formatting

A bullet or number uses the paragraph mark's font, size, weight, italic and color. Formatting a
selection that includes a paragraph mark formats the label with it. Formatting text within the
item leaves the label as it was.

### DOCS-STYLE-001: Styles

The Styles gallery shows recommended styles, including Normal, No Spacing, Heading 1–3,
Title, Subtitle and Quote. Each entry shows its formatting. Choosing a paragraph style applies
it to the selected paragraphs. Choosing a character style applies it to the selected text. Ctrl+Alt+1, 2 and 3 make them Heading 1, 2 and 3, and
Ctrl+Shift+N Normal.

## Finding and replacing

### DOCS-FIND-001: The Editing group

Home's last group, Editing, is Find, as Word's: its main part does Find, and its menu has Find,
Replace and Select, whose "Select All" (Ctrl+A) selects the whole document. Ctrl+F does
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

Paragraph Options, Line Spacing Options and the text context menu open Paragraph.
Selected paragraphs accept alignment, left and right indents, first-line or hanging indents,
spacing before and after, single, multiple, exact or minimum line heights and contextual
spacing. Pagination honours widow/orphan control, keep with next, keep lines together and
page break before. Home can set paragraph direction, shading and borders. Border Options, as
Word's, draws the last border chosen; its menu has Outside, Bottom, Top, Left and Right Border,
No Border, All Borders, Inside Borders and Inside Horizontal Border (each framed while the
paragraphs have it, and taken off by choosing it again; Inside Vertical Border greyed), then
Weight, Style, Color and Padding, which set the line drawn and restyle the borders there.
Word interchange keeps these settings.

### DOCS-PARA-102: List libraries and values

The Bullet Library offers Word's 17 symbols and Define New Bullet. Numbering offers the
five decimal, letter and Roman formats with a period, closing parenthesis or enclosing
parentheses. Typed list markers include a), A., i., 1) and decimal starts above one.
The Multi-Level List section of both libraries offers nine-level decimal outlines, alternating
numbers and bullets. Numbering (in a numbered list) and the list context menu can restart,
continue or set a list's value.

### DOCS-PARA-103: Word list instances

Each numbering instance counts independently by level, including across intervening
prose. Level overrides, start values, heading style links and ancestor placeholders
determine the marker. Export preserves the numbering and its level definitions.

### DOCS-PARA-104: Tab stops and formatting marks

Tabs align following text to a left, centre, right or decimal stop, with optional dotted,
dashed or underlined leaders. Bar stops draw a rule. Tabs offers Set, Clear, Clear All and
the default interval. Ruler clicks add stops and dragging moves them. Word interchange
keeps stops and tab characters. Pasting text and replacing matches preserve literal tabs. Show/Hide ¶ toggles paragraph and whitespace marks in the
editor, including manual breaks. Ctrl+Shift+8 or Cmd+Shift+8 toggles the same setting.

## Continuing to type

### DOCS-EDIT-006: Formatting after Enter

A new paragraph keeps the prior paragraph's settings and uses its style's next style
when defined. Direct character formatting at the caret, including the font and size
of imported text, applies to typing in the new paragraph. Typing on the new line
begins outside the prior hyperlink or inline object.

### DOCS-EDIT-007: Typing in long documents

Typing updates the editable text and pagination. A 32-page browser fixture measures
time from input to the visible paragraph update, with a median below 10 ms per
character on the reference run.

### DOCS-AUTO-001: AutoCorrect and AutoFormat as you type

In Editing mode, typing straight quotes inserts contextual opening and closing quotation marks and
apostrophes. Two hyphens between words become an en dash with surrounding spaces
or an em dash without them. Common parenthesized symbols, fractions, ordinals and
misspellings are corrected as you type. The first word of a sentence or table cell
is capitalized on completion, and the pronoun i becomes I. Ordinal suffixes receive
superscript formatting.

Undo immediately after a correction restores the literal input, including its space
or paragraph break. Redo reapplies the correction. File > Options > AutoCorrect
configures these rules for the local browser.

## Document shell

### DOCS-TAB-008: Focus

The status bar's last button, "Focus", shows the document alone, as Word's Focus: the header,
ribbon, ruler, panes and status bar are hidden and the pages fill the window. Editing goes on as
the mode (Editing, Reviewing, Viewing) allows. An "Exit Focus" ✕ at the top right brings it all
back, the keyboard in the text; leaving the document leaves Focus too.

### DOCS-TAB-005: Rename, save status and comments

Clicking the file name selects the complete name. Cmd/Ctrl+A selects the name while the field has
focus. Enter or leaving the field saves a nonempty name. Escape restores the previous name.
The header shows “Saving…” during local writes and “Saved to this device” when they finish.
“Comments” opens the document’s comments pane.

### DOCS-TAB-006: Ellipsis in the interface

An ellipsis in a ribbon command, menu or status label is drawn with all three dots by a bundled
font.

### DOCS-FONT-009: Word font substitution

Use a locally installed Word font first, then its metric-compatible substitute when available.
The document keeps the requested name. Drawing and line measurement disable ligatures.

### DOCS-STYLE-002: Styles pane and gallery preview

Recommended includes the quick styles and styles already used in the document.
In use lists the paragraph and character styles applied in any story. All styles includes
the nine heading and contents levels, list styles, caption, reference and emphasis styles.
Ctrl+Shift+S opens Apply Styles. Ctrl+Alt+Shift+S opens the Styles pane. Their key bindings,
the Heading 1–3 shortcuts and the Normal shortcut appear in Keyboard shortcuts.
Hovering a gallery item previews its appearance on the selection until chosen or dismissed.
The Styles box shows the paragraphs' style; typing a style's name applies it. Its list, as
Word's, gives each style a › with "Apply to selection" and "Update to match selection", then See
More Styles (the Styles pane), Create New Style from Selection and Clear Formatting of
Selection.

### DOCS-STYLE-003: Define and update styles

Create a Style registers a named style and applies it to the selection. Modify Style edits
the definition for all its uses. Format › Font uses the document Font dialog to edit the style draft, including caps and underline effects. The definition carries its name, parent, following paragraph
style, font and paragraph settings including tabs, borders and numbering. Update to Match
Selection takes the selection’s formatting. Each command is one reversible document edit.

### DOCS-PAGE-003: Paragraph spacing and font metrics

Adjacent paragraph spacing uses the larger of space after and space before. Contextual
spacing suppresses the corresponding space between paragraphs of the same style.
Single and multiple spacing use the actual face’s line metrics. Exact and minimum
spacing are measured in points. A table row with an exact height clips overflowing text;
a minimum height can grow to fit the cell contents.

### DOCS-MENU-001: Context menus and the mini toolbar

Right-click opens the document menu beside the pointer. The Menu key or Shift+F10 opens it
at the caret. The menu stays inside the viewport and closes on Escape, an outside click, or
scrolling the document. Tables and pictures retain their own commands. The text menu offers
Cut, Copy, three paste formats, Search, link commands, New Comment and Paragraph Options.
Each paste icon names its format on hover. Paragraph Options opens the full Paragraph dialog.
Numbered paragraphs have commands for setting, restarting and continuing numbering when available.

A mini toolbar above the text menu offers font and size, grow/shrink, bold, italic,
underline, highlight and font color, format painter, bullets, numbering, styles and comments.
Finishing a mouse selection shows the same toolbar near the selection. It fades as the pointer
moves away. Keyboard selections leave the page clear.

### DOCS-MENU-002: Dialogs and dropdowns

Editor dialogs open centred with a dark, draggable title, Close and a blue primary action.
Tab stays within a modal dialog, Escape or a click outside it cancels, and Enter invokes its
default action. A press that starts inside the dialog and ends outside does not cancel.
Find and Replace remains modeless. Dropdown menus support arrow navigation, selection
by Enter, Escape and typing the beginning of an item. Page setup presets show wide rows with illustrated previews, bold titles and descriptions.
Margins aligns Top and Bottom above Left and Right.
The Styles gallery previews the styles, color swatches and table-picker cells are square,
and the ellipsis in command names is visibly three dots.

### DOCS-EDIT-008: Offline spelling

Editable text enables browser spelling. The editor also marks English words absent from
its bundled dictionary with red wavy underlines. A marked word's context menu offers
corrections, Ignore for the open document session, and Add to Dictionary for this browser.
F7 selects the next marked word and opens its suggestions. Choosing a correction replaces
the word as one undoable edit. Proofing annotations are outside the saved document.

### DOCS-AUTO-002: Border lines on Enter

With Border lines enabled in File › Options › AutoCorrect, Enter after a paragraph containing
only three hyphens, equals signs, underscores, asterisks, tildes or number signs replaces the
characters with a bottom border. The lines are respectively single, double, thick, dotted,
wavy and thin-thick-thin. The caret moves to the following paragraph. Undo restores the marker.

### DOCS-TAB-007: Home ribbon collapse order

Home keeps Format Painter in Clipboard, Change Case in Font, and Paragraph Shading and Border
Options in Paragraph. A narrower window moves commands into their group's own "…" (Line Spacing
and Paragraph Options first, then the indents, Text Alignment and Strikethrough) before More
options takes whole groups. All overflow commands remain available in group order.
