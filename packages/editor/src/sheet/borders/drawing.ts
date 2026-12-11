import type { Border, CellRef } from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

import type { Editor } from '../editor.tsx';
import { between } from '../gridSelection.ts';

export const BORDER_TOOLS = [
  { mode: 'draw', name: 'Draw Border', icon: 'draw-border' },
  { mode: 'grid', name: 'Draw Border Grid', icon: 'draw-border-grid' },
  { mode: 'erase', name: 'Erase Border', icon: 'erase-border' },
] as const;

type Mode = (typeof BORDER_TOOLS)[number]['mode'];
export type BorderSide = 'top' | 'bottom' | 'left' | 'right';
export type BorderDrawing = { mode: Mode; pen: Border };
type Session = BorderDrawing & Pick<Editor, 'workbook' | 'sheet'>;

let drawing: Session | undefined;
const listeners = new Set<() => void>();

function set(next: Session | undefined) {
  drawing = next;
  for (const render of listeners) render();
}

export function chooseBorderTool(editor: Editor, mode: Mode, pen: Border) {
  const { workbook, sheet } = editor;
  set(
    drawing?.mode === mode && drawing.workbook === workbook && drawing.sheet === sheet
      ? undefined
      : { workbook, sheet, mode, pen },
  );
  editor.focusGrid();
}

export function stopBorderDrawing() {
  if (drawing) set(undefined);
}

function subscribe(render: () => void) {
  listeners.add(render);
  return () => listeners.delete(render);
}

export function useBorderDrawing(editor: Editor): BorderDrawing | undefined {
  const session = useSyncExternalStore(subscribe, () => drawing);
  return session?.workbook === editor.workbook && session.sheet === editor.sheet
    ? session
    : undefined;
}

export function applyBorderGesture(
  editor: Editor,
  { mode, pen }: BorderDrawing,
  start: CellRef,
  end: CellRef,
  side: BorderSide,
) {
  const { sheet } = editor;
  const range = between(start, end);
  const single = start.row === end.row && start.col === end.col;
  if (single && mode !== 'grid') {
    editor.apply({
      type: 'setBorders',
      sheet,
      range,
      borders: { [side]: mode === 'erase' ? null : pen },
    });
    return;
  }
  editor.apply({
    type: 'applyBorderPreset',
    sheet,
    range,
    pen,
    preset: mode === 'draw' ? 'outside' : mode === 'grid' ? 'all' : 'none',
  });
}
