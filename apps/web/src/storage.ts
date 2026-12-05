// Where files are kept: in the browser, in IndexedDB. **This is the users' data**, and before
// there is a cloud copy nothing else has it. The database's shape is versioned like the
// engine's file (DB_VERSION and `upgrade`): a change to it needs an upgrade test for older data.
//
// A spreadsheet is kept as a saved copy of its file (`content`, holding its changes up to
// `seq`) and the changes made since, each an envelope (the `changes` store, since version 5).
// Opening it applies those to the copy; the copy is renewed now and then (the editor decides
// when), and the changes it then holds go. The envelopes are the users' data too: an operation,
// once shipped, must still be read.
//
// A spreadsheet also on a server (`server`) is kept the same way, its changes numbered as this
// browser numbers them: those up to `server.holds` are the server's order's, and those after,
// this device's own not placed yet. Its sync client (`sync/stored.ts`) keeps it (`saveSynced`).

import type { Envelope } from '@usual-office/core';

type Metadata = {
  id: string;
  name: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  updatedAt: number;
  /** Absent on older records; use updatedAt until the first write. */
  lastOpenedAt?: number;
  /** Orders opens that land in the same clock tick. */
  openSequence?: number;
};

/**
 * A spreadsheet: a saved copy of its file, as the engine writes it, holding its changes up to
 * `seq` (none before database version 5); the changes after it are kept beside it.
 */
export type SheetFile = Metadata & {
  kind: 'sheet';
  content: string;
  /** The number of the last change the copy holds. Absent: 0. */
  seq?: number;
  /** The number of the last change kept, in the copy or after it. Absent: `seq`. */
  lastSeq?: number;
  /**
   * Set when the file is also on the server (backed up, shared with this account, or opened by
   * a link): which file it is there. Optional, so that no database version is needed: records
   * without it are files only in this browser, and an older app ignores it.
   */
  server?: ServerLink;
};

/** A spreadsheet's file on the server (apps/server), and what this device may do with it. */
export type ServerLink = {
  id: string;
  role: 'owner' | 'edit' | 'view';
  /** The change of the server's order its saved copy was taken at. */
  seq: number;
  /**
   * This browser's changes (`lastSeq`) the server's copy at `seq` already holds: a backup
   * uploads the saved copy and its changes, so those are not to be sent again; the ones after
   * are this device's own, still to send. Absent: none.
   */
  holds?: number;
  /**
   * Of the changes up to `holds`, how many the order placed after `seq` (as the sync client
   * keeps them: `saveSynced`), rather than being held by the server's copy at `seq`. The device's
   * confirmed copy is then at `seq` + `placed`. Absent: 0.
   */
  placed?: number;
};
/** The original uploaded file. */
export type UploadFile = Metadata & { kind: 'upload'; content: File };
export type FileRecord = SheetFile | UploadFile;

/** A spreadsheet's earlier state, kept for its Version History (since database version 4). */
export type VersionRecord = {
  id: string;
  fileId: string;
  /** When it was kept, in milliseconds since the epoch. */
  at: number;
  /** The workbook's file, as the engine wrote it then. */
  content: string;
};

/** What Version History lists of a version: all but its content. */
export type VersionInfo = { id: string; at: number; size: number };

/** A change to a spreadsheet after its saved copy (since database version 5). */
export type ChangeRecord = { fileId: string; seq: number; envelope: Envelope };

/** A spreadsheet as opened: its saved copy, and the changes to apply to it, in order. */
export type OpenedFile = { file: FileRecord; changes: Envelope[] };

const DB_NAME = 'usual-office';
const DB_VERSION = 5;
const FILES = 'files';
const OPEN_SEQUENCE = 'openSequence';
const VERSIONS = 'versions';
const CHANGES = 'changes';
const BY_FILE = 'fileId';
const RECENT_STORES = [FILES, OPEN_SEQUENCE];

/**
 * How many versions a file keeps, and how much of their content: past either, the oldest go,
 * so that the storage the browser gives the app is not used up by history.
 */
export const MAX_VERSIONS = 50;
export const MAX_VERSION_BYTES = 20 * 1024 * 1024;

let opening: Promise<IDBDatabase> | undefined;
let upgradeBlocked = false;
const upgradeListeners = new Set<() => void>();

export function isUpgradeBlocked(): boolean {
  return upgradeBlocked;
}

export function subscribeToUpgrade(listener: () => void): () => void {
  upgradeListeners.add(listener);
  return () => upgradeListeners.delete(listener);
}

function setUpgradeBlocked(blocked: boolean) {
  if (upgradeBlocked === blocked) return;
  upgradeBlocked = blocked;
  for (const listener of upgradeListeners) listener();
}

function upgrade(db: IDBDatabase, from: number): void {
  if (from < 1) db.createObjectStore(FILES, { keyPath: 'id' });
  // V1 spreadsheets and V2 spreadsheets/uploads stay in place. Records without
  // lastOpenedAt or an open sequence are readable without rewriting their content.
  if (from < 3) db.createObjectStore(OPEN_SEQUENCE, { autoIncrement: true });
  // V4 adds a file's versions beside it; the files themselves are unchanged.
  if (from < 4) db.createObjectStore(VERSIONS, { keyPath: 'id' }).createIndex(BY_FILE, BY_FILE);
  // V5 keeps a spreadsheet's changes after its saved copy: a file of v4 is a copy with none.
  if (from < 5) db.createObjectStore(CHANGES, { keyPath: ['fileId', 'seq'] });
}

/** A file's changes after `seq`, as a key range of the changes store. */
const after = (fileId: string, seq: number) =>
  IDBKeyRange.bound([fileId, seq], [fileId, Infinity], true, false);

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.addEventListener('upgradeneeded', (event) => upgrade(request.result, event.oldVersion));
    // Keep this request pending so closing the other tab lets it finish without a retry.
    request.addEventListener('blocked', () => setUpgradeBlocked(true));
    request.addEventListener('success', () => {
      const db = request.result;
      db.addEventListener('versionchange', () => {
        db.close();
        opening = undefined;
      });
      setUpgradeBlocked(false);
      resolve(db);
    });
    request.addEventListener('error', () => {
      opening = undefined;
      setUpgradeBlocked(false);
      reject(request.error);
    });
  });
  return opening;
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => () => T,
  stores = [FILES],
) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const result = fn(tx);
    tx.addEventListener('complete', () => resolve(result()));
    tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
  });
}

export function lastOpened(file: FileRecord): number {
  return file.lastOpenedAt ?? file.updatedAt;
}

export function listFiles(): Promise<FileRecord[]> {
  return run('readonly', (tx) => {
    const request = tx.objectStore(FILES).getAll();
    return () => request.result;
  });
}

function found<T>(file: T | undefined): T {
  if (file === undefined) throw new Error('There is no such file.');
  return file;
}

/** Read and write in one transaction so another tab's save cannot be lost. */
function changeFile<T>(
  id: string,
  change: (file: FileRecord, tx: IDBTransaction) => T,
  stores?: string[],
) {
  return run(
    'readwrite',
    (tx) => {
      let result: T | undefined;
      const request: IDBRequest<FileRecord | undefined> = tx.objectStore(FILES).get(id);
      request.addEventListener('success', () => {
        if (request.result !== undefined) result = change(request.result, tx);
      });
      return () => result;
    },
    stores,
  );
}

export async function updateFile(id: string, changes: { name: string }): Promise<FileRecord> {
  return found(
    await changeFile(id, (current, tx) => {
      current.lastOpenedAt ??= current.updatedAt;
      current.updatedAt = Date.now();
      current.name = changes.name;
      tx.objectStore(FILES).put(current);
      return current;
    }),
  );
}

/** The changes a spreadsheet's copy does not hold, in order, read in the transaction. */
function changesOf(tx: IDBTransaction, file: SheetFile, read: (changes: Envelope[]) => void) {
  const request: IDBRequest<ChangeRecord[]> = tx
    .objectStore(CHANGES)
    .getAll(after(file.id, file.seq ?? 0));
  request.addEventListener('success', () => read(request.result.map((c) => c.envelope)));
}

/**
 * Keeps changes made to a spreadsheet, after the others, in one transaction: all or none.
 * With `copy`, the file's saved copy is renewed too: its `content` holds the first `holds` of
 * the changes (and all before them), which are then not kept apart. The file is marked
 * changed.
 */
export async function saveChanges(
  id: string,
  changes: readonly Envelope[],
  copy?: { content: string; holds: number },
): Promise<void> {
  const result = await changeFile(
    id,
    (current, tx) => {
      if (current.kind !== 'sheet') return 'not a spreadsheet' as const;
      const last = current.lastSeq ?? current.seq ?? 0;
      const store = tx.objectStore(CHANGES);
      for (const [i, envelope] of changes.entries()) {
        if (copy === undefined || i >= copy.holds) {
          store.add({ fileId: id, seq: last + i + 1, envelope } satisfies ChangeRecord);
        }
      }
      if (copy !== undefined) {
        current.content = copy.content;
        current.seq = last + copy.holds;
        store.delete(IDBKeyRange.bound([id, -Infinity], [id, current.seq]));
      }
      current.lastSeq = last + changes.length;
      current.lastOpenedAt ??= current.updatedAt;
      current.updatedAt = Date.now();
      tx.objectStore(FILES).put(current);
      return 'saved' as const;
    },
    [FILES, CHANGES],
  );
  if (result === 'not a spreadsheet') throw new Error('Only spreadsheets can be edited.');
  found(result);
}

/**
 * Keeps what a spreadsheet on a server has, as its device has it, in one transaction: the
 * changes the order `placed` after those kept (they go after the server's changes kept, before
 * the device's own), and the device's `pending` changes, which replace those kept. With `copy`,
 * the saved copy is renewed: the workbook at the order's `copy.seq`, holding every change of the
 * order's kept, which then go.
 */
export async function saveSynced(
  id: string,
  update: {
    placed: readonly Envelope[];
    pending: readonly Envelope[];
    copy?: { content: string; seq: number };
  },
): Promise<void> {
  const result = await changeFile(
    id,
    (current, tx) => {
      const link = current.kind === 'sheet' ? current.server : undefined;
      if (current.kind !== 'sheet' || link === undefined) return 'not synced' as const;
      const store = tx.objectStore(CHANGES);
      let order = Math.max(link.holds ?? 0, current.seq ?? 0);
      // The pending changes are written again, after what the order placed.
      store.delete(IDBKeyRange.bound([id, order], [id, Infinity], true));
      for (const envelope of update.placed) {
        order += 1;
        store.put({ fileId: id, seq: order, envelope } satisfies ChangeRecord);
      }
      let placed = (link.placed ?? 0) + update.placed.length;
      let seq = link.seq;
      if (update.copy !== undefined) {
        current.content = update.copy.content;
        current.seq = order;
        store.delete(IDBKeyRange.bound([id, -Infinity], [id, order]));
        seq = update.copy.seq;
        placed = 0;
      }
      let last = order;
      for (const envelope of update.pending) {
        last += 1;
        store.put({ fileId: id, seq: last, envelope } satisfies ChangeRecord);
      }
      current.lastSeq = last;
      current.server = { ...link, seq, holds: order, placed };
      current.lastOpenedAt ??= current.updatedAt;
      current.updatedAt = Date.now();
      tx.objectStore(FILES).put(current);
      return 'saved' as const;
    },
    [FILES, CHANGES],
  );
  if (result === 'not synced') throw new Error('Only a spreadsheet on a server is kept so.');
  found(result);
}

/** A file and, for a spreadsheet, the changes after its saved copy, in one transaction. */
export async function readSheet(id: string): Promise<OpenedFile> {
  return found(
    await run(
      'readonly',
      (tx) => {
        let opened: OpenedFile | undefined;
        const request: IDBRequest<FileRecord | undefined> = tx.objectStore(FILES).get(id);
        request.addEventListener('success', () => {
          const file = request.result;
          if (file?.kind === 'sheet')
            changesOf(tx, file, (changes) => (opened = { file, changes }));
          else if (file !== undefined) opened = { file, changes: [] };
        });
        return () => opened;
      },
      [FILES, CHANGES],
    ),
  );
}

// Generate the tie-breaker in the same transaction as the file write, across tabs. Deleting
// the generated entry leaves the store empty without resetting its key generator.
function writeOpened(tx: IDBTransaction, file: FileRecord, isNew: boolean) {
  const sequence = tx.objectStore(OPEN_SEQUENCE);
  const key = sequence.add(0);
  key.addEventListener('success', () => {
    if (typeof key.result !== 'number') throw new Error('Expected an auto-incremented key');
    sequence.delete(key.result);
    file.lastOpenedAt = Date.now();
    file.openSequence = key.result;
    const files = tx.objectStore(FILES);
    if (isNew) files.add(file);
    else files.put(file);
  });
}

/** Opens a file: marks it opened, and reads its changes, in one transaction. */
export async function openFile(id: string): Promise<OpenedFile | undefined> {
  let changes: Envelope[] = [];
  const opened = await changeFile(
    id,
    (file, tx) => {
      writeOpened(tx, file, false);
      if (file.kind === 'sheet') changesOf(tx, file, (read) => (changes = read));
      return file;
    },
    [...RECENT_STORES, CHANGES],
  );
  return opened === undefined ? undefined : { file: opened, changes };
}

/** Marks a spreadsheet as being on the server, as `server`. */
export async function markServerFile(id: string, server: ServerLink): Promise<SheetFile> {
  const marked = await changeFile(id, (current, tx) => {
    if (current.kind !== 'sheet') return undefined;
    current.server = server;
    tx.objectStore(FILES).put(current);
    return current;
  });
  return found(marked);
}

/**
 * Keeps a file of the server's on this device: a new spreadsheet, or the one already marked as
 * it, whose copy is then replaced (unless it has changes after its copy, which only a sync can
 * bring to the server: it is then kept as it is). Gives the spreadsheet kept.
 */
export async function keepServerCopy(
  server: ServerLink,
  name: string,
  content: string,
): Promise<SheetFile> {
  const kept = await run(
    'readwrite',
    (tx) => {
      let result: SheetFile | undefined;
      const files = tx.objectStore(FILES);
      const request: IDBRequest<FileRecord[]> = files.getAll();
      request.addEventListener('success', () => {
        const known = request.result.find(
          (file): file is SheetFile => file.kind === 'sheet' && file.server?.id === server.id,
        );
        const now = Date.now();
        if (known === undefined) {
          result = {
            id: crypto.randomUUID(),
            kind: 'sheet',
            name,
            content,
            createdAt: now,
            updatedAt: now,
            server,
          };
          writeOpened(tx, result, true);
          return;
        }
        result = known;
        if ((known.lastSeq ?? known.seq ?? 0) === (known.seq ?? 0)) {
          known.content = content;
          known.name = name;
          known.server = server;
          known.updatedAt = now;
        } else {
          // Changes after its copy (the device's, or the order's its sync client kept): kept
          // as they are, and what they are; its role may still have changed.
          known.server = { ...(known.server ?? server), role: server.role };
        }
        writeOpened(tx, known, false);
      });
      return () => result;
    },
    RECENT_STORES,
  );
  return found(kept);
}

export async function createSpreadsheet(
  content: string,
  name = 'Untitled workbook',
): Promise<SheetFile> {
  const now = Date.now();
  const file: SheetFile = {
    id: crypto.randomUUID(),
    kind: 'sheet',
    name,
    content,
    createdAt: now,
    updatedAt: now,
  };
  await addFiles([file]);
  return file;
}

export async function copyFile(id: string): Promise<FileRecord> {
  return found(
    await changeFile(
      id,
      (source, tx) => {
        const now = Date.now();
        const copy = {
          ...source,
          id: crypto.randomUUID(),
          name: `Copy of ${source.name}`,
          createdAt: now,
          updatedAt: now,
        };
        // A copy is this browser's only, not the server's file.
        if (copy.kind === 'sheet') delete copy.server;
        writeOpened(tx, copy, true);
        // A spreadsheet's changes after its copy are the copy's too.
        if (source.kind === 'sheet') {
          const changes = tx.objectStore(CHANGES);
          const request: IDBRequest<ChangeRecord[]> = changes.getAll(after(source.id, -Infinity));
          request.addEventListener('success', () => {
            for (const change of request.result) changes.add({ ...change, fileId: copy.id });
          });
        }
        return copy;
      },
      [...RECENT_STORES, CHANGES],
    ),
  );
}

/** Adds a new batch atomically, marking each file as opened. */
export async function addFiles(files: readonly FileRecord[]): Promise<void> {
  await run(
    'readwrite',
    (tx) => {
      for (const file of files) writeOpened(tx, file, true);
      return () => undefined;
    },
    RECENT_STORES,
  );
}

export async function deleteFile(id: string): Promise<void> {
  await run(
    'readwrite',
    (tx) => {
      tx.objectStore(FILES).delete(id);
      // Its versions and changes go with it, in the same transaction.
      const versions = tx.objectStore(VERSIONS);
      const keys = versions.index(BY_FILE).getAllKeys(id);
      keys.addEventListener('success', () => {
        for (const key of keys.result) versions.delete(key);
      });
      tx.objectStore(CHANGES).delete(IDBKeyRange.bound([id, -Infinity], [id, Infinity]));
      return () => undefined;
    },
    [FILES, VERSIONS, CHANGES],
  );
}

/** The size of a version's content, as stored: UTF-16, two bytes a character. */
const sizeOf = (content: string) => content.length * 2;

/** A file's versions, newest first, without their content. */
export function listVersions(fileId: string): Promise<VersionInfo[]> {
  return run(
    'readonly',
    (tx) => {
      const request: IDBRequest<VersionRecord[]> = tx
        .objectStore(VERSIONS)
        .index(BY_FILE)
        .getAll(fileId);
      return () =>
        request.result
          .map(({ id, at, content }) => ({ id, at, size: sizeOf(content) }))
          .toSorted((a, b) => b.at - a.at);
    },
    [VERSIONS],
  );
}

export async function readVersion(id: string): Promise<VersionRecord> {
  return found(
    await run(
      'readonly',
      (tx) => {
        const request: IDBRequest<VersionRecord | undefined> = tx.objectStore(VERSIONS).get(id);
        return () => request.result;
      },
      [VERSIONS],
    ),
  );
}

/**
 * Keeps a version of a file's content, unless it is the newest version's already; then drops
 * the oldest past `MAX_VERSIONS` and `MAX_VERSION_BYTES` (the newest is always kept). Returns
 * the version kept, or `undefined` when there was nothing new to keep.
 */
export function addVersion(
  fileId: string,
  content: string,
  at = Date.now(),
): Promise<VersionRecord | undefined> {
  return run(
    'readwrite',
    (tx) => {
      let added: VersionRecord | undefined;
      const versions = tx.objectStore(VERSIONS);
      const request: IDBRequest<VersionRecord[]> = versions.index(BY_FILE).getAll(fileId);
      request.addEventListener('success', () => {
        const kept = request.result.toSorted((a, b) => b.at - a.at);
        if (kept[0]?.content === content) return;
        added = { id: crypto.randomUUID(), fileId, at, content };
        versions.add(added);
        let bytes = sizeOf(content);
        let count = 1;
        for (const version of kept) {
          bytes += sizeOf(version.content);
          count++;
          if (count > MAX_VERSIONS || bytes > MAX_VERSION_BYTES) versions.delete(version.id);
        }
      });
      return () => added;
    },
    [VERSIONS],
  );
}

/**
 * Asks the browser not to clear the app's storage when space runs low. Without it, a browser
 * may delete the files of a site that is not used for a while.
 */
export async function keepStorage(): Promise<void> {
  await navigator.storage?.persist?.();
}
