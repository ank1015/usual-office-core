// The workbook's changes as an editor tells them: its own and, applied here, others'. The editor
// that opens the workbook tells them (`FilePage`); a host follows them through the handle's
// `on('change')`, an extension through its `on.change`.

import type { Change } from '@usual-office/core/book';

import { type EditorInstance, instanceOf } from '../host.tsx';
import type { WorkbookChange } from './extension.ts';

class Changes {
  readonly #listeners = new Set<(change: WorkbookChange) => void>();

  readonly subscribe = (listener: (change: WorkbookChange) => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  tell(change: WorkbookChange) {
    for (const listener of this.#listeners) listener(change);
  }
}

export function changesOf(editor: Pick<EditorInstance, 'instances'>): Changes {
  return instanceOf(editor, Changes, () => new Changes());
}

/** Tells the editor's followers of a change. */
export function tellChange(
  editor: Pick<EditorInstance, 'instances'>,
  change: Change,
  own: boolean,
): void {
  changesOf(editor).tell({ own, parts: [...new Set(change.parts.map((part) => part.kind))] });
}
