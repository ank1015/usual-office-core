import { CoreError } from '@usual-office/core';
import { useState } from 'react';

import { useEditor } from '../../sheet/editor.tsx';
import { sheetPrefix } from '../../sheet/formula/tokens.ts';
import { openDialog, RibbonDialog, RibbonField } from '../../sheet/ribbon/controls.tsx';
import { insertBlocks } from '../table/blocks.ts';
import { setDocView, type DocFinder } from '../docState.ts';
import { typeText } from '../edits.ts';
import { OBJECT_CHARACTER } from '../model.ts';
import { cellAddressPart, cellSource, readCellValue } from './cellValues.ts';
import { insertTarget, insertionMarks } from './insertEdit.ts';

export function openCellValue() {
  openWorkbookDialog(false);
}
export function openSheetTable() {
  openWorkbookDialog(true);
}

function openWorkbookDialog(table: boolean) {
  const target = insertTarget();
  if (target === undefined) return;
  if (
    table &&
    !target.index.doc.blocks.some(
      (b) => b.kind === 'paragraph' && b.id === target.selection.focus.paragraph,
    )
  )
    return;
  openDialog((close) => <WorkbookDialog table={table} editor={target.finder} close={close} />);
}

function WorkbookDialog({
  table,
  editor,
  close,
}: {
  table: boolean;
  editor: DocFinder;
  close: () => void;
}) {
  const { workbook, sheet, sheets, focusGrid } = useEditor();
  const [input, setInput] = useState('');
  const ref = input.trim();
  const source = cellSource(ref, sheets);
  const [formatting, setFormatting] = useState(true);
  function validRange() {
    try {
      workbook.docSheetRange(ref);
      return true;
    } catch (error) {
      if (!(error instanceof CoreError)) throw error;
      return false;
    }
  }
  const valid = table
    ? validRange()
    : source !== undefined &&
      cellAddressPart(ref) !== undefined &&
      readCellValue(workbook, sheet, ref) !== undefined;

  function insert() {
    const target = insertTarget();
    if (!valid || target === undefined || target.finder !== editor) return;
    const { index, selection } = target;
    if (table) {
      const id = crypto.randomUUID();
      const ops = insertBlocks(index, selection, sheet, [
        { kind: 'sheetTable', id, ref, formatting },
      ]);
      if (!ops || !editor.perform({ ops, selection })) return;
      setDocView({ sheetTable: id });
      close();
      queueMicrotask(focusGrid);
      return;
    }
    const edit = typeText(index, target.sheet, selection, OBJECT_CHARACTER, {
      ...insertionMarks(index, selection),
      object: { kind: 'cell', ref },
    });
    if (edit === undefined || !editor.perform(edit)) return;
    close();
    queueMicrotask(focusGrid);
  }

  return (
    <RibbonDialog
      title={table ? 'Insert Sheet Table' : 'Insert Cell Value'}
      className="doc-insert-dialog"
      close={close}
      submit={insert}
      action="Insert"
      disabled={!valid}
    >
      <RibbonField label={table ? 'Range' : 'Cell'}>
        <input
          placeholder={table ? 'Data!A1:D12' : 'Sheet1!A1'}
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.currentTarget.value)}
        />
      </RibbonField>
      <RibbonField label="Sheet">
        <select
          value={source?.id ?? ''}
          onChange={(e) => {
            const picked = sheets.find((s) => s.id === e.currentTarget.value);
            if (picked !== undefined)
              setInput(
                `${sheetPrefix(picked.name)}${table ? ref.slice(ref.lastIndexOf('!') + 1) || 'A1:B2' : (cellAddressPart(ref) ?? 'A1')}`,
              );
          }}
        >
          <option value="" disabled>
            Choose a sheet
          </option>
          {sheets
            .filter((s) => s.kind === 'sheet')
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </RibbonField>
      {table && (
        <label>
          <input
            type="checkbox"
            checked={formatting}
            onChange={(e) => setFormatting(e.currentTarget.checked)}
          />{' '}
          Use the sheet's formatting
        </label>
      )}
    </RibbonDialog>
  );
}
