// Shared IndexedDB v2 inspection helpers for Playwright acceptance & e2e tests.
// Reads the separated v2 object stores (`workbooks`, `tabs`, `checkpoints`, `chunks`, `assets`)
// and decodes binary checkpoints (`manifest` + `chunks`) via Node WASM so tests inspect the exact
// stored content without depending on v1's monolithic `documents` store.

import type { Page } from '@playwright/test';

import type { HistoryEntry, StoredDocument, TabRecord } from '../../apps/web/src/storage.ts';
import { Canvas } from '../../packages/core/src/canvas.ts';
import {
  Document,
  loadCanvasNode,
  loadDocsNode,
  loadSheetsNode,
  loadSlidesNode,
  Workbook,
} from '../../packages/core/src/node.ts';
import { Deck } from '../../packages/core/src/slides.ts';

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

const loaded = { document: false, sheets: false, canvas: false, slides: false };

function ensureEngine(engine: SerializedCheckpoint['engine']): void {
  if (loaded[engine]) return;
  if (engine === 'document') loadDocsNode();
  else if (engine === 'sheets') loadSheetsNode();
  else if (engine === 'canvas') loadCanvasNode();
  else loadSlidesNode();
  loaded[engine] = true;
}

export function decodeCheckpoint(cp: SerializedCheckpoint | undefined): string {
  if (!cp) return '';
  if (cp.json !== undefined) return cp.json;
  if (!cp.manifest) return '';
  ensureEngine(cp.engine);
  const manifest = new Uint8Array(cp.manifest);
  const chunks = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [key, data] of cp.chunks ?? []) chunks.set(key, new Uint8Array(data));
  if (cp.engine === 'document') {
    using doc = Document.fromCheckpoint(manifest, chunks);
    return doc.toJson();
  }
  if (cp.engine === 'sheets') {
    using wb = Workbook.fromCheckpoint(manifest, chunks);
    return wb.toJson();
  }
  if (cp.engine === 'slides') {
    using deck = Deck.fromCheckpoint(manifest, chunks);
    return deck.toJson({ assetData: false });
  }
  using canvas = Canvas.fromCheckpoint(manifest, chunks);
  return canvas.toJson({ assetData: false });
}

/** Reads and decodes a single checkpoint (`tabId` or `<book>/sheets`) from IndexedDB v2. */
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
  return raw ? decodeCheckpoint(raw) : undefined;
}

/** Reads a stored tab + its decoded checkpoint along with DB version and store names. */
export async function readStoredTab(
  page: Page,
  id: string,
): Promise<{
  version: number;
  stores: string[];
  file?: StoredDocument & { history: HistoryEntry[] };
}> {
  const raw = await page.evaluate(
    (key) =>
      new Promise<{
        version: number;
        stores: string[];
        tab?: TabRecord;
        cp?: SerializedCheckpoint;
      }>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const version = db.version;
          const stores = [...db.objectStoreNames];
          if (!db.objectStoreNames.contains('tabs')) {
            db.close();
            resolve({ version, stores });
            return;
          }
          const tx = db.transaction(['tabs', 'checkpoints', 'chunks'], 'readonly');
          const tabReq = tx.objectStore('tabs').get(key);
          const cpReq = tx.objectStore('checkpoints').get(key);
          const chunksReq = tx
            .objectStore('chunks')
            .index('by_owner')
            .getAll(IDBKeyRange.only(key));
          tx.addEventListener('complete', () => {
            db.close();
            const tab = tabReq.result as TabRecord | undefined;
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
            const serializedCp: SerializedCheckpoint | undefined = cp
              ? {
                  id: cp.id,
                  book: cp.book,
                  engine: cp.engine,
                  revision: cp.revision,
                  ...(cp.manifest && {
                    manifest: Array.from(cp.manifest),
                    chunks: (chunksReq.result as { key: string; data: Uint8Array }[]).map(
                      (c): [string, number[]] => [c.key, Array.from(c.data)],
                    ),
                  }),
                  ...(cp.json !== undefined && { json: cp.json }),
                  ...(cp.history && { history: cp.history }),
                  updatedAt: cp.updatedAt,
                }
              : undefined;
            resolve({
              version,
              stores,
              ...(tab && { tab }),
              ...(serializedCp && { cp: serializedCp }),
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
  if (!raw.tab) return { version: raw.version, stores: raw.stores };
  const file: StoredDocument & { history: HistoryEntry[] } = {
    ...raw.tab,
    content: raw.tab.sheet ? '' : decodeCheckpoint(raw.cp),
    history: raw.cp?.history ?? [],
    updatedAt: Math.max(raw.tab.updatedAt ?? 0, raw.cp?.updatedAt ?? 0),
  };
  return { version: raw.version, stores: raw.stores, file };
}

/** Reads all tab records and sheets checkpoints from IndexedDB v2 as `StoredDocument[]`. */
export async function readAllRecords(page: Page): Promise<StoredDocument[]> {
  const raw = await page.evaluate(
    () =>
      new Promise<{
        tabs: TabRecord[];
        cps: SerializedCheckpoint[];
        books: {
          id: string;
          deleted?: true;
          book?: { name: string };
          createdAt?: number;
          lastOpenedAt?: number;
        }[];
      }>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const tx = db.transaction(['workbooks', 'tabs', 'checkpoints', 'chunks'], 'readonly');
          const booksReq = tx.objectStore('workbooks').getAll();
          const tabsReq = tx.objectStore('tabs').getAll();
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
            const cps: SerializedCheckpoint[] = (
              cpsReq.result as {
                id: string;
                book: string;
                engine: 'document' | 'sheets' | 'canvas' | 'slides';
                revision: number;
                manifest?: Uint8Array;
                json?: string;
                history?: HistoryEntry[];
                updatedAt: number;
              }[]
            ).map((cp) => ({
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
            resolve({
              tabs: (tabsReq.result as TabRecord[]).filter((r) => typeof r.book === 'string'),
              cps,
              books: booksReq.result as {
                id: string;
                deleted?: true;
                book?: { name: string };
                createdAt?: number;
                lastOpenedAt?: number;
              }[],
            });
          });
          tx.addEventListener('abort', () => {
            db.close();
            reject(tx.error);
          });
        });
      }),
  );

  const cpById = new Map(raw.cps.map((cp) => [cp.id, cp]));
  const bookById = new Map(raw.books.map((b) => [b.id, b]));
  const out: StoredDocument[] = raw.tabs.map((tab) => {
    const cp = cpById.get(tab.id);
    return {
      ...tab,
      content: tab.sheet ? '' : decodeCheckpoint(cp),
      ...(cp?.history && { history: cp.history }),
      updatedAt: Math.max(tab.updatedAt ?? 0, cp?.updatedAt ?? 0),
    };
  });
  for (const cp of raw.cps) {
    if (cp.engine !== 'sheets') continue;
    const book = bookById.get(cp.book);
    out.push({
      id: cp.id,
      book: cp.book,
      bookName: book?.book?.name ?? '',
      name: '',
      tab: -1,
      kind: 'sheets',
      content: decodeCheckpoint(cp),
      createdAt: book?.createdAt ?? cp.updatedAt,
      updatedAt: cp.updatedAt,
      lastOpenedAt: book?.lastOpenedAt ?? cp.updatedAt,
      ...(cp.history && { history: cp.history }),
    });
  }
  return out;
}
