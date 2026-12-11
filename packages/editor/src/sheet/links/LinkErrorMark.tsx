// The active cell's error mark when its formula names a document's anchor that has an error: the
// error in words (LINK-SHEET-002, LINK-ERROR-002), as the error triangle's tip.

import { errorMessage } from '../../dataLinks/commands.ts';
import { useEditor } from '../editor.tsx';
import { FormulaErrorMark } from '../FormulaErrorMark.tsx';

/** Whether a cell's input may name a document's anchor, to look for its link's error. */
export const mayLink = (input: string | undefined) =>
  input !== undefined && input.startsWith('=') && input.includes('#');

export function LinkErrorMark({
  row,
  col,
  fallback,
}: {
  row: number;
  col: number;
  /** The cell's error value, shown when no link of it has an error. */
  fallback: string | undefined;
}) {
  const editor = useEditor();
  const failed = editor.workbook
    .cellLinks(editor.sheet, row, col)
    .map((p) => editor.workbook.dataLink(p.part, p.anchor))
    .find((link) => link?.error);
  const message = failed ? errorMessage(failed) : fallback;
  return message ? <FormulaErrorMark message={message} /> : null;
}
