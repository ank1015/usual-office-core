/**
 * The Sheets performance workloads (`.notes`' SHEETPERF), as native workbook files, built in code.
 * The same workbooks as the engine's `crates/sheets/examples/sheets_perf` fixture:
 *
 * - **small**: one sheet, 20×10 values and a few formulas.
 * - **large**: 5 sheets. Sheet 1 has 100,000 rows × 20 columns of text, numbers, dates and
 *   currency, a 10,000-cell dependency chain in A, 500 SUM/AVERAGE/VLOOKUP/XLOOKUP/IF formulas in
 *   G (some across sheets), number formats on whole columns, 50 conditional rules, merges, 200
 *   notes and 2 charts; sheets 2–4 each a table with a filter; sheet 5 a pivot table.
 *
 * Self-contained (no imports, no outer names), so that a browser test can run it in the page
 * with `page.evaluate(sheetPerfWorkbook, 'large')` instead of sending megabytes to it.
 */
export function sheetPerfWorkbook(size: 'small' | 'large'): string {
  const large = size === 'large';
  const rows = large ? 100_000 : 20;
  const cols = large ? 20 : 10;
  // Inside: the page runs this function from its source alone.
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const area = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
    startRow,
    startCol,
    endRow,
    endCol,
  });
  const sheets: Record<string, unknown>[] = [];
  for (let i = 1; i <= (large ? 5 : 1); i++)
    sheets.push({
      id: `sheet-${i}`,
      name: `Sheet${i}`,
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
  const [grid] = sheets as [Record<string, unknown>];
  if (large) {
    grid['formats'] = [
      [2, 'yyyy-mm-dd'],
      [3, '$#,##0.00'],
    ].map(([col, pattern]) => ({
      range: area(1, col as number, rows - 1, col as number),
      value: { numberFormat: { kind: 'custom', pattern } },
    }));
    grid['conditionalRules'] = Array.from({ length: 50 }, (_, i) => ({
      id: `rule${i}`,
      ranges: [area(i * 10, 1, i * 10 + 9, 1)],
      effect: { type: 'dataBar', color: '#112233' },
    }));
    grid['notes'] = Array.from({ length: 200 }, (_, i) => ({ row: i, col: 4, text: `Note ${i}` }));
    grid['merges'] = [area(0, 22, 0, 23), area(10, 22, 10, 23)];
    for (let i = 0; i < 3; i++) {
      const other = sheets[i + 1] as Record<string, unknown>;
      other['tables'] = [
        {
          id: `tbl${i}`,
          name: `DataTable${i}`,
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
      id: `chart${i}`,
      spec: { kind: 'line', series: [{ range: source, rightAxis: false }] },
      anchor: { row: i * 10, col: 23, dx: 0, dy: 0 },
      width: 300,
      height: 180,
    }));
    (sheets[4] as Record<string, unknown>)['insert'] = {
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
        cells.push({ row: r, col: c, input: r ? String(r + c) : `Key${c}` });
    other['cells'] = cells;
  }
  const input = (row: number, col: number) => {
    if (row === 0) return `Field${col}`;
    if (col === 0 && row <= (large ? 10_000 : 5)) return row === 1 ? '1' : `=A${row}+1`;
    if (col === 6 && row <= (large ? 500 : 4))
      return [
        `=SUM(B${row + 1}:E${row + 1})`,
        `=AVERAGE(B${row + 1}:D${row + 1})`,
        large ? '=VLOOKUP(1,Sheet2!A2:B21,2,FALSE)' : '=B2',
        large ? '=XLOOKUP(1,Sheet2!A2:A21,Sheet2!B2:B21)' : '=C2',
        `=IF(B${row + 1}>10,B${row + 1},0)`,
      ][row % 5] as string;
    if (col === 2) return String(45_000 + (row % 365));
    if (col === 3) return `${row % 731}.${String(row % 100).padStart(2, '0')}`;
    return col % 5 === 4 ? `Item${row % 53}` : String((row * 173 + col) % 100_003);
  };
  grid['cells'] = 'PERF_CELLS';
  const [left, right] = JSON.stringify({
    format: 'usual-office/workbook',
    version: 1,
    sheets,
  }).split('"PERF_CELLS"') as [string, string];
  // Generated inputs are ASCII identifiers, numbers and formulas: JSON strings as written.
  const parts: string[] = [left, '['];
  for (let r = 0; r < rows; r++) {
    const line: string[] = [];
    for (let c = 0; c < cols; c++) line.push(`{"row":${r},"col":${c},"input":"${input(r, c)}"}`);
    parts.push((r ? ',' : '') + line.join(','));
  }
  parts.push(']', right);
  return parts.join('');
}
