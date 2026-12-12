import type { Chart } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { revealChart, selectChart } from './chartStore.ts';

const MIME = 'application/x-usual-office-chart';
// One for the page, as the system's clipboard is; a chart pastes only in its own workbook.
let clip: { book: Editor['workbookId']; chart: Chart; token: string } | undefined;

export function copyChart(editor: Editor, chart: Chart, transfer?: DataTransfer) {
  const token = `usual-office-chart:${crypto.randomUUID()}`;
  clip = { book: editor.workbookId, chart, token };
  if (transfer) {
    transfer.setData(MIME, token);
    transfer.setData('text/plain', token);
  } else {
    void navigator.clipboard?.writeText(token).catch(() => undefined);
  }
}

export function canPasteChart(editor: Editor) {
  return clip !== undefined && clip.book === editor.workbookId;
}

export function pasteChart(editor: Editor, transfer?: DataTransfer): boolean {
  if (!clip || !canPasteChart(editor)) return false;
  if (
    transfer &&
    transfer.getData(MIME) !== clip.token &&
    transfer.getData('text/plain') !== clip.token
  )
    return false;
  const id = crypto.randomUUID();
  const { row, col } = editor.selection.active;
  const { width, height, spec } = clip.chart;
  if (
    editor.apply({
      type: 'addChart',
      sheet: editor.sheet,
      id,
      width,
      height,
      anchor: { row, col, dx: 16, dy: 16 },
      spec,
    })
  ) {
    revealChart(editor, id);
    selectChart(editor, id);
  }
  return true;
}
