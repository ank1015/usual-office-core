# Sheets: Find, Replace and Go To

### SHEETS-FIND-001: Find and Replace

Find and Replace open their respective tabs in the same floating dialog. The sheet stays
undimmed and editable while the dialog is open. Enter in the Find field runs Find next.

Find all lists each matching cell once and shows the number found. All scopes show Book, Sheet, Name (a defined name for the cell or its range, when present), Cell, Value and Formula. Expanding options or results keeps the dialog in place. Select a result to open its sheet and select its cell. Search highlights matching
cells on the open sheet.

### SHEETS-FIND-002: Search options

Search starts within the open sheet. Workbook searches the visible sheets in tab order.
Specific range searches the entered range. Searching by rows visits a row before moving to
the next one. Searching by columns visits a column before moving to the next one. Find next
moves down or up in that order and wraps.

A question mark matches one character and an asterisk matches any number of characters,
including zero. A tilde escapes a following question mark, asterisk or tilde. Match case and
Match entire cell contents also apply to wildcards. Regular expression mode uses regular
expression syntax instead.

Find starts with Values, which searches what cells display. Replace starts with Formulas,
which searches formula text and the contents of cells without formulas. Look in can also
search Notes or Comments, including comment replies. Only cell contents can be replaced.
Replace all applies one undoable change and reports “Matches replaced (N)”. An unsuccessful
search shows its message inside the dialog.

### SHEETS-FIND-003: Go To

Go To accepts a cell or range, including absolute references, with an optional sheet
qualifier. A qualifier overrides the Sheet selection. Quoted sheet names support doubled
apostrophes. Go To accepts defined names that refer to a range, including names scoped to a
sheet. It opens the destination sheet, scrolls to the range and selects it. The dialog lists
reachable names and recent successful references from the current workbook. Its field is
labelled “Range:”. A failed submission marks the reference invalid and shows examples of accepted formats.
