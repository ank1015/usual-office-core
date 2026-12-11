// Word interchange and import messages (DOCS-FILE-010, DOCS-FILE-011).

import { CoreError, snapshotFromDocx } from '@usual-office/core';
import { leftOutNote } from './docxNote.ts';
export { leftOutNote };

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function isDocx(name: string) {
  return name.toLowerCase().endsWith('.docx');
}

/** A file's name without `.docx`, as shown in the local file list. */
export function withoutDocx(name: string) {
  return (isDocx(name) ? name.slice(0, -5) : name).trim() || 'Document';
}

/**
 * Read a Word file into the native document format. `undefined` when
 * it is not a Word file the engine reads.
 */
export function importDocx(
  bytes: Uint8Array,
): { content: string; note: string | undefined } | undefined {
  let read;
  try {
    read = snapshotFromDocx(bytes);
  } catch (error) {
    if (error instanceof CoreError && error.code === 'invalid_docx') return undefined;
    throw error;
  }
  return { content: read.content, note: leftOutNote(read.leftOut) };
}
