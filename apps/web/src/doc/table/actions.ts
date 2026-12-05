import { docView } from '../docState.ts';
import type { TableCommand } from './commands.ts';

/** Resolve the command against the current document, including changes while a menu was open. */
export function runTable(command: TableCommand) {
  const { finder, documentId } = docView();
  const index = finder?.current();
  const selection = finder?.selection();
  if (!index || !selection || !documentId) return;
  const edit = command(index, selection, documentId);
  if (edit) finder?.perform(edit);
}
