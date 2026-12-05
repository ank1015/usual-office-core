# Documents: the caret and keyboard

### DOCS-KEY-001: Clicking in a page margin

A single click in the top or bottom margin puts the caret in the body text on that page.
Above the first line and below the last line, it goes to the nearest end of the text.
Clicking in the left margin alongside a line selects that visual line, including when
a paragraph wraps. Clicking in the right margin goes to that line's end. Shift+click
extends to the clicked line edge. Double-clicking a header or footer still opens it
and Escape returns to the body selection from before the double-click.

### DOCS-KEY-002: Clicking the grey canvas

Clicking in the grey area around a page or between two pages preserves the current
selection and gives the document the keyboard. The next key edits at the preserved
position, including when the click is between two fragments of a paragraph. Page and
canvas clicks work at every zoom.

### DOCS-KEY-003: A line break within a paragraph

Shift+Enter replaces the selection with a manual line break. The caret moves to the
start of the next line within the same paragraph, keeping its style and list marker.
Backspace just after the break or Delete just before it removes the break and rejoins
the lines. Undo reverses the insertion as one step.

### DOCS-KEY-004: Tab while writing

In ordinary text, Tab inserts one tab character, replacing any selected text. It has no
effect on the indentation of the next paragraph. Shift+Tab keeps the caret there.
The list-level shortcuts at the start of a list item and Tab navigation in tables
continue to work.

### DOCS-KEY-005: Moving by paragraph and line

Cmd+Up and Cmd+Down go to the start of the preceding or following paragraph on Mac.
At the start of the document Cmd+Up stops there, and in the last paragraph Cmd+Down
goes to the end. Option+Up goes to the start of the current paragraph or, from its
start, to the start of the preceding paragraph. Option+Down goes to the end of the
current paragraph or, from its end, to the end of the following paragraph.
Ctrl+Up goes to the current or preceding paragraph's start and Ctrl+Down goes to the
next paragraph's start, or the document's end in the last paragraph.
Cmd+Left and Cmd+Right go to the start and end of the visual line. Adding Shift
to the Cmd and Ctrl chords extends from the original anchor. At the document limits,
repeating the move keeps the caret at the limit.

### DOCS-KEY-006: Moving and deleting by word

Option+Left and Ctrl+Left go to the start of the preceding word or punctuation,
skipping any spaces before the caret. Option+Right goes to the end of the next word
or punctuation. Ctrl+Right also passes any immediately following spaces. A comma
between words is its own stop, even when there is no space. With Ctrl+Shift, the movement
extends from the original anchor. Option and Ctrl with Backspace or Delete remove
the text from the caret to the corresponding word stop within the paragraph.

### DOCS-KEY-007: Moving between columns

Down from the last line of a text column moves to the first line of the next
column in reading order. Up from the first line of a column moves to the last
line of the previous column. The caret keeps its preferred horizontal distance
from the column's left edge, clamped to the destination line. With Shift, the
original selection anchor stays fixed.

### DOCS-KEY-008: Returning to the writing position

After applying a ribbon command, or dismissing its menu or dialog, typing resumes at the saved document selection. Inserting a page
break resumes on the following page. Inserting a symbol resumes after the symbol.

### DOCS-KEY-009: Inserting contents at the writing position

Inserting a table of contents in body text places it at the caret, splitting a paragraph
when text lies on both sides. The next keystroke goes into body text immediately after
the contents. Undo restores the original paragraph.

### DOCS-KEY-010: Ending a line with a note reference

End and Cmd+Right reach the end of their visual line, including after a terminal
footnote or endnote reference. Backspace there removes that reference and its
note, leaving the following paragraph and its style intact. Undo restores the note.

### DOCS-KEY-011: Discovering shortcuts

One platform-specific command table drives dispatch, ribbon tooltips and the searchable Keyboard shortcuts dialog. Match physical codes for punctuation and Option combinations. The document, table and picture scopes use the writing selection. Global shortcuts work throughout the editor. Dialog fields keep their own keyboard input.

### DOCS-KEY-012: Document zoom

Zoom In and Zoom Out use the status bar's 10% steps from 10% through 500%. Reset restores 100%, and Page Width uses the viewport fit. Both Equal and Shift+Equal zoom in. Zoom takes precedence over script formatting and the optional hyphen. Subscript uses Control+Comma on all three platforms. Superscript uses Control+Shift+Equal on Mac and Ctrl+Shift+Comma on Windows/Linux.

### DOCS-KEY-013: Character formatting

Caps and small caps preserve the typed characters. Double and words-only underline, underline colour and both caps effects survive native and Word saves, undo and redo. The Font dialog applies family, style, size, colour, underline and effects as a single edit.

### DOCS-KEY-014: Structural editing and navigation

Paragraph moves keep the selected paragraphs together. Inside a table the same keys move rows, and the column break shortcut splits the table before the current row. Table navigation follows the visual grid. Go To lists pages, headings, registered bookmarks, comments, footnotes, endnotes, tables and pictures. Repeat resolves the last edit at the current selection. Redo takes priority when available.

### DOCS-KEY-015: Focus and browser reservations

F6 cycles through the title bar, ribbon, text, open panes and status bar. Shift reverses the cycle. Key tips start on tabs, then identify commands. Escape backs up one level. Leave the browser's new, tab, close, quit and tab-number chords alone. Line spacing remains in its menu.

### DOCS-KEY-016: Shortcut table

| Group      | Command                                                  | Mac                                                                 | Windows/Linux                                                                 |
| ---------- | -------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| File       | Save                                                     | ⌘S                                                                  | Ctrl+S                                                                        |
| File       | Print                                                    | ⌘P                                                                  | Ctrl+P                                                                        |
| File       | Search for tools, help, and more                         | ⌥Q                                                                  | Alt+Q                                                                         |
| File       | Go To                                                    | ⌘G / F5                                                             | Ctrl+G / F5                                                                   |
| File       | Find                                                     | ⌘F                                                                  | Ctrl+F                                                                        |
| File       | Replace                                                  | ⌘⇧H / ⌘H / ⌃H                                                       | Ctrl+H / Ctrl+Shift+H                                                         |
| View       | Zoom In                                                  | ⌘= / ⌘⇧=                                                            | Ctrl+= / Ctrl+Shift+=                                                         |
| View       | Zoom Out                                                 | ⌘−                                                                  | Ctrl+−                                                                        |
| View       | 100%                                                     | ⌘0                                                                  | Ctrl+0                                                                        |
| View       | Page Width                                               | ⌘⌥0                                                                 | Ctrl+Alt+0                                                                    |
| View       | Show/Hide                                                | ⌘⇧8 / ⌃⇧8                                                           | Ctrl+Shift+8                                                                  |
| View       | Word Count                                               | ⌘⇧G                                                                 | Ctrl+Shift+G                                                                  |
| View       | Keyboard shortcuts                                       | ⌘/                                                                  | Ctrl+/                                                                        |
| View       | Next focus area                                          | F6                                                                  | F6                                                                            |
| View       | Previous focus area                                      | ⇧F6                                                                 | Shift+F6                                                                      |
| View       | Key tips                                                 | ⌃⌥                                                                  | Win+Alt                                                                       |
| Characters | Bold                                                     | ⌘B                                                                  | Ctrl+B                                                                        |
| Characters | Italic                                                   | ⌘I                                                                  | Ctrl+I                                                                        |
| Characters | Underline                                                | ⌘U                                                                  | Ctrl+U                                                                        |
| Characters | Font dialog                                              | ⌘D                                                                  | Ctrl+D                                                                        |
| Characters | Font                                                     | ⌘⇧F                                                                 | Ctrl+Shift+F                                                                  |
| Characters | Font Size                                                | ⌘⇧P                                                                 | Ctrl+Shift+P                                                                  |
| Characters | All caps                                                 | ⌘⇧A                                                                 | Ctrl+Shift+A                                                                  |
| Characters | Small caps                                               | ⌘⇧K                                                                 | Ctrl+Shift+K                                                                  |
| Characters | Double underline                                         | ⌘⇧D                                                                 | Ctrl+Shift+D                                                                  |
| Characters | Words-only underline                                     | ⌘⇧W                                                                 | Ctrl+Shift+W                                                                  |
| Characters | Subscript                                                | ⌃,                                                                  | Ctrl+,                                                                        |
| Characters | Superscript                                              | ⌃⇧=                                                                 | Ctrl+Shift+,                                                                  |
| Characters | Change Case                                              | ⇧F3                                                                 | Shift+F3                                                                      |
| Characters | Clear character formatting                               | ⌘Space / ⌃Space                                                     | Ctrl+Space                                                                    |
| Characters | Increase Font Size                                       | ⌘⇧. / ⌃⇧.                                                           | Ctrl+Shift+.                                                                  |
| Characters | Decrease Font Size                                       | ⌘⇧, / ⌃⇧,                                                           | Ctrl+Shift+[                                                                  |
| Characters | Increase size by one point                               | ⌘] / ⌃]                                                             | Ctrl+]                                                                        |
| Characters | Decrease size by one point                               | ⌘[ / ⌃[                                                             | Ctrl+[                                                                        |
| Characters | Copy formatting                                          | ⌘⇧C / ⌃⇧C                                                           | Ctrl+Shift+C                                                                  |
| Paragraphs | Align Left                                               | ⌘L                                                                  | Ctrl+L                                                                        |
| Paragraphs | Center                                                   | ⌘E                                                                  | Ctrl+E                                                                        |
| Paragraphs | Align Right                                              | ⌘R                                                                  | Ctrl+R                                                                        |
| Paragraphs | Justify                                                  | ⌘J                                                                  | Ctrl+J                                                                        |
| Paragraphs | Increase Indent                                          | ⌘M                                                                  | Ctrl+M                                                                        |
| Paragraphs | Decrease Indent                                          | ⌘⇧M                                                                 | Ctrl+Shift+M                                                                  |
| Paragraphs | Increase hanging indent                                  | ⌘⌥⇧H                                                                | Ctrl+Alt+H                                                                    |
| Paragraphs | Decrease hanging indent                                  | ⌘⇧T                                                                 | Ctrl+Shift+T                                                                  |
| Paragraphs | Clear paragraph formatting                               | Menu                                                                | Ctrl+Q (Windows only)                                                         |
| Paragraphs | Bullets                                                  | ⌘⇧L                                                                 | Ctrl+Shift+L                                                                  |
| Paragraphs | Move paragraph up                                        | ⌥⇧↑                                                                 | Alt+Shift+↑                                                                   |
| Paragraphs | Move paragraph down                                      | ⌥⇧↓                                                                 | Alt+Shift+↓                                                                   |
| Paragraphs | Promote level                                            | ⌥⇧←                                                                 | Alt+Shift+←                                                                   |
| Paragraphs | Demote level                                             | ⌥⇧→                                                                 | Alt+Shift+→                                                                   |
| Paragraphs | Normal                                                   | ⌘⇧N                                                                 | Ctrl+Shift+N                                                                  |
| Paragraphs | Heading 1                                                | ⌘⌥1                                                                 | Ctrl+Alt+1                                                                    |
| Paragraphs | Heading 2                                                | ⌘⌥2                                                                 | Ctrl+Alt+2                                                                    |
| Paragraphs | Heading 3                                                | ⌘⌥3                                                                 | Ctrl+Alt+3                                                                    |
| Insert     | Page Break                                               | ⌘Enter / ⌃Enter                                                     | Ctrl+Enter                                                                    |
| Insert     | Column Break                                             | ⌘⇧Enter                                                             | Ctrl+Shift+Enter                                                              |
| Insert     | Link                                                     | ⌘K / ⌃K                                                             | Ctrl+K                                                                        |
| Insert     | Bookmark                                                 | ⌘⇧F5                                                                | Ctrl+Shift+F5                                                                 |
| Insert     | Equation                                                 | ⌃=                                                                  | Alt+=                                                                         |
| References | Update Field                                             | F9                                                                  | F9                                                                            |
| Insert     | Insert Footnote                                          | ⌘⌥F / ⌃⌥F                                                           | Ctrl+Alt+F                                                                    |
| Insert     | Insert Endnote                                           | ⌘⌥D / ⌃⌥D                                                           | Ctrl+Alt+D                                                                    |
| Insert     | Copyright symbol                                         | ⌘⌥C                                                                 | Ctrl+Alt+C                                                                    |
| Insert     | Registered trademark                                     | ⌘⌥R                                                                 | Ctrl+Alt+R                                                                    |
| Insert     | Trademark                                                | ⌘⌥T                                                                 | Ctrl+Alt+T                                                                    |
| Insert     | Ellipsis                                                 | ⌘⌥.                                                                 | Ctrl+Alt+.                                                                    |
| Insert     | Non-breaking space                                       | ⌘⇧Space                                                             | Ctrl+Shift+Space                                                              |
| Insert     | Non-breaking hyphen                                      | ⌘⇧−                                                                 | Ctrl+Shift+−                                                                  |
| Insert     | Optional hyphen                                          | ⌃−                                                                  | Ctrl+Alt+Shift+H                                                              |
| Insert     | Em dash                                                  | ⌘⌥−                                                                 | Ctrl+Alt+−                                                                    |
| Insert     | En dash                                                  | ⌘⌥⇧−                                                                | Ctrl+Alt+Shift+−                                                              |
| Editing    | Undo                                                     | ⌘Z                                                                  | Ctrl+Z                                                                        |
| Editing    | Redo                                                     | ⌘⇧Z                                                                 | Ctrl+Shift+Z                                                                  |
| Editing    | Redo or repeat                                           | ⌘Y                                                                  | Ctrl+Y                                                                        |
| Editing    | Repeat                                                   | F4                                                                  | F4                                                                            |
| Editing    | Select All                                               | ⌘A                                                                  | Ctrl+A                                                                        |
| Editing    | Cut                                                      | ⌘X                                                                  | Ctrl+X                                                                        |
| Editing    | Copy                                                     | ⌘C                                                                  | Ctrl+C                                                                        |
| Editing    | Paste                                                    | ⌘V                                                                  | Ctrl+V                                                                        |
| Editing    | Paste Special                                            | ⌘⌥V                                                                 | Ctrl+Alt+V                                                                    |
| Editing    | Paste formatting or plain text                           | ⌘⇧V / ⌃⇧V                                                           | Ctrl+Shift+V                                                                  |
| Editing    | Track Changes                                            | ⌘⇧E / ⌃⇧E                                                           | Ctrl+Shift+E                                                                  |
| Editing    | New Comment                                              | ⌘⌥M / ⌃⌥M                                                           | Ctrl+Alt+M                                                                    |
| Tables     | First cell in row                                        | ⌥Home                                                               | Alt+Home                                                                      |
| Tables     | Last cell in row                                         | ⌥End                                                                | Alt+End                                                                       |
| Tables     | First cell in column                                     | ⌥PageUp                                                             | Alt+PageUp                                                                    |
| Tables     | Last cell in column                                      | ⌥PageDown                                                           | Alt+PageDown                                                                  |
| Tables     | Move rows up                                             | ⌥⇧↑                                                                 | Alt+Shift+↑                                                                   |
| Tables     | Move rows down                                           | ⌥⇧↓                                                                 | Alt+Shift+↓                                                                   |
| Tables     | Split Table                                              | ⌘⇧Enter                                                             | Ctrl+Shift+Enter                                                              |
| Tables     | Cell context menu                                        | ⇧F10                                                                | Shift+F10                                                                     |
| Pictures   | Leave picture                                            | Escape                                                              | Escape                                                                        |
| Navigation | Document start or end                                    | ⌃+Home / ⌃+End / ⌘+Home / ⌘+End (also with Shift)                   | Ctrl+Home / Ctrl+End / Win+Home / Win+End (also with Shift)                   |
| Navigation | Move by paragraph                                        | ⌘+ArrowUp / ⌘+ArrowDown / ⌃+ArrowUp / ⌃+ArrowDown (also with Shift) | Win+ArrowUp / Win+ArrowDown / Ctrl+ArrowUp / Ctrl+ArrowDown (also with Shift) |
| Navigation | Current paragraph boundary                               | ⌥+ArrowUp / ⌥+ArrowDown                                             | Alt+ArrowUp / Alt+ArrowDown                                                   |
| Navigation | Start or end of line                                     | Home / End / ⌘+ArrowLeft / ⌘+ArrowRight (also with Shift)           | Home / End / Win+ArrowLeft / Win+ArrowRight (also with Shift)                 |
| Navigation | Previous or next screen                                  | PageUp / PageDown (also with Shift)                                 | PageUp / PageDown (also with Shift)                                           |
| Navigation | Move by word                                             | ⌃+ArrowLeft / ⌃+ArrowRight (also with Shift)                        | Ctrl+ArrowLeft / Ctrl+ArrowRight (also with Shift)                            |
| Navigation | Move by word (Option/Alt)                                | ⌥+ArrowLeft / ⌥+ArrowRight                                          | Alt+ArrowLeft / Alt+ArrowRight                                                |
| Navigation | Delete by word                                           | ⌥+Backspace / ⌥+Delete / ⌃+Backspace / ⌃+Delete                     | Alt+Backspace / Alt+Delete / Ctrl+Backspace / Ctrl+Delete                     |
| Navigation | Tab or list level                                        | Tab (also with Shift)                                               | Tab (also with Shift)                                                         |
| Navigation | New paragraph                                            | Enter                                                               | Enter                                                                         |
| Navigation | Line Break                                               | Shift+Enter                                                         | Shift+Enter                                                                   |
| Navigation | Context menu                                             | Shift+F10 / ContextMenu                                             | Shift+F10 / ContextMenu                                                       |
| Navigation | Spelling                                                 | F7                                                                  | F7                                                                            |
| Navigation | Move or extend the caret                                 | Arrows, Shift+Arrows                                                | Arrows, Shift+Arrows                                                          |
| Tables     | Next or previous cell                                    | Tab, Shift+Tab                                                      | Tab, Shift+Tab                                                                |
| Navigation | Cancel the current editing tool or leave a document part | Escape                                                              | Escape                                                                        |

The unmodified primary-modifier T chord opens a browser tab. Increase hanging indent uses the alternate shown above. On Windows/Linux, Ctrl+Shift+[ decreases font size by one preset because Ctrl+Shift+, applies superscript. Where vertical merges join rows, moving a row moves the joined rows together. Splitting across a merge leaves its text in the upper table.

### DOCS-KEY-017: Bookmarks, equations and fields

The Bookmark shortcut opens the same dialog as Insert › Bookmark. Go To lists the document's named bookmarks and jumps to the start of the chosen range. Hidden cross-reference anchors stay in the Bookmark dialog's hidden-bookmark list. F9 updates the cross-reference at the caret or the fields in the selection, including a whole-document selection. References › Update Field updates all cross-references.

Microsoft documents Insert › Equation for Word for the web. This editor also uses Word's desktop equation chords, Control+= on Mac and Alt+= on Windows/Linux. Mac subscript therefore uses Control+Comma, leaving ⌘= and ⌘+ for document zoom. The ribbon, dialog titles and symbol pickers show the available chords. Check Accessibility is available on the Review ribbon and through key tips. [Word for the web equations](https://support.microsoft.com/en-us/education/onenote/create-equations-in-word-for-the-web) · [Microsoft's equation shortcut reference](https://support.microsoft.com/en-us/accessibility/office-accessibility/use-keyboard-to-work-with-equations)
