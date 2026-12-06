# Excel workbook interchange

### SHEETS-XLSX-001: Open an Excel workbook

Read worksheets in workbook order through package relationships. Keep tab names, visibility,
colour, typed values, shared and inline text, formulas and their results. Expand shared formulas
relative to their master and calculate array formulas on their anchor. Report unsupported content
in a “Left out” notice.

### SHEETS-XLSX-002: Keep formatting and layout

Exchange number formats, fonts, fills, borders, alignment, dimensions, outlines, merges, frozen
panes and worksheet views, including formatting on empty cells. Preserve the workbook's default
font, named-style alignment and hairline borders.

### SHEETS-XLSX-003: Keep worksheet objects

Exchange defined names, tables, filters, conditional formatting, validation, hyperlinks, comments,
notes, pictures, supported charts and print settings through their SpreadsheetML parts.
Rule priority, data bar fill mode, negative color and automatic limits, and conditional
cell outlines survive export and reopening.

### SHEETS-XLSX-004: Download an Excel workbook

Write a standard Excel workbook containing the workbook's sheets, with typed cached results for
formulas. Opening it again preserves the supported worksheet features. Native workbook version 1
keeps Excel views, table display options and cached formula results as optional fields.
Table parts preserve the built-in style, stripe and emphasis options, filter buttons, alt
text, and totals. The filter range ends above the total row. Each total column preserves
its label, built-in calculation or custom formula.

### SHEETS-XLSX-005: Open, upload and download in the app

Home Import and File › Open accept Word and Excel files. Opening an Excel file creates a workbook
named after the file. Upload From Device adds its sheets together, making tab names unique while
preserving references among the imported sheets. Export › This Sheet › Download as Excel Workbook (.xlsx) includes all
sheets and explains the omission of document tabs; Export › Choose Tabs… writes the ticked sheets
(DOCS-BOOK-009). CSV remains available.

### SHEETS-XLSX-006: Keep Excel's cell formatting

Exchange the sixteen pattern fills and gray0625 with their pattern and background colours,
linear and path gradient fills, all thirteen border styles, diagonal up and down lines, fill,
justify and distributed alignment, vertical justify and distributed, shrink to fit and the
accounting underlines. Where two cells' borders share an edge, keep the heavier line, as Excel
draws it. Keep the workbook theme's colours for its table styles. A data bar without Excel
2010's extension runs from the lowest value to the highest, from a tenth to nine tenths of the
cell, with no axis or negative colour. Column widths count digits of the workbook's Normal style
font, as Excel counts them.
