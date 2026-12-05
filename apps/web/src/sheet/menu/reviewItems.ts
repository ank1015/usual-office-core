// The grid menu's notes and Show Changes, as Excel's cell menu has them: New Note, or Edit Note,
// Delete Note and Show/Hide Note on a cell with one; Show Changes for the selection.

import type { Editor } from '../editor.tsx';
import { showChanges } from '../history/request.ts';
import {
  deleteNotes,
  editNote,
  noteAt,
  notesOf,
  selectedNotes,
  toggleNote,
} from '../notes/notes.ts';
import { rangeText } from '../ribbon/data/region.ts';
import type { MenuEntry } from './entries.ts';

export function reviewItems(editor: Editor): MenuEntry[] {
  const { active, last } = editor.selection;
  const has = noteAt(notesOf(editor), active.row, active.col) !== undefined;
  return [
    { label: has ? 'Edit Note' : 'New Note', run: () => editNote(editor) },
    ...(selectedNotes(editor).length > 0
      ? [{ label: 'Delete Note', run: () => deleteNotes(editor) }]
      : []),
    ...(has ? [{ label: 'Show/Hide Note', run: () => toggleNote(editor) }] : []),
    {
      label: 'Show Changes',
      run: () => showChanges({ scope: 'range', sheet: editor.sheet, range: rangeText(last) }),
    },
  ];
}
