# Sheets Insert commands in the engine

Stored data: file format

Excel for the web shows PivotTable from Table/Range, Table, Forms, Pictures, Shapes, Checkbox,
Insert Chart, Slicer, Link, New Comment, and Text Box in the inspected workbook. The Forms menu
lists New, Preview, Edit, and Send. All four were disabled in that workbook. Pictures supports
placing an image in a cell or over cells, from the device, stock images, and a web search.
Usual Office already has tables, cell links, threaded comments, basic charts, and checkboxes
as a table column type. Browser commands handle forms integrations, file and image search
pickers, and rendering. This spec extends the engine and its WASM API.

### SHEETS-INSERT-001: Standalone checkboxes

`setCheckboxes` adds or clears checkbox formatting in one or more ranges. Adding a checkbox
sets an empty cell to FALSE and keeps existing inputs. Formulas see its ordinary cell value.
`toggleCheckboxes` changes explicit boolean checkbox inputs. The selection becomes checked
unless every checkbox in it was checked. Toggling refuses a selected checkbox whose value is
derived from a formula or is nonboolean. Clear Formats removes the checkbox formatting and
keeps its value. Checkboxes move with cell formatting in structural edits and survive saved
files. Each command can address at most 100,000 cells, counting overlapping ranges once.

### SHEETS-INSERT-002: Images, shapes, and text boxes

A sheet keeps drawings, in stacking order. Each has a caller-assigned ID, content and placement.
A picture can occupy one cell or float over cells at an anchor with a width and height. Shapes
and editable text boxes float over cells. A picture carries its image bytes and alternative
text so the saved workbook opens offline. The engine accepts PNG, JPEG, GIF, WebP, BMP, TIFF,
and ICO images, up to 4 MiB each. The browser supplies the bytes. A floating drawing is 1 to
10,000 pixels in each dimension. A shape identifies a preset from the catalog of lines,
rectangles, basic shapes, arrows, equation symbols, flowcharts, stars and banners, and callouts.
Text is plain text with optional font, size and colors. Drawing operations add, update and
remove an object, and can change its placement without re-adding it. In-cell pictures follow
sorts and structural edits and are removed with their cell. Floating anchors move or clamp
like chart anchors. Copying a sheet copies its drawings with different IDs.

### SHEETS-INSERT-003: PivotTables and slicers

A PivotTable source is a rectangular range with a header row or an existing table. A report is
defined on a destination sheet and anchor cell, on the current sheet or on a newly added sheet.
It exposes its fields, grouped row and column labels, measure results, and grand totals as
derived data. Row and column fields identify columns in the source. Measures support sum,
count of nonblank values, count of numbers, average, minimum, maximum, product, sample and
population standard deviation, and sample and population variance. Report filters select
values of source fields. Reports read current source values. Source deletion gives an empty
report. Refuse a report or read that exceeds 100,000 source cells, 100,000 output values, or
uses a field outside the source. The output is a report view, leaving worksheet inputs intact.

A slicer is a floating control connected to one or more PivotTables with the same source.
It lists the distinct values of a field. A selection retains the chosen values, and clearing
the selection lets all values through. Apply report filters and slicers together. Slicers and
reports keep their definitions across reopening.

### SHEETS-INSERT-004: Chart gallery

The chart gallery exposes clustered, stacked, and 100% column and bar charts, line and area
stacking, line markers, five scatter treatments, bubble, pie, doughnut, histogram, Pareto,
box and whisker, the three combo presets, treemap, sunburst, waterfall, three radar treatments,
and funnel. Existing chart types continue to accept their current specs.

The engine records explicit scatter line and marker modes, bubble-size ranges, hierarchy
label ranges, histogram bin count, waterfall total points, and radar marker and fill choices.
Chart data supplies numeric pairs and bubble sizes, equal-width bins, counts ordered for
Pareto with cumulative fractions, quartiles/whiskers and outliers for box plots, cumulative
start/end points for waterfall, and multilevel hierarchy totals for treemap and sunburst.
Radar and funnel can use the standard chart label and series data. All chart inputs are
local sheet ranges. Rendering the new chart kinds is a later editor change.

### SHEETS-INSERT-005: Histogram and scatter values

A histogram bins numeric observations from the selected value series, ignoring text categories.
Automatic bin widths follow Scott’s rule and interval labels show both bounds.
A scatter chart uses the numeric category values for X when provided, and uses the source positions
1 through N with text categories.

### SHEETS-OBJECTS-001: Drawing names and selection

A Shapes gallery click inserts and selects a drawing near the viewport center. Shift-click
arms the crosshair for drawing a custom size. The Name box shows the selected drawing's name
and accepts a replacement. Shift or Command-click selects multiple drawings. A group moves
and is deleted as one selection. Drawing names, groups, text formatting, alternative text
and picture crops persist in native workbook files.

### SHEETS-OBJECTS-002: Picture and text commands

The drawing menu exposes Cut, Copy, Paste, Alt Text, stacking order, and checked aspect
locking. Picture crops are reversible and Reset Picture clears the crop and orientation.
Formatting controls apply font and emphasis to the selected drawing's text. A checkbox
command ends editing and leaves focus on the sheet. A slicer starts beside its report or table.

### SHEETS-OBJECTS-003: Insert link destinations

The link dialog provides a URL, a workbook location, or an email address. A workbook location
can be a cell, range, table, or defined name.

### SHEETS-PIVOT-001: Pivot filters and the field pane

Row and column headers show sort and filter commands with item search and a checklist.
Filters are applied to source rows and recalculate the report. Value filters compare
the totals of the chosen field across the other axis. A field can be moved from its
menu or dropped anywhere in an area, with an insertion line.

### SHEETS-PIVOT-002: Pivot dates, details and value display

Date-formatted source fields stay on the label axis and are rendered as dates. Outer
row items can be collapsed and expanded. Double-click a numeric report cell to open
a Detail sheet of its contributing source rows. Show Values As includes totals,
base-field and base-item comparisons, running totals, ranks, and Index. The Create
PivotTable dialog highlights the source range.

### SHEETS-OBJECTS-004: Contextual drawing and chart tools

Selecting a floating chart, picture, shape or text box activates its contextual ribbon.
Chart Design changes the selected chart's data, type and elements. Chart Format opens its
format controls. Shape Format and Picture Format share the selected object's size, rotation,
layer order, grouping and accessibility controls. Shape styles change fill and outline.
Picture styles, borders, shadows and cropping survive native save and supported XLSX interchange.

### SHEETS-PIVOT-003: PivotTable Analyze, Design and timelines

Selecting a report opens its contextual tools. Analyze names, refreshes, moves and changes the
report source, opens source details for the selected value and controls its field list, headings
and expand buttons. Design and PivotTable Settings share subtotal position, grand totals, compact,
outline or tabular form, repeated labels, blank lines, style, header and banding options.
The Settings pane controls row-label indentation in single-column layout.
A timeline filters a date field by an inclusive range at year, quarter, month or day granularity.
Report settings and timelines persist in native workbooks and participate in normal undo.

### SHEETS-DRAW-001: Drawing and erasing ink

Draw follows Help on the single-line ribbon. Select, Eraser, black and red pens, a yellow
highlighter and Draw with Touch appear in order. Choosing the active pen or highlighter opens
its thickness slider, recent colors and standard colors. Mouse and pen can draw repeatedly.
Draw with Touch enables finger drawing. Escape returns to Select.

Each completed stroke is one floating drawing with its own cell anchor, bounds, color,
thickness and ordered points. Highlighter ink is translucent. Select can move, resize,
rotate and delete a stroke. Dragging the eraser removes the strokes it crosses in one edit.
Ink participates in undo and redo and survives closing and reopening the workbook.
