// A backend kept in memory (spec/changes "The backend"): what the IndexedDB backend does,
// without a store. For tests, for a host that keeps workbooks itself, and as the smallest example
// of the interface. Its logs can also be followed, as a log elsewhere is (`withLocalCache`).

import { load } from '@usual-office/core';
import type {
  Accepted,
  BackendAssets,
  CanvasAsset,
  CommitResult,
  Content,
  RemoteBackend,
  Snapshot,
  TabSummary,
  Upstream,
  Version,
  WorkbookSummary,
} from '@usual-office/core/backend';
import { Book, type BookValue, type Change } from '@usual-office/core/book';

/** An engine's content as kept, at a revision. */
type Stored = { revision: number; json: string; assets?: CanvasAsset[]; history?: unknown[] };

type Kept = {
  summary: WorkbookSummary;
  /** The latest book: the content of `book` and the book parts of every change after it. */
  book: BookValue;
  /** Each engine's content (the book as `book`) and the revision it is at. */
  contents: Map<string, Stored>;
  /** The versions kept of each engine's content, newest first. */
  versions: Map<string, Version[]>;
  log: Accepted[];
  /** Every change ID the log accepted, kept when compacting drops the changes
   * (CHANGE-LOG-010). */
  ids: Set<string>;
  followers: Set<(accepted: readonly Accepted[]) => void>;
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Content as kept, at a revision. */
const stored = (revision: number, { json, assets, history }: Content): Stored => ({
  revision,
  json,
  ...(assets && { assets: structuredClone(assets) }),
  ...(history?.length && { history: structuredClone(history).slice(-HISTORY) }),
});

/** How many Show Changes entries a content keeps, and how many versions an engine's content. */
const HISTORY = 200;
const VERSIONS = 50;

/** A book's tabs as a list shows them. */
const tabsOf = (book: BookValue): TabSummary[] =>
  book.tabs.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    ...(t.part && { part: t.part }),
    ...(t.hidden && { hidden: true }),
  }));

/** The book after the book parts of `changes`; throws when one does not apply. */
async function applied(book: BookValue, changes: readonly Change[]): Promise<BookValue> {
  const parts = changes.flatMap((c) => c.parts.flatMap((p) => (p.kind === 'book' ? [p] : [])));
  if (!parts.length) return book;
  await load({ engines: ['book'] });
  using latest = Book.from(book);
  for (const part of parts) latest.apply(part.ops);
  return latest.value;
}

/** Keeps a version of an engine's content, unless it is the newest's; answers the versions. */
function keepVersion(k: Kept, of: string, content: { json: string; assets?: CanvasAsset[] }) {
  const versions = k.versions.get(of) ?? [];
  if (versions[0]?.json !== content.json) {
    versions.unshift({
      id: crypto.randomUUID(),
      at: Math.max(Date.now(), (versions[0]?.at ?? 0) + 1),
      json: content.json,
      ...(content.assets?.length && { assets: structuredClone(content.assets) }),
    });
    versions.splice(VERSIONS);
    k.versions.set(of, versions);
  }
  return structuredClone(versions);
}

/** The changes after a revision, while the log still has them all. */
function after(k: Kept, revision: number): Accepted[] | undefined {
  return revision + 1 < (k.log[0]?.revision ?? k.summary.revision + 1)
    ? undefined
    : structuredClone(k.log.filter((a) => a.revision > revision));
}

export class MemoryBackend implements RemoteBackend {
  #books = new Map<string, Kept>();
  /** Each workbook's asset bytes, by asset ID: kept for a workbook not created or seeded yet
   * too, as a device sends them before it seeds the workbook. */
  #assets = new Map<string, Map<string, Uint8Array>>();
  #watchers = new Set<() => void>();

  #kept(id: string): Kept {
    const kept = this.#books.get(id);
    if (!kept) throw new Error(`No workbook ${id}.`);
    return kept;
  }

  /** Tells the watchers that the list may have changed. */
  #changed(): void {
    for (const watcher of this.#watchers) watcher();
  }

  /** A workbook as `list` shows it, its name and tabs the latest book's. */
  #summary(k: Kept): WorkbookSummary {
    return { ...k.summary, name: k.book.name, tabs: tabsOf(k.book) };
  }

  async list(): Promise<WorkbookSummary[]> {
    return [...this.#books.values()].map((k) => this.#summary(k));
  }

  async create(book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    const at = Date.now();
    const summary = { id: book.id, name: book.name, revision: 0, createdAt: at, updatedAt: at };
    const kept: Kept['contents'] = new Map([['book', { revision: 0, json: JSON.stringify(book) }]]);
    for (const content of contents) kept.set(content.of, stored(0, content));
    const k: Kept = {
      summary,
      book: structuredClone(book),
      contents: kept,
      versions: new Map(),
      log: [],
      ids: new Set(),
      followers: new Set(),
    };
    this.#books.set(book.id, k);
    this.#changed();
    return this.#summary(k);
  }

  async delete(id: string): Promise<void> {
    this.#assets.delete(id);
    if (this.#books.delete(id)) this.#changed();
  }

  async opened(id: string, tab?: string): Promise<void> {
    const k = this.#books.get(id);
    if (!k) return;
    k.summary.openedAt = Date.now();
    if (tab !== undefined) k.summary.lastTab = tab;
    this.#changed();
  }

  watch(listener: () => void): () => void {
    this.#watchers.add(listener);
    return () => {
      this.#watchers.delete(listener);
    };
  }

  /** The length of its engines' content JSON. */
  async size(id: string): Promise<number> {
    const k = this.#books.get(id);
    return k ? [...k.contents.values()].reduce((sum, c) => sum + c.json.length, 0) : 0;
  }

  /** The revision changes are kept after: every engine's content is at it or later. */
  #folded(k: Kept): number {
    return Math.min(...[...k.contents.values()].map((c) => c.revision));
  }

  /** Drops the changes every engine's content has folded in (CHANGE-LOG-006). */
  compact(id: string): void {
    const k = this.#kept(id);
    const folded = this.#folded(k);
    k.log = k.log.filter((a) => a.revision > folded);
  }

  open(id: string): Upstream {
    const kept = () => this.#kept(id);
    const books = this.#books;
    const changed = () => this.#changed();
    const bytesOf = () => {
      let held = this.#assets.get(id);
      if (!held) this.#assets.set(id, (held = new Map()));
      return held;
    };
    let own: ((accepted: readonly Accepted[]) => void) | undefined;
    const assets: BackendAssets = {
      async put(bytes) {
        const asset = await sha256(bytes);
        bytesOf().set(asset, bytes.slice());
        return asset;
      },
      async get(asset) {
        return bytesOf().get(asset)?.slice();
      },
      async has(ids) {
        return new Set(ids.filter((asset) => bytesOf().has(asset)));
      },
    };
    return {
      id,
      assets,
      async open() {
        const k = kept();
        const book = k.contents.get('book');
        if (!book) throw new Error('A workbook without a book.');
        const changes = after(k, book.revision);
        if (!changes) throw new Error('The book is behind the log.');
        return {
          revision: k.summary.revision,
          book: JSON.parse(book.json) as BookValue,
          bookRevision: book.revision,
          changes,
        };
      },
      async content(of) {
        const content = kept().contents.get(of);
        return content && structuredClone(content);
      },
      async commit(revision, changes, notes = []): Promise<CommitResult> {
        const k = kept();
        if (revision !== k.summary.revision) {
          const behind = after(k, revision);
          return behind ? { behind } : { folded: true };
        }
        let book: BookValue;
        try {
          book = await applied(k.book, changes);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { refused: { part: 0, code: 'refused', message } };
        }
        if (revision !== k.summary.revision) return this.commit(revision, changes, notes);
        k.book = book;
        const first = revision + 1;
        const told: Accepted[] = [];
        for (const [i, change] of changes.entries()) {
          const created = notes[i]?.created;
          const history = notes[i]?.history;
          const accepted: Accepted = {
            revision: first + i,
            change: structuredClone(change),
            ...(created?.length && { created: structuredClone(created) }),
            ...(history?.length && { history: structuredClone(history) }),
          };
          for (const content of created ?? [])
            k.contents.set(content.of, stored(accepted.revision, content));
          k.log.push(accepted);
          k.ids.add(change.id);
          k.summary.revision = accepted.revision;
          k.summary.updatedAt = Date.now();
          told.push(accepted);
        }
        changed();
        // Told after answering, as a channel to other pages would: a commit's changes together.
        queueMicrotask(() => {
          for (const follower of k.followers) if (follower !== own) follower(structuredClone(told));
        });
        return { accepted: first };
      },
      async changesAfter(revision) {
        // A workbook this backend lacks has none of the changes: an upstream is seeded then.
        const k = books.get(id);
        return k && after(k, revision);
      },
      async accepted(ids) {
        const known = kept().ids;
        return new Set(ids.filter((change) => known.has(change)));
      },
      follow(listener) {
        own = listener;
        const followers = kept().followers;
        followers.add(listener);
        return () => followers.delete(listener);
      },
      async fold(revision, contents) {
        const k = kept();
        for (const content of contents) {
          const was = k.contents.get(content.of);
          if (was && was.revision >= revision) continue;
          // Show Changes not given are those it had and those of the changes folded in.
          const history = content.history ?? [
            ...(was?.history ?? []),
            ...k.log
              .filter((a) => a.revision > (was?.revision ?? 0) && a.revision <= revision)
              .flatMap((a) =>
                (a.history ?? []).flatMap((h) => (h.tab === content.of ? h.entries : [])),
              ),
          ];
          k.contents.set(content.of, stored(revision, { ...content, history }));
          if (content.version) keepVersion(k, content.of, content);
        }
      },
      async versions(of) {
        return structuredClone(kept().versions.get(of) ?? []);
      },
      async saveVersion(of, content) {
        return keepVersion(kept(), of, content);
      },
      async snapshot(): Promise<Snapshot | undefined> {
        const k = books.get(id);
        const book = k?.contents.get('book');
        if (!k || !book) return undefined;
        const from = Math.min(...[...k.contents.values()].map((c) => c.revision));
        return structuredClone({
          revision: k.summary.revision,
          book: JSON.parse(book.json) as BookValue,
          bookRevision: book.revision,
          contents: [...k.contents]
            .filter(([of]) => of !== 'book')
            .map(([of, c]) => ({ of, ...c })),
          changes: after(k, from) ?? [],
        });
      },
      async seed(snapshot: Snapshot): Promise<boolean> {
        if (books.has(id)) return false;
        const at = Date.now();
        const contents: Kept['contents'] = new Map([
          ['book', { revision: snapshot.bookRevision, json: JSON.stringify(snapshot.book) }],
        ]);
        for (const c of snapshot.contents) {
          if (c.json === undefined) throw new Error(`The snapshot's ${c.of} has no JSON.`);
          contents.set(c.of, stored(c.revision, { ...c, json: c.json }));
        }
        const book = await applied(
          snapshot.book,
          snapshot.changes.filter((a) => a.revision > snapshot.bookRevision).map((a) => a.change),
        );
        if (books.has(id)) return false;
        books.set(id, {
          summary: {
            id,
            name: book.name,
            revision: snapshot.revision,
            createdAt: at,
            updatedAt: at,
          },
          book,
          contents,
          versions: new Map(),
          log: structuredClone(snapshot.changes),
          ids: new Set(snapshot.changes.map((a) => a.change.id)),
          followers: new Set(),
        });
        changed();
        return true;
      },
      async [Symbol.asyncDispose]() {
        if (own) books.get(id)?.followers.delete(own);
      },
    };
  }
}

/** A new backend kept in memory. */
export function memoryBackend(): MemoryBackend {
  return new MemoryBackend();
}
