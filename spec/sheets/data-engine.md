# Sheets Data tab in the engine

Stored data: file format

The supplied Excel for the web workbook exposes Refresh All and Refresh, Queries &
Connections, Workbook Links, Sort Ascending and Descending, Custom Sort, Filter, Clear,
Reapply, Data Validation, Split Text to Columns, Flash Fill, Remove Duplicates, linked
Stocks, Currencies and Geography data types, and Group or Ungroup Rows and Columns.
Usual Office already sorts values by one or several columns, handles a header row, and
supports Filter, Clear, and Reapply. Tables have column types and dropdowns. Fill handles
extend values and numeric series. Worksheet lines can be manually hidden. The engine pass
adds the local commands. Power Query, linked workbooks, live data providers, and UI controls
are outside this pass.

### SHEETS-DATA-001: Custom Sort

The `sortData` operation sorts a rectangle top-to-bottom by columns or left-to-right by
rows. It accepts up to 64 ordered levels. Value levels can be ascending or descending, with
an optional case-sensitive comparison that breaks alphabetic ties with lowercase first.
An operation can read up to two million key cells. Appearance levels move a selected fill color, font
color, or conditional formatting icon to the start or end, and consider current conditional
formatting. Equal levels preserve original order. A header row can be kept for a vertical
sort. An Excel table cannot be sorted horizontally. Inputs, links, notes, comments, applicable
formats and one-line merges move as they do in the current value sort.

During a sort, local relative references in moved formulas shift along the sorted axis. Absolute
coordinates and references to other sheets keep their addresses. Range endpoints that would move
outside the grid stop at its edge. A moved formula keeps its displayed number format when
rewriting its references would change the format it inherits.

### SHEETS-DATA-002: Data Validation

The `setDataValidation` operation sets a rule for a rectangle, or clears rules there. Later
rules replace the portions they cover. Rules can require whole numbers, decimals, dates,
times, text length, a list from literal options or a range, or a custom formula. Numeric
requirements compare to a number or a formula by between, outside, equal, unequal, less,
less or equal, greater, or greater or equal. Custom formulas and numeric bounds use relative
references from the rule's first cell. Rules can ignore empty inputs and carry an input
message and a blocking or warning alert.

The `dataValidation` read returns the applicable rule. The `validateCellInput` read reports
whether a proposed input passes, with its alert. Typing a nonempty input directly into a
blocking rule refuses a failing value atomically. A warning lets the caller decide whether
to commit. Clearing a cell is always allowed. Batch transforms and file loading can retain
invalid values, which can still be inspected by the validation read. Rules and their
reference context are saved and follow structural edits.

### SHEETS-DATA-003: Split Text to Columns

`splitTextPreview` and `splitTextToColumns` take a single source column and separators
from tab, semicolon, comma, space, and literal custom text. An empty source cell is skipped.
Consecutive separators preserve empty fields. Double-quoted fields keep separators inside
them and accept escaped double quotes. The preview gives the cells that would be written
and the first existing destination input. Applying requires overwrite to replace other
inputs. Text writes keep the source and destination cells' formatting and use the existing
cell entry conversion for numbers and dates. A piece beginning with an equals sign stays
literal. The preview refuses over 100,000 output cells, malformed quotes, or a result beyond
the worksheet's maximum width. Custom separators can have up to 32 characters. Applying a refused split changes nothing.

### SHEETS-DATA-004: Flash Fill

`flashFillPreview` learns from nonempty examples in the destination column, aligned to
source cells in the same rows. `flashFill` applies the same proposal to empty destination
cells while preserving every example. Supported patterns include reading a whole value,
extracting words or initials, joining pieces from source columns with literal separators,
and changing case. A candidate must reproduce every example. The engine uses a predictable
preference for simpler patterns and refuses when it cannot learn a supported pattern or no
example exists. It considers up to six input columns and 10,000 rows at once. Example text
can have up to 256 characters. Results are plain text.

### SHEETS-DATA-005: Remove Duplicates

`duplicateRows` identifies later rows whose displayed values in the selected key columns
match an earlier row case-insensitively, optionally skipping a header. `removeDuplicates`
keeps the first match and compacts the remaining rows within the chosen rectangle. Outside
cells stay in place. The operation moves surviving cells with their inputs, formats, and
metadata. A fully selected table shrinks to its surviving rows. A partial table selection
or a merge across sorted lines is refused. A preview can read up to two million key cells.

### SHEETS-DATA-006: Outline

A sheet can group rows and columns with a stable caller-supplied group ID, then ungroup,
collapse, or expand a group. Up to eight nested levels are supported. Two groups on the same
axis must be disjoint or nested. Setting an outline level expands shallower groups and
collapses groups at that level or deeper. Level nine opens all groups. Nested collapsed groups and manually hidden lines
remain hidden when their parent opens. Axis inserts and deletes move the groups; an insert
that pushes a group past the sheet's last row or column cuts it there, or removes it when none of
it is left. The outline and manual visibility are kept
independently in the workbook file.
