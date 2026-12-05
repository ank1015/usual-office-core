import { COMMENT_KEYS, insertComment, openThreadAt, threadsOf } from '../comments/threads.ts';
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
  const { active } = editor.selection;
  const thread = openThreadAt(threadsOf(editor), active.row, active.col);
  const note = noteAt(notesOf(editor), active.row, active.col);
  if (thread) {
    return [
      {
        label: 'Comment',
        icon: 'review:comment',
        submenu: [
          {
            label: 'Delete Comment',
            icon: 'review:delete-comment',
            run: () => editor.apply({ type: 'deleteComment', id: thread.id }),
          },
          { label: 'New Reply', run: () => insertComment(editor) },
          {
            label: 'Resolve Thread',
            run: () => editor.apply({ type: 'resolveThread', thread: thread.id, resolved: true }),
          },
        ],
      },
    ];
  }
  if (note) {
    return [
      {
        label: 'Notes',
        icon: 'review:new-note',
        submenu: [
          { label: 'Edit Note', run: () => editNote(editor) },
          { label: 'Delete Note', icon: 'review:delete-note', run: () => deleteNotes(editor) },
          { label: 'Show/Hide Note', run: () => toggleNote(editor) },
          { label: 'Convert Note', run: () => convertNotes(editor, 'selection') },
        ],
      },
    ];
  }
  return [
    {
      label: 'New Comment',
      icon: 'review:comment',
      shortcut: COMMENT_KEYS,
      run: () => insertComment(editor),
    },
    {
      label: 'New Note',
      icon: 'review:new-note',
      run: () => editNote(editor),
    },
  ];
}

export function changesItem(editor: Editor): MenuEntry {
  return {
    label: 'Show Changes',
    icon: 'review:show-changes',
    run: () =>
      showChanges({ scope: 'range', sheet: editor.sheet, range: rangeText(editor.selection.last) }),
  };
}
