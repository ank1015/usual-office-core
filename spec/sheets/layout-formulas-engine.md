# Sheets Page Layout and Formulas in the engine

Stored data: file format

Excel for the web shows Page Setup, Print Area, Breaks, and Sheet Right-to-Left in the
Page Layout tab. Usual Office has an in-session print preview, three paper sizes, orientation,
three margins, gridlines, and options to fit one page or its width. Formulas shows Insert
Function, AutoSum, categories for Financial, Logical, Text, Date & Time, Lookup & Reference,
Math & Trig, Statistical, Engineering, Cube, and Information, plus Name Manager, Show
Formulas, Calculation Options, Calculate Workbook and Calculate Sheet. Usual Office already
has formula entry, a categorized function catalog, AutoSum range suggestions, structured table
names and Show Formulas. The UI, printer and external data connections stay outside this pass.

### SHEETS-LAYOUT-001: Page setup

Each worksheet can keep paper size, orientation, margins, scaling, gridlines, row/column
headings, monochrome and horizontal/vertical centering. Paper sizes are Letter, Legal,
Statement, Executive, A3, A4, A5, B4, B5, and Tabloid. Margins are Normal, Wide and Narrow.
Scaling supports actual size, fitting a page, fitting columns, fitting rows, and a custom
scale of 10–400 percent. The sheet's right-to-left flag is also saved. Older files use the
editor's existing print defaults.

### SHEETS-LAYOUT-002: Areas, breaks and page plans

An operation sets or adds a print area, or clears all areas. Overlapping areas form a union.
A break starts a page before a row or column. Breaks can be added, removed, or reset, and move
with structural edits. Each axis keeps up to 1,026 manual breaks. Fit scaling suspends
manual breaks along the fitted axes. Areas follow structural edits; an insert that pushes an area past the sheet's last row or column cuts it there, or removes it when none of it is left. A print plan chooses
the active sheet, the whole workbook, or a selection. For either sheet scope it uses the
saved areas, with an option to ignore them. A selection prints its own range. With no area a
sheet uses its printable content. Hidden sheets are skipped for workbook printing; hidden
and filtered lines are excluded. A plan includes the printable row/column lists and dimensions
and content offsets for each page. It refuses a request beyond 10,000 pages or eight million
row and column entries across all pages.

### SHEETS-FORMULAS-001: Workbook names

A name has a caller-supplied ID, a case-insensitive workbook-wide name, a sheet context,
an expression beginning with an equals sign, and an optional comment. A defined name can
refer to a range, a literal, or another formula. Unqualified references use its saved sheet
context. Formulas can read the name, with the same dependency and reference handling as if
they contained its expression. Definitions can be added, edited, renamed and removed.
Definitions move with structural edits. Renaming rewrites references without altering strings
or other tokens. A missing name gives the normal name error. A defined-name cycle gives the
normal reference error. Collisions with existing defined names and table names, invalid names,
and comments over 255 characters are refused. Table names remain available in the workbook's
table lists.

### SHEETS-FORMULAS-002: Recalculation

The workbook stores Automatic, Automatic Except for Data Tables, or Manual. Automatic is
the default. What-if Data Tables are not part of this pass, so both automatic modes currently
calculate ordinary formulas in the same way. Switching from Manual to an automatic mode
recalculates the workbook. In Manual mode ordinary cell edits and clock changes leave cached
formula results alone until Calculate Workbook or Calculate Sheet. Calculate Sheet recalculates
only the selected sheet and uses the other sheets' cached results. A workbook saved in Manual
mode keeps each formula's shown result, and reopens showing it, stale results included
(CHANGE-SAME-005). After a structural rebuild, the engine initializes the formula cache from
current inputs. The app supplies the clock as it does for other operations.

### SHEETS-FORMULAS-003: Offline Engineering functions

The function catalog adds an Engineering category. It provides binary, octal, hexadecimal and
decimal conversions; bitwise and bit shift operations; numeric threshold and comparison
functions; complex numbers and their arithmetic and trigonometric operations; the error function and
its complement; and common unit conversions. Bessel functions and the rest of the Excel
function library are outside this pass. Cube functions depend on a data-model connection and have no local workbook target.
Function entries report their syntax through the existing catalog.
