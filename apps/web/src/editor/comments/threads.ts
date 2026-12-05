// Comment threads, read from the model, and the request to write one (Insert comment, its
// given only the editor; `CommentCard` shows it.

import type { CommentThread, Document as LocalDocument } from '@usual-office/core';

import type { Editor } from '../editor.tsx';

// The threads of the open documentId, read once per change for every pane that draws them.
let cached:
  | { model: LocalDocument; documentId: string; version: number; threads: CommentThread[] }
  | undefined;

export function threadsOf(editor: Editor): CommentThread[] {
  const { model, documentId, version } = editor;
  if (
    cached === undefined ||
    cached.model !== model ||
    cached.documentId !== documentId ||
    cached.version !== version
  ) {
    cached = { model, documentId, version, threads: model.comments() };
  }
  return cached.threads;
}
