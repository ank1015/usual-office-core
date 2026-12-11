import type { Op, PivotTable } from '@usual-office/core/sheets';
import { useState } from 'react';
import { useEditor } from '../../../editor.tsx';
import { single } from '../../../gridSelection.ts';
import { RibbonField } from '../../../../editor/ribbon/controls.tsx';
import { selectPivot } from '../objectStore.ts';
import { absolute, parseReference } from '../reference.ts';
import { parsePivotSource, nextSheetName } from './CreatePivot.tsx';
import { sourceOf } from './model.ts';
import { pivotOps, reportLayout } from './fit.ts';
import { RibbonDialog } from '../../RibbonDialog.tsx';

export function PivotLocation({
  pivot,
  move,
  close,
}: {
  pivot: PivotTable;
  move: boolean;
  close: () => void;
}) {
  const editor = useEditor();
  const { workbook, sheet } = editor;
  const source = sourceOf(editor, pivot);
  const sourceTable = pivot.source.type === 'table' ? pivot.source.table : undefined;
  const initial = move
    ? absolute(
        {
          startRow: pivot.anchor.row,
          endRow: pivot.anchor.row,
          startCol: pivot.anchor.col,
          endCol: pivot.anchor.col,
        },
        editor.sheets.find((s) => s.id === sheet)?.name,
      )
    : ((sourceTable && source
        ? workbook.tables(source.sheet).find((t) => t.id === sourceTable)?.name
        : undefined) ??
      (source
        ? absolute(source.range, editor.sheets.find((s) => s.id === source.sheet)?.name)
        : ''));
  const [input, setInput] = useState(initial);
  const [newSheet, setNewSheet] = useState(false);
  const [error, setError] = useState('');
  function submit() {
    if (!move) {
      const next = parsePivotSource(editor, input);
      if (!next || (next.type === 'range' && next.range.startRow === next.range.endRow)) {
        setError('The reference to the data source isn’t valid.');
        return;
      }
      if (editor.apply(pivotOps(workbook, sheet, { ...pivot, source: next }))) close();
      return;
    }
    const ref = parseReference(editor, input);
    if (
      !newSheet &&
      (!ref || ref.range.startRow !== ref.range.endRow || ref.range.startCol !== ref.range.endCol)
    ) {
      setError('Select a single destination cell.');
      return;
    }
    const dest = newSheet ? crypto.randomUUID() : (ref?.sheet ?? sheet);
    const anchor = newSheet
      ? { row: 2, col: 0 }
      : { row: ref?.range.startRow ?? 0, col: ref?.range.startCol ?? 0 };
    const moved = { ...pivot, anchor };
    const layout = reportLayout(pivot, workbook.pivotData(sheet, pivot.id));
    const rows = layout.placeholder ? 18 : layout.rows.length,
      cols = layout.placeholder ? 3 : layout.columns;
    if (!newSheet) {
      const bounds = workbook.layout(dest);
      const overlaps = (r: number, c: number, h: number, w: number) =>
        anchor.row < r + h && anchor.row + rows > r && anchor.col < c + w && anchor.col + cols > c;
      if (
        anchor.row + rows > bounds.rowCount ||
        anchor.col + cols > bounds.columnCount ||
        workbook.pivotTables(dest).some((p) => {
          if (p.id === pivot.id) return false;
          const other = reportLayout(p, workbook.pivotData(dest, p.id));
          return overlaps(
            p.anchor.row,
            p.anchor.col,
            other.placeholder ? 18 : other.rows.length,
            other.placeholder ? 3 : other.columns,
          );
        }) ||
        (source?.sheet === dest &&
          overlaps(
            source.range.startRow,
            source.range.startCol,
            source.range.endRow - source.range.startRow + 1,
            source.range.endCol - source.range.startCol + 1,
          ))
      ) {
        setError(
          'The destination must fit on the sheet and cannot overlap the source or another PivotTable.',
        );
        return;
      }
    }
    const ops: Op[] = [];
    if (newSheet) ops.push({ type: 'addSheet', id: dest, name: nextSheetName(editor) });
    if (dest === sheet) ops.push(...pivotOps(workbook, sheet, moved));
    else {
      const connected = editor.sheets.flatMap((s) =>
        workbook
          .slicers(s.id)
          .filter((sl) => sl.pivots.includes(pivot.id))
          .map((slicer): Op => ({ type: 'setSlicer', sheet: s.id, slicer })),
      );
      ops.push(
        { type: 'removePivotTable', sheet, id: pivot.id },
        { type: 'setPivotTable', sheet: dest, pivot: moved },
        ...connected,
      );
    }
    if (!editor.apply(ops)) return;
    close();
    editor.openSheet(dest, single(anchor));
    selectPivot(editor, pivot.id);
  }
  const title = move ? 'Move PivotTable' : 'Change PivotTable Data Source';
  return (
    <RibbonDialog
      title={title}
      action="OK"
      close={close}
      submit={submit}
      className="insert-pivot-dialog"
    >
      <p className="insert-dialog-section">
        {move
          ? 'Choose where you want the PivotTable to be placed'
          : 'Choose the data that you want to analyze'}
      </p>
      {move ? (
        <div className="insert-radios">
          {[true, false].map((on) => (
            <label key={String(on)}>
              <input
                type="radio"
                name="destination"
                checked={newSheet === on}
                onChange={() => setNewSheet(on)}
              />
              {on ? 'New Worksheet' : 'Existing Worksheet'}
            </label>
          ))}
        </div>
      ) : (
        <p>Select a table or range</p>
      )}
      <RibbonField label={move ? 'Location:' : 'Table/Range:'}>
        <input
          disabled={move && newSheet}
          value={input}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setInput(e.target.value)}
        />
      </RibbonField>
      {error && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}
