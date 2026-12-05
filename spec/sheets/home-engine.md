# Sheets Home commands in the engine

Stored data: file format

This pass defines the operations and reads used by Home commands. The ribbon, dialogs, selection
handling, clipboard permission prompts, eyedropper, and add-in catalog and host belong to the
browser. These requirements do not change the editor UI.

### SHEETS-HOME-001: Clearing, borders, and merge

`clearSelection` takes a sheet, ranges, and a mode. Contents removes inputs and their cell
links. Formats removes cell formatting and all borders of the ranges. Comments and Notes
remove the respective annotations in the ranges. All includes all four modes and removes
conditional formatting from the ranges. The sheet's table and merge structure stays in place.
Check every range before applying any of the change.

Notes are plain cell annotations separate from threaded comments. `setNote` adds or replaces one
and null removes it. Notes follow structural edits and sorts like comments, and survive copying
and reopening a sheet. An empty note is refused, as is one longer than a cell input.

`applyBorderPreset` uses the given pen for ordinary strokes. Thick and double strokes use their
named styles with the pen's color. The presets are none, the four edges, all, outside, inside,
inside horizontal/vertical, thick outside, thick/double bottom, top and bottom, top and thick
bottom, and top and double bottom. Edges outside the preset keep their strokes. A freehand
border or erase uses `setBorders` with the appropriate edge or grid patch.

`mergeAndCenter` merges a range and centers its retained top-left cell in one operation. It
uses the same bounds and overlap checks as Merge Cells.

### SHEETS-HOME-002: Cell formats and tables

A cell can keep an indent of 0 to 250 levels, a separate double underline, and either
superscript or subscript. An invalid level is refused. Applying a named cell style applies
its style patch, leaving attributes the style does not specify. The catalog covers Normal,
Good/Bad/Neutral, data and model styles, titles and headings, theme accents, and numeric
styles. Normal resets direct cell styling. A theme palette provides ten base colors and five
tints or shades per base color for the Home color pickers.

Provide shortcuts to existing number patterns for Short Date, Long Date, Comma, Fraction,
and accounting with US dollars, pounds, euros, yuan, or Swiss francs. Special formats are
patterns for US ZIP, ZIP+4, phone numbers, and Social Security numbers. A preset applies as a
normal number format and does not change the cell's input.

Tables can keep a named preset from the Light (1–21), Medium (1–28), or Dark (1–11) families.
Older tables keep their existing color and formatting. A table can be created with its preset
in one operation. Deleting table rows or columns shifts cells in the table's band, reuses
the standard structural reference handling, and refuses a range outside the table. Table row
deletion excludes its header. A deletion of the final column removes the table.

### SHEETS-HOME-003: Conditional formatting

A sheet lists its rules in priority order. A rule has a caller-supplied ID, one or more ranges,
and an effect. It can be added, replaced, moved, deleted, or cleared from selected ranges or
the whole sheet. New rules are first in priority. Replacing a rule keeps its priority and
reopening preserves the saved order. Clearing a selection subtracts its intersections and keeps a rule over the
remainder. Rules move and clip with structural edits and survive saving and reopening.

Rules can apply font/fill styling for comparisons, text, dates, formula predicates, duplicate
or unique values, blanks and nonblanks, errors and nonerrors, top or bottom items/percent,
and above or below average with an option to include the mean. Empty values do not
participate in ranking or duplicate matching. Duplicate text compares without case. Ties at
rank cutoffs all match. Date rules use the workbook clock. Visual rules return a data-bar
fraction, zero axis and fill style, an interpolated two- or three-color-scale fill, or an icon index and
set. Bars share a zero axis and default to red for negative numbers. Zero has no bar.
Rules can also outline matching cells. Visual rules ignore nonnumeric values. Rules calculate from current data and do not
overwrite direct cell formatting. The first matching rule for each formatting attribute or
visual type wins. A render query supplies the area for which results are returned, up to one
million cells on the sheet. A larger query is refused. Ranking and scale statistics still see
the complete rule ranges, counting overlapping cells once.

### SHEETS-HOME-004: Filter, formula, and clipboard commands

Clearing filter criteria leaves its range and controls in place. Reapplying uses the current
values and the filter's last sort, if any. The sort is remembered when reopening. AutoSum can
propose a contiguous numeric range above a cell or, failing that, to its left. The function
catalog continues to provide SUM, AVERAGE, COUNT, MAX, and MIN. Arithmetic commands can use the
existing formula operators. A Go To caller can resolve a cell/range through the existing address
primitives; opening its dialog and navigating the grid are browser interactions.

The engine can copy a range and apply its formula inputs alone, apply it with the source column
widths, paste links to the original cells of the same workbook, or insert copied cells by shifting
right or down. References in copied formulas follow the existing formula translation rules.
The clipboard adapter decides how to transport the snapshot and authenticate it as coming from
the same workbook. Linking a range of over one million cells is refused. Sheet copy/paste can
carry a self-contained sheet snapshot between workbooks. The destination assigns the sheet's new
ID and resolves name and object ID conflicts. The snapshot keeps chart data sources on the
copied sheet and drops sources on other sheets.

### SHEETS-CLIP-001: Move a cut range

Cut and paste and dragging a selection border use the same range move. It moves cell inputs,
direct formatting, borders, validations, merges, and cell annotations in one edit. A cut of
visible rows packs them in order at the destination. The source is read before any cells are
replaced, including when source and destination overlap. A cell reference or a range fully contained
in the moved cells follows them, including absolute references and references from other sheets.
A partly moved range stays at its original address. A formula moved to another sheet still
refers to its original sheet for local addresses outside the cut. Undo restores the source,
destination, and formula inputs together. Shift-drag can insert cells down or right before
the move. A move that would split a merge or overwrite a table header is refused atomically.

### SHEETS-CLIP-002: Transpose and paste values

Transpose swaps the source's rows and columns and transposes relative formula offsets with them.
Absolute cell references retain their address. Values only pastes the calculated values in General
number format, including dates as numbers, and preserves the destination's other formatting.

### SHEETS-CLIP-003: Paste formats and annotations

A full copy or transpose carries notes and creates independent copies of comment threads, including
replies. A cut moves notes and comment threads with their identities. Pasting one cell into a
merged cell writes to the merge anchor. An incompatible paste reports the merged-cell restriction
before changing the workbook. HTML table paste reads input as typed and preserves basic emphasis
and cell colors.

### SHEETS-HOME-005: Number formats when entering cells

A cell takes its own number format, including a format applied to its entire row or column.
Typing near ordinary formatted cells keeps General. A new row grown into a table can inherit
the number format shared by the cells in its table column. Guessing a column's data type does
not itself apply a number format.

### SHEETS-HOME-006: Diagonal borders and hyperlink styles

A cell format can carry diagonal-up and diagonal-down strokes. Each uses the same style and
color validation as other borders. Diagonals are local to the cell and clear with its format.
Shrink to fit is a text control alongside wrapping and clipping. Hyperlink and Followed Hyperlink
apply underline and their respective theme text colors to cells, leaving inputs alone.
