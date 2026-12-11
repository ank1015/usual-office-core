import { useDatabase } from '@usual-office/session/indexeddb';

import { resolveBatch, listPlaces, type Query } from './sources.ts';
/** A request names the page's database: the worker reads the workbooks the page keeps. */
export type Request = { id: number; database: string } & (
  { queries: Query[] } | { book: string; file: string }
);
self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    useDatabase(data.database);
    const result =
      'file' in data ? await listPlaces(data.book, data.file) : await resolveBatch(data.queries);
    self.postMessage({ id: data.id, result }, { transfer: [] });
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e) }, { transfer: [] });
  }
});
