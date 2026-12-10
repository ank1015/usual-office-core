# Slides: charts

A chart on a slide is DrawingML's chart in a graphic frame: a `c:chartSpace` part, its data in an
embedded workbook, and the values it last showed. The sheets engine already models, draws and
writes charts (`crates/sheets/src/objects/chart.rs`, SHEETS-XLSX-003). Slides reuse that model
and painter, and keep what it does not model.

### SLIDES-CHART-001: A chart

A chart object has a `chart`: the sheets engine's chart spec (its kind, series, axes, titles,
legend, labels and styles), and its data as a small table of values kept in the deck. Its kinds
are the sheets engine's: column, bar, line, area, pie, doughnut, scatter, bubble, histogram,
Pareto, box and whisker, treemap, sunburst, waterfall, radar, funnel and combo.

- `addShape { kind: 'chart', chart, data }` adds one. `data` is rows of values with the first
  row and column as labels.
- `updateChart { shape, set }` changes the spec, and `setChartData { shape, data }` the values.
- `deck.chart(id)` reads it: `kind`, `stacking`, `title`, `legend`, `style` (the colour set),
  `categories`, `series` (`name`, `values`, `color`), `link`, and `data` as `setChartData` takes
  it. The display list's chart item carries the same, with the theme's colours and fonts
  resolved, so the painter draws it without the deck.
- The spec here is the slides engine's own subset of the sheets one: `kind` is `column`, `bar`,
  `line`, `area`, `pie`, `doughnut` or `scatter` (with `stacking` `none`, `stacked` or
  `percent`, and `markers` for lines), `title` (absent for none), `legend` (`none`, `top`,
  `bottom`, `left`, `right`) and `style` (`colorful` or `accent1` … `accent6`). Other kinds from
  files are read as SLIDES-CHART-002 says.
- The chart is drawn by the sheets chart painter into the display list (SLIDES-RENDER-001), with
  the deck's theme colours and fonts.

A chart part is held by the deck as its XML (`ppt/charts/chartN.xml`) with its relationships. A
change writes the part's `c:chart` again from the spec and data, and keeps the rest of the part
(its text properties, shape properties and extensions); a chart from a file keeps its parts until
it is changed.

**Acceptance:**

- `deck.chart` of the corpus's column chart gives `kind: 'column'`, its one series "Sales" and
  the categories North, South and East.
- A column chart of three series and four categories is drawn with three colours from accent 1
  to accent 3.
- `setChartData` with a fourth series adds a bar to each category.

### SLIDES-CHART-002: Charts from .pptx

Opening a chart part maps what the sheets model has to its spec and keeps the rest of the part.
A chart the model can only partly hold is drawn from its spec, with the issue `approximated`.
A chart kind the model does not have (`cx:` charts it lacks, 3D charts, stock charts) is kept,
drawn from the file's fallback picture, and edited only as a kept object (SLIDES-SHAPE-015).
Saving writes the kept XML with the changed parts merged in, and the cached values.

**Acceptance:**

- A corpus deck's clustered column chart opens with its series, categories and title, and saves
  back to a chart part that PowerPoint opens with the same values.
- A 3D surface chart is a kept object drawn from its fallback picture.

### SLIDES-CHART-003: Its data

A chart's data is either its own or linked:

- **Own data** is written to an embedded workbook (`.xlsx`, made by the sheets engine) when the
  deck is saved, as PowerPoint embeds one. Edit Data opens the values in a small grid in the
  editor (P3).
- **Linked data** follows a range of a sheet tab in the same workbook, through a data link
  (spec/links/links.md). `updateChart { set: { link: { tab, range } } }` sets it, and
  `link: null` takes it off, keeping the values. The chart shows the link's values and updates as the sheet changes.
  Saving writes the values as they are into the embedded workbook and the cache. Links stay in
  one workbook (decision 0032).

**Acceptance:**

- A chart linked to Sheet1!A1:D4 redraws when B2 changes.
- Saving that deck as .pptx gives a chart with its embedded workbook holding A1:D4's values.

### SLIDES-CHART-004: Charts in the editor

The painter draws a chart item with the sheets chart painter (`apps/web/src/sheet/chart`), from
the item's spec and data, in the theme's accents and body font, at the item's size; until it is
drawn the item's box is left empty. Thumbnails, PNG and PDF draw it the same way.

Edit Data opens the Chart Data pane at the right: the data as a small grid (the first row the
series' names, the first column the categories) whose cells are a sheets engine workbook, so
numbers, text and formulas work as in a sheet tab. Each committed cell sets the chart's data
(`setChartData`) from the grid's values, as one undo step. Add Row, Add Column, Delete Row and
Delete Column change the grid's size.

Link Data… opens a dialog with the workbook's sheet tabs and a range box (`Sheet1!A1:D5`);
OK links the chart (`updateChart` with `link`) and sets its data from the range. A linked chart
redraws when the range's values change, with no undo step of its own, and its Chart Data pane
shows the range read-only with Unlink and Open Sheet.

**Acceptance (Chromium):**

- Insert › Chart › Clustered Column adds a column chart of three series and four categories,
  drawn with bars in accent 1 to 3, axes, gridlines and a legend at the bottom, not a grey box;
  its thumbnail shows the same.
- The corpus's charts deck shows its column chart's bars and pie chart's slices.
- Edit Data, then typing 9 in Series 1's Category 1 cell and Enter, makes that bar taller, as
  one undo step; typing `=2*3` gives 6.
- Change Chart Type › Pie turns it into a pie of the first series, as one undo step.
- Chart Elements › Legend › Right moves the legend; Chart Title shows "Chart Title" above it.
- Link Data… with a sheet tab's A1:C4 shows that range's values; changing B2 in the sheet tab
  redraws the chart with the new value when the slides tab is shown again.
