# Building a page

A page is a tab of the workbook that is a web page: a whole HTML document, its CSS and JavaScript in it, shown across the editor in place of the grid. Make one when a sheet can't say it well: a dashboard of cards and charts, a form that adds rows, a report to read, a calculator over the workbook's numbers. The data stays in sheets; the page reads and changes it.

```js
const page = wb.addPage('Dashboard', { html, at: 0 });
page.editHtml('<h1>Sales</h1>', '<h1>Sales, 2026</h1>'); // later changes: one exact piece
```

Write the whole document (`<!doctype html>`, `<meta name="viewport" …>`, `<style>`, `<body>`, `<script>`). Change it with `editHtml` (read `page.html` first) rather than writing it all again.

## Reading the workbook

In the page's JavaScript, `workbook` is its workbook: the same API as a script's, every read a promise.

```html
<script>
  async function draw() {
    const rows = await workbook.sheet('Data').table('Orders').rows; // [{ Region, Amount, … }]
    const target = (await workbook.range('Assumptions!B2').values)[0][0];
    const total = rows.reduce((sum, r) => sum + r.Amount, 0);
    document.querySelector('#total').textContent = total.toLocaleString('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
    document.querySelector('#progress').style.width = Math.min(100, (100 * total) / target) + '%';
  }
  draw();
  workbook.onChange(draw); // again after each change to the workbook, by anyone
</script>
```

- Read by address (`'Data!A2:D50'`) or, better, a table's `rows`: a table grows as rows are added, an address doesn't. Make the data a table first (`addTable`).
- Let sheets compute (`SUMIFS`, totals, rates in cells) and the page show them: a formula is seen and checked by people; JavaScript in a page isn't.
- `.text` gives what the cells show, formatted (`$1,200`, `12%`): use it to show numbers as the sheet formats them.

## Changing the workbook

A page changes cells only as the person viewing it clicks or types (a button, a form's submit, an input's change), never as it opens or on a timer. Each change is the person's, undone as one.

```js
form.onsubmit = async (event) => {
  event.preventDefault();
  await workbook
    .sheet('Data')
    .table('Orders')
    .addRows([
      { Date: form.date.value, Region: form.region.value, Amount: Number(form.amount.value) },
    ]);
  form.reset();
};
slider.oninput = () => workbook.range('Assumptions!B3').setValues(Number(slider.value) / 100);
```

## The network

A page reaches no site until the workbook allows it: `wb.allowSite('cdn.jsdelivr.net')`. `setHtml` and `editHtml` give back the sites the page uses that are not allowed (`{ sites }`), and nothing when there are none. Inline what you can (CSS, small scripts, SVG). For a chart library, allow `cdn.jsdelivr.net` and load it (`<script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>`), or draw simple charts as inline SVG, which needs nothing. For a web font, allow `fonts.googleapis.com` and `fonts.gstatic.com`; otherwise use the system's: `font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`.

## Making it look finished

- **A layout, not a document**: a header with the page's title and what it shows (and when: "Updated as the sheet changes"), then a grid of cards: `display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px`.
- **Cards**: white on a quiet background (`#F6F7F9`), `border-radius: 12px`, a 1px border `#E5E7EB` or a soft shadow, padding 20px. A label (13px, grey `#6B7280`, uppercase or not, never both with bold) over a big number (28–36px, weight 600, `font-variant-numeric: tabular-nums`), and a small delta in green or red.
- **One accent colour** (the workbook's, if it has one), greys for the rest; colour carries meaning (up, down, over target), not decoration.
- **Type**: one sans-serif family; sizes 12–14 for labels and tables, 16 for text, 24–36 for headlines and KPIs; line-height 1.4–1.5.
- **Tables in pages**: right-aligned numbers, light row lines, a sticky header for long ones, at most a screenful (show the top 10 and say how many more).
- **It must work at every width**: people view pages as Desktop, Tablet (768px) and Phone (390px). Use the grid above and `max-width` with `margin: auto` for text; never fixed widths wider than 360px.
- **Empty and loading states**: show "Loading…" until the first read, and say what to do when a table is empty ("Add an order to see it here").
- **Errors**: if a read throws (a sheet was renamed), show the message in the page rather than a blank card.

## Seeing it

`await page.preview()` gives a link to the page alone, as people see it, good for an hour. If you have a browser, open it after making or changing a page: look at it at a desktop width and at 390 pixels wide, click its buttons, try its forms, read the console, and fix what you find. A reload shows the workbook as it is then, so change the page in another script and reload. Don't share the link: whoever has it sees the workbook's data while it lasts.

Without a browser, check what the page reads: run its reads in a script (`wb.sheet('Data').table('Orders').rows`) to see they give what the page expects, and keep its layout to the grid and cards above.
