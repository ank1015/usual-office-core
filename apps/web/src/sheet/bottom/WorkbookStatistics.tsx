// Workbook Statistics, from the status bar, as Excel's: counts for the open sheet, then for the
// workbook.

import { toA1, type Workbook } from '@usual-office/core/sheets';

import { useEditor } from '../editor.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';

type Counts = {
  cells: number;
  tables: number;
  pivots: number;
  formulas: number;
  charts: number;
  images: number;
  comments: number;
  notes: number;
};

function countsOf(workbook: Workbook, sheet: string): Counts {
  const cells = workbook.cells(sheet).filter((c) => c.input !== '');
  return {
    cells: cells.length,
    tables: workbook.tables(sheet).length,
    pivots: workbook.pivotTables(sheet).length,
    formulas: cells.filter((c) => c.input.startsWith('=')).length,
    charts: workbook.charts(sheet).length,
    images: workbook.drawings(sheet).filter((d) => d.content.type === 'picture').length,
    comments: workbook.comments(sheet).length,
    notes: workbook.notes(sheet).length,
  };
}

const ROWS: [keyof Counts, string][] = [
  ['cells', 'Cells with data'],
  ['tables', 'Tables'],
  ['pivots', 'PivotTables'],
  ['formulas', 'Formulas'],
  ['charts', 'Charts'],
  ['images', 'Images'],
  ['comments', 'Comments'],
  ['notes', 'Notes'],
];

export function WorkbookStatistics({ close }: { close: () => void }) {
  const { workbook, sheet, sheets } = useEditor();
  const current = countsOf(workbook, sheet);
  const all = sheets.map((s) => countsOf(workbook, s.id));
  const total = (key: keyof Counts) => all.reduce((sum, c) => sum + c[key], 0);
  const filled = workbook.cells(sheet).filter((c) => c.input !== '');
  const end =
    filled.length === 0
      ? 'A1'
      : toA1(Math.max(...filled.map((c) => c.row)), Math.max(...filled.map((c) => c.col)));
  const name = sheets.find((s) => s.id === sheet)?.name ?? '';
  return (
    <RibbonDialog title="Workbook Statistics" close={close} className="x-statistics">
      <table>
        <caption>Current sheet: {name}</caption>
        <tbody>
          <tr>
            <th scope="row">End of sheet</th>
            <td>{end}</td>
          </tr>
          {ROWS.map(([key, label]) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>{current[key]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>Workbook</caption>
        <tbody>
          <tr>
            <th scope="row">Sheets</th>
            <td>{sheets.length}</td>
          </tr>
          {ROWS.map(([key, label]) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>{total(key)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </RibbonDialog>
  );
}
