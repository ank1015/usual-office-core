// Insert › PivotTable › From Table/Range: Excel's Create PivotTable dialog. The data (a range
// or a table's name), and where the report goes: a new worksheet (at A3, as Excel puts it) or
// a cell of an existing one. Then the report is selected with the PivotTable Fields pane open.

import type { Op, PivotSource, PivotTable } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../../editor.tsx';
import { single } from '../../../gridSelection.ts';
import { dataRegion } from '../../../filter/sheetFilter.ts';
import { tableAt } from '../../../table/tableModel.ts';
import { sheetTables } from '../../../table/tableActions.ts';
import { RibbonField } from '../../../../editor/ribbon/controls.tsx';
import { selectPivot } from '../objectStore.ts';
import { absolute, parseReference } from '../reference.ts';
import { pivotName } from './model.ts';
import { openPivotFields } from './pivotFields.ts';
import { openDialog } from '../../hosts.tsx';
import { RibbonDialog } from '../../RibbonDialog.tsx';

/** The data a new PivotTable starts with: the active cell's table, or the data around it. */
function startingSource(editor: Editor) {
  const { row, col } = editor.selection.active;
  const table = tableAt(sheetTables(editor), row, col);
  if (table !== undefined) return table.name;
  const last = editor.selection.last;
  const one = last.startRow === last.endRow && last.startCol === last.endCol;
  const range = one ? dataRegion(editor.view.cells, editor.selection.active) : last;
  const name = editor.sheets.find((s) => s.id === editor.sheet)?.name ?? '';
  return absolute(range, name);
}

/** A sheet name Excel would give the next new sheet: Sheet2, Sheet3… */
export function nextSheetName(editor: Editor) {
  const taken = new Set(editor.sheets.map((s) => s.name.toLowerCase()));
  let n = editor.sheets.length + 1;
  while (taken.has(`sheet${n}`)) n++;
  return `Sheet${n}`;
}

export function parsePivotSource(editor: Editor, source: string): PivotSource | undefined {
  const typed = source.trim().replace(/^=/, '');
  for (const sheet of editor.sheets) {
    const table = editor.workbook
      .tables(sheet.id)
      .find((t) => t.name.toLowerCase() === typed.toLowerCase());
    if (table !== undefined) return { type: 'table', table: table.id };
  }
  const found = parseReference(editor, typed);
  if (found === undefined) return undefined;
  return { type: 'range', sheet: found.sheet, range: found.range };
}

export function openCreatePivot(editor: Editor) {
  const source = startingSource(editor);
  const table = editor.workbook.tables(editor.sheet).find((item) => item.name === source);
  const from = table?.range ?? parseReference(editor, source)?.range;
  if (from) editor.setSelection({ ...editor.selection, prior: [], last: from });
  openDialog(editor, (close) => <CreatePivot close={close} initial={source} />);
}

function CreatePivot({ close, initial }: { close: () => void; initial: string }) {
  const editor = useEditor();
  const [source, setSource] = useState(initial);
  const [place, setPlace] = useState<'new' | 'existing'>('new');
  const [location, setLocation] = useState('');
  const [message, setMessage] = useState<string>();

  function submit() {
    const from = parsePivotSource(editor, source);
    if (
      from === undefined ||
      (from.type === 'range' && from.range.startRow === from.range.endRow)
    ) {
      setMessage('The reference to the data source isn’t valid.');
      return;
    }
    const ops: Op[] = [];
    let sheet = editor.sheet;
    let anchor = { row: 2, col: 0 };
    if (place === 'new') {
      sheet = crypto.randomUUID();
      ops.push({ type: 'addSheet', id: sheet, name: nextSheetName(editor) });
    } else {
      const at = parseReference(editor, location);
      if (at === undefined) {
        setMessage('The reference to the destination isn’t valid.');
        return;
      }
      sheet = at.sheet;
      anchor = { row: at.range.startRow, col: at.range.startCol };
    }
    const names = new Set(
      editor.sheets.flatMap((s) => {
        const pivots = editor.workbook.pivotTables(s.id);
        return pivots.map((p) => pivotName(pivots, p.id).toLowerCase());
      }),
    );
    let serial = 1;
    while (names.has('pivottable' + serial)) serial++;
    const pivot: PivotTable = {
      name: 'PivotTable' + serial,
      id: crypto.randomUUID(),
      anchor,
      source: from,
      rows: [],
      columns: [],
      measures: [],
      filters: [],
    };
    ops.push({ type: 'setPivotTable', sheet, pivot });
    if (!editor.apply(ops)) return;
    close();
    if (sheet !== editor.sheet) editor.openSheet(sheet, single(anchor));
    else editor.setSelection(single(anchor));
    selectPivot(editor, pivot.id);
    openPivotFields(editor, pivot.id);
  }

  return (
    <RibbonDialog
      title="Create PivotTable"
      close={close}
      action="OK"
      submit={submit}
      className="insert-pivot-dialog"
      disabled={source.trim() === '' || (place === 'existing' && location.trim() === '')}
    >
      <p className="insert-dialog-section">Choose the data that you want to analyze</p>
      <p className="insert-dialog-line">Select a table or range</p>
      <RibbonField label="Table/Range:">
        <input
          value={source}
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(e) => {
            setSource(e.target.value);
            setMessage(undefined);
          }}
        />
      </RibbonField>
      <p className="insert-dialog-section">Choose where you want the PivotTable to be placed</p>
      <div className="insert-radios" role="radiogroup" aria-label="Place the PivotTable">
        <label>
          <input
            type="radio"
            name="pivot-place"
            checked={place === 'new'}
            onChange={() => setPlace('new')}
          />
          New Worksheet
        </label>
        <label>
          <input
            type="radio"
            name="pivot-place"
            checked={place === 'existing'}
            onChange={() => setPlace('existing')}
          />
          Existing Worksheet
        </label>
      </div>
      <RibbonField label="Location:">
        <input
          value={location}
          spellCheck={false}
          disabled={place !== 'existing'}
          onChange={(e) => {
            setLocation(e.target.value);
            setMessage(undefined);
          }}
        />
      </RibbonField>
      {message === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {message}
        </p>
      )}
    </RibbonDialog>
  );
}
