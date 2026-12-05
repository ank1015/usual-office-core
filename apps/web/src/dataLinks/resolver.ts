import type { DocRange, LinkReference } from '@usual-office/core';
import { docView } from '../doc/docState.ts';
import { readFile, watchSaves } from '../storage.ts';
import { exactAnchor, places, shown, type Place, type Query, type Resolution } from './sources.ts';
import type { Request } from './resolver.worker.ts';

export interface LinkResolver {
  get(ref: LinkReference, consumer?: string): Promise<Resolution>;
  watch(ref: LinkReference, onChange: (r: Resolution) => void, consumer?: string): () => void;
  list(file: string): Promise<Place[]>;
  anchor(file: string, place: string | DocRange): Promise<LinkReference>;
}
let worker: Worker | undefined,
  serial = 0;
const pending = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void }>();
function request<T>(payload: { queries: Query[] } | { book: string; file: string }): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./resolver.worker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) p?.reject(new Error(data.error));
      else p?.resolve(data.result);
    });
    worker.addEventListener('error', (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message));
      pending.clear();
      worker?.terminate();
      worker = undefined;
    });
  }
  const active = worker;
  const id = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: (result) => resolve(result as T), reject });
    active.postMessage({ id, ...payload } satisfies Request, []);
  });
}
export function localResolver(
  batch: (q: Query[]) => Promise<Resolution[]>,
  subscribe: typeof watchSaves,
  workbook = () => docView().workbook ?? '',
): LinkResolver {
  let queue: { query: Query; resolve: (r: Resolution) => void; reject: (e: unknown) => void }[] =
    [];
  const get: LinkResolver['get'] = (ref, consumer) =>
    new Promise((resolve, reject) => {
      if (!queue.length)
        setTimeout(() => {
          const requests = queue;
          queue = [];
          void batch(requests.map((r) => r.query)).then(
            (results) =>
              requests.forEach((r, i) => {
                const result = results[i];
                if (result) r.resolve(result);
                else r.reject(new Error('Missing resolver result'));
              }),
            (e) => requests.forEach((r) => r.reject(e)),
          );
        }, 0);
      queue.push({ query: { ref, consumer, book: workbook() }, resolve, reject });
    });
  return {
    get,
    watch(ref, onChange, consumer) {
      let generation = 0,
        last = '';
      const update = () => {
        const n = ++generation;
        void get(ref, consumer).then(
          (result) => {
            const json = JSON.stringify(result);
            if (n === generation && last !== json) {
              last = json;
              onChange(result);
            }
          },
          () => {},
        );
      };
      const stop = subscribe((msg) => {
        if (msg.file === ref.part && workbook() === ref.file) update();
      });
      update();
      return () => {
        generation++;
        stop();
      };
    },
    list: (file) => request<Place[]>({ book: workbook(), file }),
    async anchor(file, place) {
      const book = workbook();
      const view = docView();
      const body = view.documentId === file ? view.body : undefined;
      let id: string;
      if (typeof place === 'string') id = place;
      else {
        if (!body) throw new Error('Open the source to bookmark a selection.');
        const existing = exactAnchor(view.index ?? body, place);
        if (existing) id = existing;
        else {
          id = crypto.randomUUID();
          const bookmark = { id, name: '_Ref' + id.replaceAll('-', ''), range: place };
          if (
            view.mode === 'Viewing' ||
            !view.finder?.perform({
              selection: { anchor: place.from, focus: place.to },
              ops: [{ type: 'setBookmarks', bookmarks: [...(body.doc.bookmarks ?? []), bookmark] }],
            })
          )
            throw new Error('The selection could not be bookmarked.');
        }
      }
      const record = body ? undefined : await readFile(file);
      const title = body ? view.documentName : record?.book === book ? record.name : undefined;
      if (title === undefined) throw new Error('missingFile');
      const location = (body ? places(view.finder?.current() ?? body) : await this.list(file)).find(
        (p) => p.id === id,
      );
      const name =
        location?.name ??
        (typeof place === 'string'
          ? body && (view.index ?? body).paragraph(id)
            ? id
            : undefined
          : '_Ref' + id.replaceAll('-', ''));
      if (!name) throw new Error('missingAddress');
      return { file: book, part: file, at: { anchor: id }, shown: shown(title, name) };
    },
  };
}
export const resolver = localResolver((queries) => request<Resolution[]>({ queries }), watchSaves);
