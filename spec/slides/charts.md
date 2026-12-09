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
- The chart is drawn by the sheets chart painter into the display list (SLIDES-RENDER-001), with
  the deck's theme colours and fonts.

**Acceptance:**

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
  (spec/links/links.md). The chart shows the link's values and updates as the sheet changes.
  Saving writes the values as they are into the embedded workbook and the cache. Links stay in
  one workbook (decision 0032).

**Acceptance:**

- A chart linked to Sheet1!A1:D4 redraws when B2 changes.
- Saving that deck as .pptx gives a chart with its embedded workbook holding A1:D4's values.
