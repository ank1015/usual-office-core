import { currentDocState, docStateOf } from '../docState.ts';
import { currentEditor } from '../../host.tsx';
import type { TableCommand } from './commands.ts';

/** Resolve the command against the current document, including changes while a menu was open. */
export function runTable(command: TableCommand) {
  const docState = currentDocState();
  const { finder, documentId } = docState.view();
  const index = finder?.current();
  const selection = finder?.selection();
  if (!index || !selection || !documentId) return;
  const edit = command(index, selection, documentId);
  if (edit) finder?.perform(edit, () => runTable(command));
}

/** Row geometry on the editing surface, converted from screen pixels to points. */
export function rowHeights() {
  const editor = currentEditor();
  const view = docStateOf(editor).view(),
    scale = ((view.zoom / 100) * 96) / 72;
  const heights = new Map<string, number>();
  const rows = editor.root.current?.querySelectorAll<HTMLElement>(
    '[role="textbox"] tr[data-doc-row]',
  );
  for (const el of rows ?? []) {
    const id = el.dataset['docRow'];
    if (id) heights.set(id, el.getBoundingClientRect().height / scale);
  }
  return heights;
}
