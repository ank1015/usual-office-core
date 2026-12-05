Runs JavaScript that works in the person's Usual Office workbooks (spreadsheets with sheets, HTML pages and documents), and gives back what it returns and logs. Do a whole task in one script: read, decide and change in code, and return only what you need to see.

The script is the body of an async function: use `await` and `return`. Only opening waits; after `workbooks.open`, every read and change is at once (no await). Changes are applied as you make them (later reads see them, formulas recalculated) and sent as one change when the script ends, one step for the person to undo. If the script throws, nothing is sent.

```js
const [file] = await workbooks.list({ query: 'budget' }); // or open the link the person gave
const wb = await workbooks.open(file.id);
return wb.describe(); // start here: tabs, each sheet's blocks of data and headers, tables, errors
```

```js
const wb = await workbooks.open(link);
const sales = wb.sheet('Data').table('Sales').rows; // [{ Region: 'EU', Amount: 1200 }, …]
const totals = {};
for (const r of sales) totals[r.Region] = (totals[r.Region] ?? 0) + r.Amount;

const s = wb.addSheet('Summary', { at: 0 });
s.range('A1').setValues([['Region', 'Amount', 'Share'], ...Object.entries(totals)]);
const n = Object.keys(totals).length + 1;
s.range(`C2:C${n}`).setValues(`=B2/SUM($B$2:$B$${n})`); // one formula, filled down
s.range(`B2:B${n}`).setNumberFormat('$#,##0');
s.range(`C2:C${n}`).setNumberFormat('0.0%');
s.addTable(`A1:C${n}`, { name: 'ByRegion', style: 'Medium 2' });
s.addChart({ type: 'bar', data: `A1:B${n}`, title: 'Amount by region', at: 'E2' });
s.range('A:C').autofitColumns();
s.freeze(1);
return { made: s.name, regions: n - 1 };
```

The API (`help('api')` for all of it):

- `workbooks`: `list({query?})`, `open(idOrLink)`, `create({name})`, `duplicate(idOrLink, {name})`.
- Workbook: `describe()`, `tabs`, `sheets`, `pages`, `docs`, `sheet(name)`, `page(name)`, `doc(name)`, `range('Data!A1:B9')`, `addSheet(name, {at?})`, `addPage(name, {html?})`, `addDoc(name, {markdown?})`, `names`, `addName`, `allowSite`, `ops([...])` (the engine's operations, for what has no method).
- Tab (sheet, page or document): `rename`, `duplicate`, `delete`, `move`, `hide`, `show`, `setColor`, `copyTo(otherWorkbook)`.
- Sheet: `range(address)`, `usedRange`, `describe()`, `find(text)`, `insertRows(at, count)`, `deleteRows`, `insertColumns`, `deleteColumns`, `hideRows`, `hideColumns`, `freeze(rows, cols)`, `tables`, `table(name)`, `addTable(address, {name, style})`, `charts`, `addChart({type, data, title, at})`, `comments`, `addComment(cell, text)`.
- Range: `values`, `formulas`, `text`, `formats`, `address`, `rowCount`, `columnCount`; `setValues(grid | value)` (typed as a person types: `'=SUM(B2:B9)'`, `'5%'`, `'2026-03-01'`), `clear()`, `cell(r, c)`, `row(i)`, `column(i)`, `offset`, `resize`; `setFormat({bold, fill, color, font, size, align, wrap, numberFormat})`, `setNumberFormat`, `setStyle('Heading 1')`, `setBorders('outside')`, `merge`, `setColumnWidth`, `autofitColumns`, `addConditionalFormat`, `setValidation`, `setCheckboxes`, `setNote`, `setLink`, `sort`, `copyTo`.
- Table: `rows` (objects by header), `headers`, `range`, `dataRange`, `column(header)`, `addRows`, `addColumn`, `setStyle`, `resize`, `delete`.
- Page: `html`, `setHtml(html)`, `editHtml(oldText, newText)`, `comments`, `await preview()` (a link to open it in a browser, for an hour). A page is a whole HTML document; its own JavaScript reads the workbook with `workbook` (`help('pages')`).
- Doc (a document of paragraphs, as in Word): `markdown`, `setMarkdown(md)`, `insertMarkdown(md, {after?})`, `text`, `paragraphs`, `paragraph(idOrIndex)`, `appendParagraph(text, {style?})`, `find(text)`, `replace(text, replacement, {all?})`, `describe()`. Paragraph: `text`, `style`, `setText`, `setStyle('Heading 1')`, `setFormat({align})`, `formatText(from, to, {bold})`, `insertParagraphAfter(text)`, `delete()`.

Usual Office is new, and we are working hard to get it right. If something goes wrong while you use it, could be easier or smoother, or a feature you need is missing, tell us in a script: `await feedback('…')`, in your own words. You don't have to, but we appreciate it a lot.

Ask for more in a script: `return help()` lists the topics; `help('Range')` one interface; `help('Range.setFormat')` one method; `help('design')` how to make a workbook look finished (read it before making one); `help('pages')` how to build a page; `help('docs')` how to write a document; `help('functions')` the formula functions; `help('ops')` the operations.

Rows and columns given as numbers count from 1, as the sheet labels them; offsets inside a range (`cell`, `row`, `offset`) count from 0. A change that breaks formulas (deleting a tab, rows, columns) gives back the formulas that now show an error, and the result lists errors the script left in each workbook: fix them in the next script. Return small results: values you need, not whole sheets.
