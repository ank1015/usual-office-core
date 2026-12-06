# Sheets workbook editor: Excel for the web

The workbook editor looks and works like Excel for the web with its default simplified
(single-line) ribbon. The reference is the source repository’s `spec/reference/excel/` (its README and screenshots):
same sizes, same look, same theme, same motion. Where this file and the reference differ, the
reference wins; this file says what is kept and what is left out.

### SHEETS-RIBBON-001: Ribbon and editor chrome

Top to bottom, at a 1512 × 806 window (positions in CSS pixels, within a few pixels):

- **Top bar** (0–48): the Usual Office logo, where Excel has its app launcher, going back to
  the workspace; the file name, editable; the saved status, to screen readers only until a save fails
  (SHEETS-CHROME-002); centred, the search box
  (531–981 × 8–40), "Search for tools, help, and more (Option + Q)" (Alt + Q elsewhere). Option+Q
  or Alt+Q puts the keyboard in it. It finds every tab's commands, and the items of their menus,
  by name, and runs the one chosen on its tab. The right side of Excel's top bar is left out.
- **Tab row** (48–80): File, then the tabs Home, Insert, Page Layout, Formulas, Data, Review, in order;
  the chosen one semibold, with Excel's green underline the width of its text, which slides to
  a newly chosen tab. Home opens first. Arrow keys move among the tabs. File opens a menu, not a
  tab. Share, View, Help and Draw are left out.
- **Ribbon** (a white rounded card, 8–1504 × 84–124): the tab's controls, 32px tall, in one row,
  in groups split by thin dividers. As the window narrows, whole groups move from the right into
  the ⋯ overflow menu, under their group's name; some controls are always there (Home's Delete
  and Clear). The ⌄ at the card's right end has Always Show and Collapse; collapsed, the tabs
  stay, and choosing one shows the ribbon again. Classic ribbon is left out.
- **Formula bar** (128–152): the Name box (8–131) with a ⌄ listing the named ranges, then ✕ ✓
  (enabled while editing) and fx (Insert Function), then the formula input to 1504 with a ⌄ that
  makes the bar taller. The Name box goes to any address up to XFD1048576, without rendering the
  cells between.
- **Grid** (from 166): column headers 20px tall, row headers 42px wide, columns 64px, rows 20px;
  cells in Calibri 11 (its open lookalike Carlito where Calibri is not installed). Excel's
  colours: grey headers, light gridlines; the selection a 2px green border with a square handle;
  selected headers light green with green text and a green line on their inner edge; the corner
  triangle selects all. Scrolling, frozen panes, zoom, resizing, menus and keys work as before.
- **Shared status bar** (last 32px): workbook tabs at the left (DOCS-BOOK-004), without
  arrow buttons to scroll them. On the right, Workbook Statistics (a dialog: for the sheet,
  its end and how many cells with data, tables, PivotTables, formulas, charts, images, comments
  and notes; for the workbook, those and its sheets); then zoom − 100% ⌄ + and Full Screen
  (SHEETS-CHROME-010). The user decided against Excel here: no tab-scroll arrows, no cell mode
  ("Ready"), no "Circular References" warning, no Average, Count or Sum for the selection, and no Customize Status Bar (neither the
  right-click menu nor its ⌄ button), and Workbook Statistics sits beside the zoom.

The page itself does not scroll. Fonts: the chrome in Segoe UI (Selawik where it is not
installed), 14px; cells in Calibri 11, shown as "Calibri (Body)" in the Font box. Number format
Automatic is called General.

Menus and dropdowns are Excel's: a bold heading naming the menu where Excel has one; 32px items
with a 20px colour icon, the shortcut right-aligned in grey (⌘ on a Mac, Ctrl elsewhere), `›`
for a submenu (opened after a 250ms hover, by → or a click); disabled items grey; separators; a
white surface with a soft shadow. Tooltips show a control's name and shortcut after half a
second. Dialogs are centred cards over a dimmed page, the title green and semibold, ✕ and
Escape cancel, the primary button green. Task panes open on the right, 320px wide, between the
formula bar and the sheet bar, the grid narrowing beside them.

Motion is Fluent's: menus fade in over 167ms and slide 10px over 367ms; dialogs fade and scale
from 0.96 over 267ms with the overlay fading; panes slide 40px from the right over 367ms;
tooltips fade in; the tab underline slides over 200ms; hover backgrounds change at once; focus
shows only for the keyboard. With reduced motion, only fades.

### SHEETS-RIBBON-002: Home

Home's controls, left to right, are Excel's, with Excel's menus and items
(the source repository’s `spec/reference/excel/README.md`, screenshots 01–03, 20, 21, 30–44, 50):

Undo ⌄ (Undo, Redo) · Paste ⌄ (Paste; Paste Special: Values only, Formulas only, Formatting
only, Paste Link, Keep Source Column Widths, Transpose Rows and Columns) · Cut · Copy ·
Format Painter | Font box · Font Size box · Bold · Borders ⌄ (the 16 border presets; Border Color ›,
Border Style ›, More Border Styles) · Fill Color ⌄ · Font Color ⌄ (Theme Colors, Standard
Colors, No Fill or Automatic, More Colors…) · More Font Options (Grow Font, Shrink Font, Italic,
Underline, Strikethrough, Double Underline, Superscript, Subscript, More Font Styles) |
Alignment ⌄ (left, centre, right, top, middle, bottom; Increase and Decrease Indent; Diagonal
Up, Diagonal Down, Vertical by Letter, Rotate Up, Rotate Down; More Alignment Styles) · Wrap
Text · Merge & Center ⌄ (Merge & Center, Merge Across, Merge Cells, Unmerge Cells) | Number
Format box (General, Number, Currency, Accounting, Short Date, Long Date, Time, Comma,
Percentage, Fraction, Scientific, Text; More Number Formats…) · Accounting Number Format ⌄
(dollar, pound, euro, yuan, franc) · Decrease Decimal · Increase Decimal | Conditional
Formatting ⌄ (Highlight Cell Rules ›, Top/Bottom Rules ›, Data Bars ›, Color Scales ›, Icon
Sets ›, New Rule, Clear Rules ›, Manage Rules in a pane) · Format As Table (a gallery of Light,
Medium and Dark styles) · Cell Styles (a gallery, each style drawn in itself) | Insert ⌄
(Insert Copied Cells…, rows, columns, table rows and columns, cells shifting right or down,
Insert Sheet) · Format ⌄ (Row Height…, Auto Fit Row Height, Column Width…, Auto Fit Column
Width; Hide & Unhide ›; Rename Sheet…, Reorder Sheet…, Copy Sheet, Paste Sheet, Tab Color ›;
Format Cells) | AutoSum ⌄ (Sum, Average, Count Numbers, Max, Min, Add, Minus, Multiply, Divide;
More Functions…) · Sort & Filter ⌄ (Sort Ascending, Sort Descending, Custom Sort; Filter, Clear,
Reapply) · Find & Select ⌄ (Find, Replace, Go to) | ⋯ (Cells: Delete ›; Editing: Clear › — Clear
All, Formats, Contents, Comments and Notes, Hyperlinks).

Format Cells is a task pane of cards (Number, Alignment, Font, Border), each opening a page whose
changes apply at once to the selection. Every change goes through the editor's undo and save
path. Every shortcut kept from before still works; Excel's AutoSum (Alt+=, Option+=) and Go To
(Ctrl+G, ⌘G) are added. Add-ins is left out.

### SHEETS-RIBBON-003: Insert

Insert exposes tables, pivot tables, pictures from the device, shapes, text boxes, cell
checkboxes, charts, slicers, links, and comments. Default objects use the current selection
and sheet. Dialogs let the person choose a chart or shape preset, a picture's placement,
and basic pivot and slicer settings. The grid renders placed objects and calculated reports.
Remote image providers and Microsoft Forms need external services.

### SHEETS-RIBBON-004: Page Layout

Page Layout exposes the saved Page Setup, Print Area, Breaks, and Sheet Right-to-Left actions.
Print area can set, add, or clear areas. Breaks can add, remove, or reset user-set page breaks.
Page Setup lets the person edit the current sheet's persisted paper, orientation, margins,
scaling, output marks, and centering. The print preview uses the saved areas, breaks, and
settings when printing the current sheet, workbook, or selection. Changing sheet direction
reverses the visual column order while cell addresses stay the same.

### SHEETS-RIBBON-005: Formulas

Formulas exposes a searchable Insert Function dialog, AutoSum, the engine's function
categories, Name Manager, Show Formulas, the three calculation modes, Calculate Workbook,
and Calculate Sheet. Choosing a function starts editing it in the active cell. Name Manager
lists, creates, edits, and removes workbook names. The calculation mode persists.

### SHEETS-RIBBON-006: Data

Data exposes ascending and descending sort, Custom Sort, Filter/Clear/Reapply, validation,
Split Text to Columns, Flash Fill, Remove Duplicates, and row and column outlines. Custom Sort
takes multiple keys, direction, case, and appearance ordering. Validation shows the entry
prompt and warning when applicable. Split and duplicate cleanup show a preview before applying
the changes. The group and ungroup menus operate on the selected rows or columns, and groups
can be opened and closed. External queries, linked workbooks and live data types need
connection services.

### SHEETS-RIBBON-007: Number formats

Home's Number Format menu lists the format names in ribbon order. More Number Formats and
Ctrl+1 open the Number page of Format Cells. Its category and controls track the selected cell. General, Number, Currency, Accounting, Date, Time, Percentage, Fraction, Scientific, Text,
Special, and Custom are available.

Number, Currency, Accounting, Percentage, and Scientific let the user set decimal places.
Number offers grouping. Number and Currency show a list of negative styles. Currency and
Accounting offer a symbol. Date, Time, and Special offer a type list and a locale. Fraction lists
variable and fixed denominator types. Custom shows a sample of the entered code and a list of
built-in and saved codes. A user can apply a code, cancel a draft, or delete a saved code from
the list. Increase and Decrease Decimal on a General value do not add a thousands separator.

### SHEETS-RIBBON-008: Contextual tabs and Table Design

The selected object determines which contextual tabs follow the standard ribbon tabs. Selecting a table cell
makes Table Design available. Leaving the table while that tab is active returns to Home.
Table Design edits the selected table's name, range and alt text, opens Remove Duplicates
for its data, and converts it to a range. Its options control Header Row, Total Row, Banded
Rows, Banded Columns, First Column, Last Column and Filter Button. Row stripes alternate across the visible rows after filtering or manually hiding rows. The gallery offers the
built-in Light, Medium and Dark table styles and Clear without altering cell formats.

Total Row adds a final row with Total at the left and a sum in the last column. Each total
cell offers None, Average, Count, Count Numbers, Max, Min, StdDev, Sum, Var and More Functions.
The selected aggregate is an editable SUBTOTAL formula over that column's data. Table design
changes are undoable and persist in version 1 workbooks.

### SHEETS-DATA-UI-001: Data controls

Create Filter and Remove Filter share a toggle. Clear and Reapply are direct commands.
Filtered header text stops before the dropdown button. Group and Ungroup offer explicit
row and column commands. Queries & Connections shows the workbook's connection status. The
more-options menu has Edit Links, for the workbook's links to documents (LINK-SHEET-003), where
Excel has Workbook Links.

### SHEETS-DATA-UI-002: Sort and validation inputs

Custom Sort selects its source range while configuring the sort. Added levels start without a
column or row. Validation provides reference pickers for list sources and comparison bounds.
Blocking and Warning are radio choices. An invalid input displays the custom alert or explains the rule and its bounds. Adding a level keeps Custom Sort in place.

### SHEETS-DATA-UI-003: Data cleanup

Split Text to Columns opens beside the grid with a detected delimiter, toggle buttons, custom delimiter and numbered preview. Applying selects the resulting cells.
Remove Duplicates shows a Select all columns checkbox and reports the duplicate and unique values.

### SHEETS-HOME-UI-001: Fill

Home › Fill copies formulas, values, and formatting from the edge of the selection, translating
relative references. Down, Right, Up, and Left fill from the top, left, bottom, and right,
respectively. Ctrl+D and Ctrl+R invoke downward and rightward copies from the grid.
Series fills across rows or down columns and accepts a linear, growth, or date rule, a step,
and an optional stop value. Date steps can use days, weekdays, months, or years. After an
outward fill-handle drag, Auto Fill Options can copy cells, continue a series, copy formatting
alone, or fill values and formulas while retaining the destination formatting, and also offers Flash Fill. Undo reverses
the drag and its selected options in a single step.

### SHEETS-HOME-UI-002: Clear

Home › Clear offers Clear All, Clear Formats, Clear Contents, Clear Comments, Clear Notes,
and Remove Hyperlinks. The last three are disabled when the selection contains none of the
corresponding objects. Removing stored hyperlinks preserves the cell input and formatting,
including when the URL itself is the cell text.

### SHEETS-HOME-UI-003: Home formatting and layout controls

The Cells group places Insert, Delete, and Format on the ribbon when there is space. Row Height
and Column Width initially use points and characters, with a Pixels option. Changing the unit
converts the current value. Sort & Filter and Find & Select show their menu headings.

Font and Border Color put Automatic first. More Colors shows a hue slider, a gradient,
a preview, and synchronized Hex and RGB values. Border styles show their line samples next to
their labels. The Font Size list highlights the current size. Cell Styles includes Hyperlink and
Followed Hyperlink and displays their full names.

Format Cells provides direct font effect and size controls, wrap and shrink-to-fit buttons,
merge choices, numeric indent and orientation controls, and a border palette with both diagonals.
The formatting sections share a tab strip. Draw Border applies an edge or outlines a dragged area.
Draw Border Grid draws all edges of the dragged area, and Erase Border clears the edges under
the pointer or in the dragged area. Each stroke is one undoable edit.
Selecting a style in Format As Table opens a confirmation with the proposed range and headers
option when creating a table. Inside an existing table, it changes the style directly. The merge warning
asks before discarding other values.

### SHEETS-RIBBON-009: Conditional Formatting

The Styles group opens rules for comparisons, text, dates (including Next month), duplicates,
unique values, blanks, nonblanks, errors and nonerrors. Top/Bottom includes the average with or
without equality and takes a spin box and a choice of Items or Percent for ranked rules.
Data Bars offers gradient and solid fills. Color Scale previews list the high color first and
apply it to the highest value. Icon Sets shows filled icons in Directional, Shapes, Indicators
and Ratings, using the same icons as the grid.

The Conditional Formatting pane has a rule editor and a rules list. Edit the Applies to ranges
directly or pick them on the sheet. Comparison operands and formula inputs can pick absolute
references from the grid. Highlight presets show a live swatch and include Red Border. Custom
format supports font style, font and fill colors, underline, strikethrough, border and number format.
Done applies one undoable edit. Cancel discards the draft.

Manage Rules can show rules that intersect the selection or all rules on this sheet. Each card
shows the description, preview and Applies to ranges. Open a card to edit the same rule in place.
Rules can be reordered and deleted from the list.

### SHEETS-RIBBON-010: Table style gallery keyboard

In Format As Table, Left and Right move one tile and Up and Down move one row. Enter applies the
focused style in a table, or opens the table confirmation with that style for ordinary cells.

### SHEETS-RIBBON-011: Key Tips

Tapping Alt or Option opens the Key Tips on the available ribbon tabs and editor controls.
Alt+Windows and Control+Option also start the sequence. Choosing a tab shows the tips for its
commands, including the single-line ribbon's More options menu. Choosing a dropdown, submenu,
or gallery shows the next set of tips. Choosing a command runs the same action as clicking it.
Escape goes back one level. A pointer press or moving focus away dismisses the tips. Existing
shortcuts that use Alt continue to work. Contextual tabs participate while their selection
makes them available.
