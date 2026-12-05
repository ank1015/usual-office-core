import { docView, zoomOf } from '../docState.ts';
import type { TableCommand } from './commands.ts';

/** Resolve the command against the current document, including changes while a menu was open. */
export function runTable(command: TableCommand) {
  const { finder, documentId } = docView();
  const index = finder?.current();
  const selection = finder?.selection();
  if (!index || !selection || !documentId) return;
  const edit = command(index, selection, documentId);
  if (edit) finder?.perform(edit, () => runTable(command));
}

/** Row geometry on the editing surface, converted from screen pixels to points. */
export function rowHeights() {
  const view = docView(),
    scale = ((zoomOf(view, view.documentId ?? '') / 100) * 96) / 72;
  const heights = new Map<string, number>();
  for (const el of document.querySelectorAll<HTMLElement>('[role="textbox"] tr[data-doc-row]')) {
    const id = el.dataset['docRow'];
    if (id) heights.set(id, el.getBoundingClientRect().height / scale);
  }
  return heights;
}
