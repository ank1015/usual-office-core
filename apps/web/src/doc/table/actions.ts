import { docView } from '../docState.ts';
import type { TableCommand } from './commands.ts';

/** Resolve the command against the current document, including changes while a menu was open. */
export function runTable(command: TableCommand) {
  const { finder, sheet } = docView();
  const index = finder?.current();
  const selection = finder?.selection();
  if (!index || !selection || !sheet) return;
  const edit = command(index, selection, sheet);
  if (edit) finder?.perform(edit);
}
