// Workbooks kept in this Worker's memory, for tests and local runs (`WORKBOOKS=memory`), in place
// of the workbooks' Durable Objects: one order of changes per file, applied by the engine, all or
// none, as a room applies them. Lost when the isolate goes, and never in a deploy.

import { CoreError, type Envelope, Workbook } from '@usual-office/core';

import { MAX_CHANGE_BYTES } from '../rooms/limits.ts';
import { MAX_SINCE, type WorkbookStore } from './access.ts';

type Book = { workbook: Workbook; seq: number; placed: Envelope[] };

const books = new Map<string, Book>();

function bookOf(file: string) {
  let book = books.get(file);
  if (book === undefined) {
    // A file made before this isolate (another test's run, a restarted `wrangler dev`): new.
    book = { workbook: Workbook.create(), seq: 0, placed: [] };
    books.set(file, book);
  }
  return book;
}

export const memoryStore: WorkbookStore = {
  create(file, content) {
    books.get(file)?.workbook.free();
    const workbook = content === undefined ? Workbook.create() : Workbook.fromJson(content);
    books.set(file, { workbook, seq: 0, placed: [] });
    return Promise.resolve();
  },
  tabs(file) {
    return Promise.resolve(
      bookOf(file)
        .workbook.sheets()
        .map((tab) => ({ name: tab.name, kind: tab.kind === 'html' ? 'page' : tab.kind })),
    );
  },
  read(file, look) {
    const book = bookOf(file);
    return Promise.resolve(look(book.workbook, book.seq));
  },
  since(file, version) {
    return Promise.resolve(bookOf(file).placed.slice(version, version + MAX_SINCE));
  },
  submit(file, envelope, base) {
    const book = bookOf(file);
    const placed = book.placed.findIndex((past) => past.id === envelope.id);
    if (placed !== -1) return Promise.resolve({ placed: true, seq: placed + 1 });
    if (base !== book.seq) {
      return Promise.resolve({ placed: false, code: 'stale', message: 'The file has changed.' });
    }
    // As a room refuses it.
    if (new TextEncoder().encode(JSON.stringify(envelope)).length > MAX_CHANGE_BYTES) {
      return Promise.resolve({
        placed: false,
        code: 'change_too_large',
        message: 'This change is too large.',
      });
    }
    try {
      book.workbook.applyEnvelope(envelope);
    } catch (error) {
      if (error instanceof CoreError) {
        return Promise.resolve({ placed: false, code: error.code, message: error.message });
      }
      throw error;
    }
    book.seq += 1;
    book.placed.push(envelope);
    return Promise.resolve({ placed: true, seq: book.seq });
  },
  // No device has a workbook of memory open: there is no one to tell.
  presence: () => Promise.resolve(),
};

/** The changes placed in a file's order, for tests to see who they were credited to. */
export function placedChanges(file: string): Envelope[] {
  return books.get(file)?.placed ?? [];
}
