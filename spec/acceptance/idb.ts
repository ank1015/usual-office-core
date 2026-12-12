// IndexedDB inspection helpers for Playwright acceptance & e2e tests. Reads the stores of the
// device's database (v3: `workbooks`, `checkpoints`, `chunks`, `logs`, `versions`, `assets`) and
// decodes binary checkpoints (`manifest` + `chunks`) via Node WASM, so tests inspect the content
// as stored. A tab's name, kind and place come from its workbook's book; its content is the
// checkpoint its engine last folded.

import type { Page } from '@playwright/test';

import { Canvas } from '../../packages/core/src/canvas.ts';
import { load } from '../../packages/core/src/index.ts';
import { Document } from '../../packages/core/src/docs.ts';
import { Sheets } from '../../packages/core/src/sheets.ts';
import { Deck } from '../../packages/core/src/slides.ts';

/** One entry of a tab's Show Changes, as kept. */
export type HistoryEntry = {
  at: number;
  action: string;
  sheet?: string;
  range?: string;
  paragraph?: string;
  author?: string;
  count?: number;
};

/** A tab as stored, as the app's records were before the book kept its tabs: `kind` is `doc`
 * for a document; the grids are a record of kind `sheets` at `tab` -1. */
export type StoredDocument = {
  id: string;
  book: string;
  bookName: string;
  name: string;
  tab: number;
  kind?: 'doc' | 'sheet' | 'sheets' | 'canvas' | 'html' | 'slides';
  sheet?: string;
  color?: string | null;
  hidden?: boolean;
  group?: TabGroup | null;
  content: string;
  history?: HistoryEntry[];
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};

/** The group a tab is in. */
export type TabGroup = { id: string; name: string; color?: string; collapsed?: boolean };

type BookTab = {
  id: string;
  kind: string;
  name: string;
  part?: string;
  color?: string | null;
  hidden?: boolean;
  group?: TabGroup | null;
};
type BookRecord = {
  id: string;
  deleted?: true;
  book?: { name: string; tabs: BookTab[] };
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};

/** A workbook's tabs as `StoredDocument`s, each with its checkpoint (by ID) decoded. */
function tabsOf(book: BookRecord, cps: Map<string, SerializedCheckpoint>): StoredDocument[] {
  return (book.book?.tabs ?? []).map((t, tab) => {
    const cp = cps.get(t.id);
    return {
      id: t.id,
      book: book.id,
      bookName: book.book?.name ?? '',
      name: t.name,
      tab,
      kind: (t.kind === 'document' ? 'doc' : t.kind) as NonNullable<StoredDocument['kind']>,
      ...(t.part && { sheet: t.part }),
      ...(t.color !== undefined && { color: t.color }),
      ...(t.hidden && { hidden: true }),
      ...(t.group !== undefined && { group: t.group }),
      content: t.kind === 'sheet' ? '' : decodeCheckpoint(cp),
      ...(cp?.history && { history: cp.history }),
      createdAt: book.createdAt,
      // The tab's own: when its content was last folded.
      updatedAt: cp?.updatedAt ?? book.createdAt,
      lastOpenedAt: book.lastOpenedAt,
    };
  });
}

export type SerializedCheckpoint = {
  id: string;
  book: string;
  engine: 'document' | 'sheets' | 'canvas' | 'slides';
  revision: number;
  manifest?: number[];
  chunks?: [string, number[]][];
  json?: string;
  history?: HistoryEntry[];
  updatedAt: number;
};

/** The content engines a checkpoint is decoded with: `decodeCheckpoint` needs them loaded. */
const loadEngines = () => load({ engines: ['docs', 'sheets', 'canvas', 'slides'] });

export function decodeCheckpoint(cp: SerializedCheckpoint | undefined): string {
  if (!cp) return '';
  if (cp.json !== undefined) return cp.json;
  if (!cp.manifest) return '';
  const manifest = new Uint8Array(cp.manifest);
  const chunks = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [key, data] of cp.chunks ?? []) chunks.set(key, new Uint8Array(data));
  if (cp.engine === 'document') {
    using doc = Document.fromCheckpoint(manifest, chunks);
    return doc.toJson();
  }
  if (cp.engine === 'sheets') {
    using wb = Sheets.fromCheckpoint(manifest, chunks);
    return wb.toJson();
  }
  if (cp.engine === 'slides') {
    using deck = Deck.fromCheckpoint(manifest, chunks);
    return deck.toJson({ assetData: false });
  }
  using canvas = Canvas.fromCheckpoint(manifest, chunks);
  return canvas.toJson({ assetData: false });
}

/** Reads and decodes a single checkpoint (`tabId` or `<book>/sheets`). */
export async function readStoredContent(page: Page, id: string): Promise<string | undefined> {
  const raw = await page.evaluate(
    (key) =>
      new Promise<SerializedCheckpoint | undefined>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const tx = db.transaction(['checkpoints', 'chunks'], 'readonly');
          const cpReq = tx.objectStore('checkpoints').get(key);
          const chunksReq = tx
            .objectStore('chunks')
            .index('by_owner')
            .getAll(IDBKeyRange.only(key));
          tx.addEventListener('complete', () => {
            db.close();
            const cp = cpReq.result as
              | {
                  id: string;
                  book: string;
                  engine: 'document' | 'sheets' | 'canvas' | 'slides';
                  revision: number;
                  manifest?: Uint8Array;
                  json?: string;
                  history?: HistoryEntry[];
                  updatedAt: number;
                }
              | undefined;
            if (!cp) {
              resolve(undefined);
              return;
            }
            const chunks = (chunksReq.result as { key: string; data: Uint8Array }[]).map(
              (c): [string, number[]] => [c.key, Array.from(c.data)],
            );
            resolve({
              id: cp.id,
              book: cp.book,
              engine: cp.engine,
              revision: cp.revision,
              ...(cp.manifest && { manifest: Array.from(cp.manifest), chunks }),
              ...(cp.json !== undefined && { json: cp.json }),
              ...(cp.history && { history: cp.history }),
              updatedAt: cp.updatedAt,
            });
          });
          tx.addEventListener('abort', () => {
            db.close();
            reject(tx.error);
          });
        });
      }),
    id,
  );
  if (!raw) return undefined;
  await loadEngines();
  return decodeCheckpoint(raw);
}

/** Every workbook record, checkpoint and chunk, read in the page. */
function readAll(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{
        version: number;
        stores: string[];
        books: BookRecord[];
        cps: SerializedCheckpoint[];
      }>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const version = db.version;
          const stores = [...db.objectStoreNames].toSorted();
          if (!db.objectStoreNames.contains('workbooks')) {
            db.close();
            resolve({ version, stores, books: [], cps: [] });
            return;
          }
          const tx = db.transaction(['workbooks', 'checkpoints', 'chunks'], 'readonly');
          const booksReq = tx.objectStore('workbooks').getAll();
          const cpsReq = tx.objectStore('checkpoints').getAll();
          const chunksReq = tx.objectStore('chunks').getAll();
          tx.addEventListener('complete', () => {
            db.close();
            const byOwner = new Map<string, [string, number[]][]>();
            for (const c of chunksReq.result as {
              owner: string;
              key: string;
              data: Uint8Array;
            }[]) {
              const list = byOwner.get(c.owner) ?? [];
              list.push([c.key, Array.from(c.data)]);
              byOwner.set(c.owner, list);
            }
            const cps = (
              cpsReq.result as (Omit<SerializedCheckpoint, 'manifest' | 'chunks'> & {
                manifest?: Uint8Array;
              })[]
            ).map((cp): SerializedCheckpoint => ({
              id: cp.id,
              book: cp.book,
              engine: cp.engine,
              revision: cp.revision,
              ...(cp.manifest && {
                manifest: Array.from(cp.manifest),
                chunks: byOwner.get(cp.id) ?? [],
              }),
              ...(cp.json !== undefined && { json: cp.json }),
              ...(cp.history && { history: cp.history }),
              updatedAt: cp.updatedAt,
            }));
            resolve({ version, stores, books: booksReq.result as BookRecord[], cps });
          });
          tx.addEventListener('abort', () => {
            db.close();
            reject(tx.error);
          });
        });
      }),
  );
}

/** Reads a stored tab with its decoded checkpoint, and the database's version and stores. */
export async function readStoredTab(
  page: Page,
  id: string,
): Promise<{
  version: number;
  stores: string[];
  file?: StoredDocument & { history: HistoryEntry[] };
}> {
  const raw = await readAll(page);
  const book = raw.books.find((b) => !b.deleted && b.book?.tabs.some((t) => t.id === id));
  if (!book) return { version: raw.version, stores: raw.stores };
  await loadEngines();
  const tab = tabsOf(book, new Map(raw.cps.map((cp) => [cp.id, cp]))).find((t) => t.id === id);
  return {
    version: raw.version,
    stores: raw.stores,
    ...(tab && { file: { ...tab, history: tab.history ?? [] } }),
  };
}

/** Reads every workbook's tabs, and each workbook's grids as a record of kind `sheets`. */
export async function readAllRecords(page: Page): Promise<StoredDocument[]> {
  const raw = await readAll(page);
  await loadEngines();
  const cps = new Map(raw.cps.map((cp) => [cp.id, cp]));
  const out: StoredDocument[] = [];
  for (const book of raw.books) {
    if (book.deleted || !book.book) continue;
    out.push(...tabsOf(book, cps));
    const grids = cps.get(`${book.id}/sheets`);
    if (grids)
      out.push({
        id: grids.id,
        book: book.id,
        bookName: book.book.name,
        name: '',
        tab: -1,
        kind: 'sheets',
        content: decodeCheckpoint(grids),
        createdAt: book.createdAt,
        updatedAt: grids.updatedAt,
        lastOpenedAt: book.lastOpenedAt,
        ...(grids.history && { history: grids.history }),
      });
  }
  return out;
}
