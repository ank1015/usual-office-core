// Comment threads, read from the model, and the request to write one (Insert comment, its
// given only the editor; `CommentCard` shows it.

import type { CommentThread } from '@usual-office/core/docs';

import type { Editor } from '../editor.tsx';

export function threadsOf(editor: Editor): CommentThread[] {
  return editor.model.editorView().comments;
}
