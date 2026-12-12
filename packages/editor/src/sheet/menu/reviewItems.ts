import { may } from '../protection/policy.ts';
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
import { isBuiltIn } from '../../extensions/registry.ts';
import { instanceIn } from '../scope.ts';

export function reviewItems(editor: Editor): MenuEntry[] {
  const disabled = !may(editor, 'editObjects');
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
            disabled,
            icon: 'review:delete-comment',
            run: () => editor.apply({ type: 'deleteComment', id: thread.id }),
          },
          { label: 'New Reply', disabled, run: () => insertComment(editor) },
          {
            label: 'Resolve Thread',
            disabled,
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
          { label: 'Edit Note', disabled, run: () => editNote(editor) },
          {
            label: 'Delete Note',
            disabled,
            icon: 'review:delete-note',
            run: () => deleteNotes(editor),
          },
          { label: 'Show/Hide Note', run: () => toggleNote(editor) },
          { label: 'Convert Note', disabled, run: () => convertNotes(editor, 'selection') },
        ],
      },
    ];
  }
  return [
    ...(isBuiltIn(instanceIn(editor), 'usual-office.comments')
      ? [
          {
            label: 'New Comment',
            disabled,
            icon: 'review:comment',
            shortcut: COMMENT_KEYS,
            run: () => insertComment(editor),
          },
        ]
      : []),
    {
      label: 'New Note',
      disabled,
      icon: 'review:new-note',
      run: () => editNote(editor),
    },
  ];
}

/** Show Changes on the selected range: the built-in changes' (extensions/builtIns.ts), none
 * while a host replaces them. */
export function changesItems(editor: Editor): MenuEntry[] {
  if (!isBuiltIn(instanceIn(editor), 'usual-office.changes')) return [];
  return [
    {
      label: 'Show Changes',
      icon: 'review:show-changes',
      run: () =>
        showChanges(editor, {
          scope: 'range',
          sheet: editor.sheet,
          range: rangeText(editor.selection.last),
        }),
    },
  ];
}
