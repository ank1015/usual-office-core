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
preserving references among the imported sheets. Download as Excel Workbook (.xlsx) includes all
sheets and explains the omission of document tabs. CSV remains available.
