import type { DocRange } from '@usual-office/core/docs';
import type { LinkReference } from '@usual-office/core/links';
import { toA1 } from '@usual-office/core/sheets';
import { docStateOf } from '../doc/docState.ts';
import type { Session } from '@usual-office/session';
import { currentEditor, shownEditors } from '../host.tsx';
import {
  exactAnchor,
  listPlaces,
  places,
  resolveBatch,
  sessionSources,
  shown,
  type Place,
  type Query,
  type Resolution,
  type Sources,
} from './sources.ts';
import { liveSheet, onLiveSheets } from './live.ts';
import { parseRange, resolveSheet, sheetPlaces } from './sheetSources.ts';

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
/**
 * The session of the editor showing the document `consumer`; else of the editor the person
 * works in (a command: Copy Link, a list of places). Links are followed within its workbook.
 */
function consumerSession(consumer?: string): Session | undefined {
  const editors = shownEditors();
  const showing =
    consumer === undefined
      ? undefined
      : editors.find((editor) => docStateOf(editor).view().documentId === consumer);
  return (showing ?? currentEditor()).session;
}

/** Where the resolver reads: a workbook's sources, and how to follow its changes. */
export type ResolverWorkbook = {
  id: string;
  sources(): Sources;
  /** Calls `listener` on each change to the workbook, its own or another copy's. */
  onChange(listener: () => void): () => void;
};

const sessionWorkbook = (session: Session): ResolverWorkbook => ({
  id: session.id,
  sources: () => sessionSources(session),
  onChange: (listener) => session.on('change', listener),
});

export function localResolver(
  // The workbook of the document `consumer` (the editor it is open in), or of the editor the
  // person works in: links are followed within it. None outside an editor with a session.
  workbookOf: (consumer?: string) => ResolverWorkbook | undefined = (consumer) => {
    const session = consumerSession(consumer);
    return session && sessionWorkbook(session);
  },
  batch: (q: Query[], sources: Sources) => Promise<Resolution[]> = resolveBatch,
): LinkResolver {
  const workbook = (consumer?: string) => workbookOf(consumer)?.id ?? '';
  // Queued per workbook: one batch reads each workbook's sources once.
  let queue: {
    query: Query;
    from: ResolverWorkbook | undefined;
    resolve: (r: Resolution) => void;
    reject: (e: unknown) => void;
  }[] = [];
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
          const all = queue;
          queue = [];
          const byBook = Map.groupBy(all, (r) => r.from);
          for (const [from, requests] of byBook) {
            if (!from) {
              for (const r of requests) r.resolve({ error: 'missingFile' });
              continue;
            }
            void batch(
              requests.map((r) => r.query),
              from.sources(),
            ).then(
              (results) =>
                requests.forEach((r, i) => {
                  const result = results[i];
                  if (result) r.resolve(result);
                  else r.reject(new Error('Missing resolver result'));
                }),
              (e) => requests.forEach((r) => r.reject(e)),
            );
          }
        }, 0);
      const from = workbookOf(consumer);
      queue.push({ query: { ref, consumer, book: from?.id ?? '' }, from, resolve, reject });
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
      // Any change to the workbook reads the reference again; only a changed value is passed on.
      const from = workbookOf(consumer);
      const stopSaves = from && from.id === ref.file ? from.onChange(later) : () => undefined;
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
      const from = workbookOf();
      return from ? listPlaces(from.sources(), file) : Promise.resolve([]);
    },
    async anchor(file, place) {
      const book = workbook();
      if (typeof place === 'object' && 'element' in place) {
        const make = canvasAnchors.get(file);
        if (!make) throw new Error('Open the canvas to link to an element.');
        const made = make(place);
        const tab = workbookOf()
          ?.sources()
          .tabs()
          .find((t) => t.id === file);
        if (!tab) throw new Error('missingFile');
        return {
          file: book,
          part: file,
          at: { anchor: made.id },
          shown: shown(tab.name, made.name),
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
      const tab = body
        ? undefined
        : workbookOf()
            ?.sources()
            .tabs()
            .find((t) => t.id === file);
      const title = body ? view.documentName : tab?.name;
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
export const resolver = localResolver();
