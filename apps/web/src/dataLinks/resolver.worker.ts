import { loadCore } from '@usual-office/core';
import { resolveBatch, listPlaces, type Query } from './sources.ts';
export type Request = { id: number; queries: Query[] } | { id: number; book: string; file: string };
self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    await loadCore();
    const result =
      'file' in data ? await listPlaces(data.book, data.file) : await resolveBatch(data.queries);
    self.postMessage({ id: data.id, result }, { transfer: [] });
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e) }, { transfer: [] });
  }
});
