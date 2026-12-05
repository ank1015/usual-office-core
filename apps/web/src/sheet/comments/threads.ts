// Comment threads, read from the workbook, and the request to write one (Insert comment, its
// given only the editor; `CommentCard` shows it.

import type { CommentThread, Workbook } from '@usual-office/core';

import type { Editor } from '../editor.tsx';

// The threads of the open sheet, read once per change for every pane that draws them.
let cached:
  { workbook: Workbook; sheet: string; version: number; threads: CommentThread[] } | undefined;

export function threadsOf(editor: Editor): CommentThread[] {
  const { workbook, sheet, version } = editor;
  if (
    cached === undefined ||
    cached.workbook !== workbook ||
    cached.sheet !== sheet ||
    cached.version !== version
  ) {
    cached = { workbook, sheet, version, threads: workbook.comments(sheet) };
  }
  return cached.threads;
}
