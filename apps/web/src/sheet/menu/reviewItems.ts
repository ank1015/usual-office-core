import { COMMENT_KEYS, insertComment, threadAt, threadsOf } from '../comments/threads.ts';
import type { Editor } from '../editor.tsx';
import { showChanges } from '../history/request.ts';
import {
  convertNotes,
  deleteNotes,
  editNote,
  noteAt,
  notesOf,
  toggleNote,
} from '../notes/notes.ts';
import { rangeText } from '../ribbon/data/region.ts';
import type { MenuEntry } from './entries.ts';

export function reviewItems(editor: Editor): MenuEntry[] {
  const { active, last } = editor.selection;
  const note = noteAt(notesOf(editor), active.row, active.col);
  const thread = threadAt(threadsOf(editor), active.row, active.col);
  const items: MenuEntry[] = [];
  if (thread) {
    items.push({
      label: 'Comment',
      submenu: [
        {
          label: 'Delete Comment',
          run: () => editor.apply({ type: 'deleteComment', id: thread.id }),
        },
        thread.resolved
          ? {
              label: 'Reopen Thread',
              run: () =>
                editor.apply({ type: 'resolveThread', thread: thread.id, resolved: false }),
            }
          : { label: 'New Reply', run: () => insertComment(editor) },
      ],
    });
  } else if (!note) {
    items.push({ label: 'New Comment', shortcut: COMMENT_KEYS, run: () => insertComment(editor) });
  }
  if (note) {
    items.push({
      label: 'Notes',
      submenu: [
        { label: 'Edit Note', run: () => editNote(editor) },
        { label: 'Delete Note', run: () => deleteNotes(editor) },
        { label: 'Show/Hide Note', run: () => toggleNote(editor) },
        { label: 'Convert Note to Comment', run: () => convertNotes(editor, 'selection') },
      ],
    });
  } else if (!thread) {
    items.push({ label: 'New Note', run: () => editNote(editor) });
  }
  items.push({
    label: 'Show Changes',
    run: () => showChanges({ scope: 'range', sheet: editor.sheet, range: rangeText(last) }),
  });
  return items;
}
