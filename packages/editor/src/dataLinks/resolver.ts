import type { DocRange, LinkReference } from '@usual-office/core';
import { toA1 } from '@usual-office/core/sheets';
import { docStateOf } from '../doc/docState.ts';
import { currentEditor, hostOf, shownEditors } from '../host.tsx';
import { databaseName, readFile, watchSaves } from '@usual-office/session/indexeddb';
import { exactAnchor, places, shown, type Place, type Query, type Resolution } from './sources.ts';
import { liveBook, liveSheet, onLiveSheets } from './live.ts';
import { parseRange, resolveSheet, sheetPlaces } from './sheetSources.ts';
import type { Request } from './resolver.worker.ts';

export interface LinkResolver {
  get(ref: LinkReference, consumer?: string): Promise<Resolution>;
  watch(ref: LinkReference, onChange: (r: Resolution) => void, consumer?: string): () => void;
  list(file: string): Promise<Place[]>;
  /**
   * A document's place, by ID or as a selection; a sheet's, by ID or as cells (`{ range }`); a
   * canvas element's (`{ frame, element }`, CANVAS-LINK-008), made or found by its open tab.
   */
  anchor(
    file: string,
    place: string | DocRange | { range: string } | CanvasPlace,
  ): Promise<LinkReference>;
}
export type CanvasPlace = { frame: string; element: string };
/** Makes or finds an element's anchor in a canvas tab open in this page: its id and name. */
export type CanvasAnchors = (place: CanvasPlace) => { id: string; name: string };
// Shared by every editor on the page: keyed by the canvas tab that answers.
const canvasAnchors = new Map<string, CanvasAnchors>();
/** A canvas tab open in this page answers `anchor` for its elements while it is open. */
export function setCanvasAnchors(tab: string, make: CanvasAnchors | undefined) {
  if (make) canvasAnchors.set(tab, make);
  else canvasAnchors.delete(tab);
}
// Shared by every editor on the page: one worker reads stored files for all of them.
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
    active.postMessage({ id, database: databaseName(), ...payload } satisfies Request, []);
  });
}
/**
 * The workbook of the editor showing the document `consumer`; else of the editor the person
 * works in (a command: Copy Link, a list of places); else of the sheets open in this page.
 */
function consumerBook(consumer?: string): string {
  const editors = shownEditors();
  const showing =
    consumer === undefined
      ? undefined
      : editors.find((editor) => docStateOf(editor).view().documentId === consumer);
  const editor = showing ?? currentEditor();
  return (
    hostOf(editor.root.current)?.route.book ??
    docStateOf(editor).view().workbook ??
    liveBook() ??
    ''
  );
}

export function localResolver(
  batch: (q: Query[]) => Promise<Resolution[]>,
  subscribe: typeof watchSaves,
  // The workbook of the document `consumer` (the editor it is open in), or of the editor the
  // person works in: links are followed within it.
  workbook: (consumer?: string) => string = consumerBook,
): LinkResolver {
  let queue: { query: Query; resolve: (r: Resolution) => void; reject: (e: unknown) => void }[] =
    [];
  // A sheet open in this page is read from its engine as it is now (LINK-RESOLVE-001).
  const live = (ref: LinkReference, consumer: string | undefined) =>
    ref.file === workbook(consumer) ? liveSheet(ref.file, ref.part) : undefined;
  const get: LinkResolver['get'] = (ref, consumer) =>
    new Promise((resolve, reject) => {
      const sheet = live(ref, consumer);
      if (sheet) {
        queueMicrotask(() => resolve(resolveSheet(sheet.live.workbook, sheet.tab, ref)));
        return;
      }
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
      queue.push({ query: { ref, consumer, book: workbook(consumer) }, resolve, reject });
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
      let soon: ReturnType<typeof setTimeout> | undefined;
      const later = () => {
        clearTimeout(soon);
        soon = setTimeout(update);
      };
      // A sheet open in this page is followed in its engine, from when it opens until it closes.
      let stopLive: (() => void) | undefined;
      const follow = () => {
        stopLive?.();
        stopLive = live(ref, consumer)?.live.subscribe(later);
      };
      follow();
      // Saved: a sheet's save names the workbook's sheets record, not the sheet, so any save in
      // the workbook (or one that names no workbook) reads the reference again; only a changed
      // value is passed on.
      const stopSaves = subscribe((msg) => {
        if (workbook(consumer) !== ref.file) return;
        if (msg.file === ref.part || msg.book === undefined || msg.book === ref.file) later();
      });
      const stopSwitch = onLiveSheets(() => {
        follow();
        later();
      });
      update();
      return () => {
        generation++;
        clearTimeout(soon);
        stopLive?.();
        stopSaves();
        stopSwitch();
      };
    },
    list(file) {
      const sheet = liveSheet(workbook(), file);
      if (sheet) return Promise.resolve(sheetPlaces(sheet.live.workbook, sheet.tab));
      return request<Place[]>({ book: workbook(), file });
    },
    async anchor(file, place) {
      const book = workbook();
      if (typeof place === 'object' && 'element' in place) {
        const make = canvasAnchors.get(file);
        if (!make) throw new Error('Open the canvas to link to an element.');
        const made = make(place);
        const record = await readFile(file);
        if (record?.book !== book) throw new Error('missingFile');
        return {
          file: book,
          part: file,
          at: { anchor: made.id },
          shown: shown(record.name, made.name),
        };
      }
      const sheet = liveSheet(book, file);
      if (sheet || (typeof place === 'object' && 'range' in place)) {
        if (!sheet) throw new Error('missingFile');
        const { live: sheets, tab } = sheet;
        let id: string;
        if (typeof place === 'string') id = place;
        else if ('range' in place) {
          const range = parseRange(place.range);
          if (!range) throw new Error('missingAddress');
          // The Sheet Table or name the cells are exactly, or a new hidden name over them
          // (LINK-SHEET-001), made as an ordinary edit of the sheet.
          const existing = sheets.workbook.linkAnchorAt(tab.sheet, range);
          if (existing) id = existing;
          else {
            const name = sheets.workbook.sheets().find((s) => s.id === tab.sheet)?.name;
            if (name === undefined) throw new Error('missingAddress');
            id = crypto.randomUUID();
            const cells =
              "='" + name.replaceAll("'", "''") + "'!" + absolute(range.startRow, range.startCol);
            const refersTo =
              range.startRow === range.endRow && range.startCol === range.endCol
                ? cells
                : cells + ':' + absolute(range.endRow, range.endCol);
            const definition = {
              id,
              name: sheets.workbook.nextLinkName(),
              sheet: tab.sheet,
              refersTo,
            };
            if (!sheets.apply([{ type: 'setDefinedName', definition }]))
              throw new Error('The selection could not be named.');
          }
        } else throw new Error('missingAddress');
        const ref: LinkReference = { file: book, part: file, at: { anchor: id }, shown: '' };
        const resolved = resolveSheet(sheets.workbook, tab, ref);
        if (resolved.error || !resolved.shown) throw new Error('missingAddress');
        return { ...ref, shown: resolved.shown };
      }
      // Made from a command (Copy Link) in the editor the person works in.
      const view = docStateOf(currentEditor()).view();
      const body = view.documentId === file ? view.body : undefined;
      let id: string;
      let made: string | undefined;
      if (typeof place === 'string') id = place;
      else {
        if (!body) throw new Error('Open the source to bookmark a selection.');
        const existing = exactAnchor(view.index ?? body, place);
        if (existing) id = existing;
        else {
          id = crypto.randomUUID();
          made = nextRefName(body.doc.bookmarks ?? []);
          const bookmark = { id, name: made, range: place };
          if (
            view.mode === 'Viewing' ||
            !view.finder?.perform({
              selection: { anchor: place.from, focus: place.to },
              ops: [{ type: 'addBookmark', bookmark }],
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
          : made);
      if (!name) throw new Error('missingAddress');
      return { file: book, part: file, at: { anchor: id }, shown: shown(title, name) };
    },
  };
}
/**
 * A hidden anchor's name (LINK-ANCHOR-001): `_Ref1`, `_Ref2`, …, the smallest no bookmark of the
 * document has, as Word's names are without case. Its ID stays apart from it.
 */
export function nextRefName(bookmarks: readonly { name: string }[]) {
  const used = new Set(bookmarks.map((b) => b.name.toLowerCase()));
  let n = 1;
  while (used.has('_ref' + n)) n++;
  return '_Ref' + n;
}
function absolute(row: number, col: number) {
  return toA1(row, col).replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2');
}
export const resolver = localResolver((queries) => request<Resolution[]>({ queries }), watchSaves);
