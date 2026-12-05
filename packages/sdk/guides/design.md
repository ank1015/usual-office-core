# Making a workbook look finished

A workbook is finished when a person opens it and understands it without asking: where to look first, what each number is, what they may change. Correct numbers in a plain grid are not finished. Do these in the same script that makes the data.

## The shape of the workbook

- **The answer first.** Put the sheet people should read first (a summary, a dashboard, a page) at tab 0: `addSheet('Summary', { at: 0 })` or `tab.move(0)`.
- **One purpose per sheet**, named for it: "Summary", "Transactions", "Assumptions", not "Sheet1". Rename the sheet `create` gave you.
- **Inputs apart from workings.** Numbers a person may change (rates, targets, dates) go together, on an "Assumptions" sheet or at the top, styled `Input`. Formulas read them by address or by a name (`wb.addName('TaxRate', 'Assumptions!B2')`); no number typed into a formula twice.
- **Hide what only formulas read** (lookup lists, staging data): `sheet.hide()`. Don't delete what formulas use.
- **Tab colours group tabs**, few and quiet: one colour for outputs, none for data. `setColor('#2F6FDE')`.
- **Formulas, not pasted results**, wherever the number depends on other cells: a workbook that recalculates is worth more than a table of values. Write the formula once over the whole column: `range('D2:D200').setValues('=B2*C2')`.

## Every sheet of data

1. **A title** in A1 (`setStyle('Title')`), and a line under it saying what the sheet is or where the data is from (`setFormat({ color: '#666666', italic: true })`). Leave a blank row, then the data. Skip the title on raw data sheets that only feed others.
2. **Data as a table**: `addTable('A3:F120', { name: 'Orders', style: 'Medium 2' })`. A table gives banded rows, a styled header and filter buttons at once, and its `rows` and `addRows` are what scripts and pages read and append to. Name it for what a row is ("Orders", "Employees").
3. **Number formats on every number column**: money `'$#,##0'` (or `'$#,##0.00'` for small amounts), percentages `'0.0%'`, counts `'#,##0'`, dates `'yyyy-mm-dd'` or `'d mmm yyyy'`, negatives in accounting `'#,##0;(#,##0)'`. A column of 0.1234567 is not finished.
4. **Widths that fit**: `range('A:F').autofitColumns()` after the data and formats are in. Long text: a fixed width (`setColumnWidth(280)`) and `setFormat({ wrap: true })`.
5. **Freeze the header**: `freeze(headerRow)` so it stays in view; freeze the first column too when rows are named by it.
6. **Totals** in a row under the data, `setStyle('Total')` (a line above, bold), a formula over the column (`'=SUM(D4:D120)'`).
7. **Right-align numbers, left-align text** (the default does this; don't center numbers). Center only short codes and headers over number columns.

## Colour and type

- **One accent colour**, used for headers, the chart's first series and the tab. Good ones: blue `#2F6FDE`, teal `#0F7B6C`, indigo `#4F46E5`, green `#2E7D32`. Greys for everything else: text `#1F2937`, secondary text `#6B7280`, lines `#D1D5DB`, quiet fills `#F3F4F6`.
- **Fills mean something**: inputs a pale yellow (`Input` style), totals none, errors or warnings red only through conditional formats. Don't fill whole sheets.
- **Fonts**: keep the workbook's font (Calibri, 11). Make hierarchy with size and weight: Title (18), Heading 1–2 (15, 13), body 11, notes 9–10 in grey. One font family per workbook.
- **Borders sparingly**: tables and styles draw their own. Use `setBorders('bottom')` under a header or `'topAndBottom'` around a total, not grids of lines.

## Showing what the numbers mean

- **Conditional formats** for what a person should notice: `addConditionalFormat({ type: 'dataBar', color: '#2F6FDE' })` on amounts, `{ type: 'colorScale', colors: ['#F8696B', '#FFEB84', '#63BE7B'] }` on a grid of rates, `{ type: 'value', operator: '<', value: 0, format: { color: '#C62828' } }` for losses, `{ type: 'formula', formula: '=$E4<TODAY()', format: { fill: '#FDECEA' } }` for overdue rows.
- **A chart per question**, next to its data or on the summary: a bar or column for comparing categories (sorted, largest first), a line for time, a pie or doughnut only for parts of one whole with few parts (≤ 6). Title it with the answer ("EU is 42% of sales"), not the field names. `addChart({ type: 'column', data: 'A3:B15', title: '…', at: 'E3', width: 560, height: 320 })`.
- **Validation where people type**: dropdowns for categories (`setValidation({ list: ['Open', 'Won', 'Lost'] })`), numbers in range, dates; checkboxes for yes/no (`setCheckboxes()`).
- **Notes** on a cell whose meaning isn't obvious (`setNote('Net of refunds')`), and links to sources (`setLink(url, 'Source')`).

## A summary or dashboard sheet

- KPIs at the top: a label row (grey, small) over a row of big numbers (`setFormat({ size: 20, bold: true })`), each a formula over the data, each with its number format; leave column A narrow (`setColumnWidth(16)`) as a margin.
- Under them, small tables of the top items (`=SORT`, `=FILTER`, `=UNIQUE`, or `SUMIFS` per category; `help('functions')` lists what formulas have) and one or two charts beside them.
- No gridlines' worth of clutter: blank columns between blocks, consistent widths.
- For something richer (cards, a layout, interactive filters), make a page instead: `help('pages')`.

## Before you finish

Read back what you made: `wb.describe()` shows errors and blocks; check a few `text` values to see the formats as people will. Fix `#REF!`, `#NAME?` and `#DIV/0!` (wrap divisions: `=IFERROR(B2/C2, 0)`). Then tell the person what you made and where to look first.
