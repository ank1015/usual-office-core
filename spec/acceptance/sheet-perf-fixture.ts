/**
 * The Sheets performance workloads (`.notes/SHEETPERF.md`), as native workbook snapshots. The
 * same shapes as the engine's benchmark (`crates/sheets/examples/sheets_perf`), so that numbers
 * compare across the engine, the boundary and the app.
 *
 * Self-contained, without imports or closures: the browser tests run it in the page, so that the
 * large workbook's 70 MB of JSON never crosses the DevTools protocol.
 */
export function sheetWorkload(size: 'small' | 'large'): string {
  const large = size === 'large';
  const rows = large ? 100_000 : 20;
  const cols = large ? 20 : 10;
  // In here, not beside it: the page is given this one function's source.
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const area = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
    startRow,
    startCol,
    endRow,
    endCol,
  });
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const sheet = (i: number): Record<string, unknown> => ({
    id: 'sheet-' + i,
    name: 'Sheet' + i,
    hidden: false,
    color: null,
    layout: {
      rowCount: 1_048_576,
      columnCount: 16_384,
      columns: [],
      rows: [],
      frozenRows: 0,
      frozenColumns: 0,
    },
    cells: [],
    formats: [],
    horizontal: [],
    vertical: [],
    merges: [],
    links: [],
    comments: [],
    filter: null,
    tables: [],
    charts: [],
  });
  const sheets = Array.from({ length: large ? 5 : 1 }, (_, i) => sheet(i + 1));
  const [grid] = sheets;
  if (!grid) throw new Error('No sheet');
  if (large) {
    grid['formats'] = [
      [2, 'yyyy-mm-dd'],
      [3, '$#,##0.00'],
    ].map(([col, pattern]) => ({
      range: area(1, Number(col), rows - 1, Number(col)),
      value: { numberFormat: { kind: 'custom', pattern } },
    }));
    grid['conditionalRules'] = Array.from({ length: 50 }, (_, i) => ({
      id: 'rule' + i,
      ranges: [area(i * 10, 1, i * 10 + 9, 1)],
      effect: { type: 'dataBar', color: '#112233' },
    }));
    grid['notes'] = Array.from({ length: 200 }, (_, i) => ({ row: i, col: 4, text: 'Note ' + i }));
    grid['merges'] = [area(0, 22, 0, 23), area(10, 22, 10, 23)];
    for (let i = 0; i < 3; i++) {
      const other = sheets[i + 1];
      if (!other) continue;
      other['tables'] = [
        {
          id: 'tbl' + i,
          name: 'DataTable' + i,
          range: area(0, 0, 19, 1),
          hasHeader: true,
          columns: [{ columnType: { type: 'auto' } }, { columnType: { type: 'auto' } }],
          style: { color: '#0b8043' },
        },
      ];
      other['filter'] = { range: area(0, 0, 19, 1), criteria: [] };
    }
    const source = { sheet: 'sheet-1', range: area(1, 1, 19, 1) };
    grid['charts'] = [0, 1].map((i) => ({
      id: 'chart' + i,
      spec: { kind: 'line', series: [{ range: source, rightAxis: false }] },
      anchor: { row: i * 10, col: 23, dx: 0, dy: 0 },
      width: 300,
      height: 180,
    }));
    const last = sheets.at(-1);
    if (last)
      last['insert'] = {
        pivots: [
          {
            id: 'pivot',
            source: { type: 'range', sheet: 'sheet-1', range: area(0, 0, 19, 1) },
            anchor: { row: 0, col: 8 },
            rows: [0],
            columns: [],
            measures: [{ field: 1, aggregate: 'sum' }],
            filters: [],
          },
        ],
      };
  }
  for (const other of sheets.slice(1)) {
    const cells = [];
    for (let r = 0; r < 21; r++)
      for (let c = 0; c < 4; c++)
        cells.push({ row: r, col: c, input: r ? String(r + c) : 'Key' + c });
    other['cells'] = cells;
  }
  const formulas = (row: number) =>
    [
      `=SUM(B${row + 1}:E${row + 1})`,
      `=AVERAGE(B${row + 1}:D${row + 1})`,
      large ? '=VLOOKUP(1,Sheet2!A2:B21,2,FALSE)' : '=B2',
      large ? '=XLOOKUP(1,Sheet2!A2:A21,Sheet2!B2:B21)' : '=C2',
      `=IF(B${row + 1}>10,B${row + 1},0)`,
    ][row % 5];
  function contents(row: number, col: number) {
    if (row === 0) return 'Field' + col;
    // A dependency chain down column A.
    if (col === 0 && row <= (large ? 10_000 : 5)) return row === 1 ? '1' : `=A${row}+1`;
    if (col === 6 && row <= (large ? 500 : 4)) return formulas(row);
    if (col === 2) return String(45_000 + (row % 365));
    if (col === 3) return `${row % 731}.${String(row % 100).padStart(2, '0')}`;
    return col % 5 === 4 ? 'Item' + (row % 53) : String((row * 173 + col) % 100_003);
  }
  grid['cells'] = 'PERF_CELLS';
  const [left, right] = JSON.stringify({
    format: 'usual-office/workbook',
    version: 1,
    sheets,
  }).split('"PERF_CELLS"');
  // The cells' inputs are ASCII without quotes: each is a JSON string as written.
  const parts: string[] = [left + '['];
  for (let r = 0; r < rows; r++) {
    const line: string[] = [];
    for (let c = 0; c < cols; c++) line.push(`{"row":${r},"col":${c},"input":"${contents(r, c)}"}`);
    parts.push((r ? ',' : '') + line.join(','));
  }
  parts.push(']' + right);
  return parts.join('');
}
