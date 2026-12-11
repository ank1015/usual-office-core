// A backend kept in memory (spec/changes "The backend"): what the IndexedDB backend does,
// without a store. For tests, for a host that keeps workbooks itself, and as the smallest example
// of the interface. Its logs can also be followed, as a log elsewhere is (`withLocalCache`).

import type {
  Accepted,
  BackendAssets,
  CanvasAsset,
  CommitResult,
  Content,
  RemoteBackend,
  Snapshot,
  Upstream,
  WorkbookSummary,
} from '@usual-office/core/backend';
import type { BookValue } from '@usual-office/core/book';

type Kept = {
  summary: WorkbookSummary;
  /** Each engine's content (the book as `book`) and the revision it is at. */
  contents: Map<string, { revision: number; json: string; assets?: CanvasAsset[] }>;
  log: Accepted[];
  /** Every change ID the log accepted, kept when compacting drops the changes
   * (CHANGE-LOG-010). */
  ids: Set<string>;
  assets: Map<string, Uint8Array>;
  followers: Set<(accepted: readonly Accepted[]) => void>;
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Content as kept, at a revision. */
const stored = (revision: number, { json, assets }: Content) => ({
  revision,
  json,
  ...(assets && { assets: structuredClone(assets) }),
});

/** The changes after a revision, while the log still has them all. */
function after(k: Kept, revision: number): Accepted[] | undefined {
  return revision + 1 < (k.log[0]?.revision ?? k.summary.revision + 1)
    ? undefined
    : structuredClone(k.log.filter((a) => a.revision > revision));
}

export class MemoryBackend implements RemoteBackend {
  #books = new Map<string, Kept>();

  #kept(id: string): Kept {
    const kept = this.#books.get(id);
    if (!kept) throw new Error(`No workbook ${id}.`);
    return kept;
  }

  async list(): Promise<WorkbookSummary[]> {
    return [...this.#books.values()].map((k) => ({ ...k.summary }));
  }

  async create(book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    const at = Date.now();
    const summary = { id: book.id, name: book.name, revision: 0, createdAt: at, updatedAt: at };
    const kept: Kept['contents'] = new Map([['book', { revision: 0, json: JSON.stringify(book) }]]);
    for (const content of contents) kept.set(content.of, stored(0, content));
    this.#books.set(book.id, {
      summary,
      contents: kept,
      log: [],
      ids: new Set(),
      assets: new Map(),
      followers: new Set(),
    });
    return { ...summary };
  }

  async delete(id: string): Promise<void> {
    this.#books.delete(id);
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
    let own: ((accepted: readonly Accepted[]) => void) | undefined;
    const assets: BackendAssets = {
      async put(bytes) {
        const asset = await sha256(bytes);
        kept().assets.set(asset, bytes.slice());
        return asset;
      },
      async get(asset) {
        return kept().assets.get(asset)?.slice();
      },
      async has(ids) {
        return new Set(ids.filter((asset) => kept().assets.has(asset)));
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
          if (!was || was.revision < revision)
            k.contents.set(content.of, stored(revision, content));
        }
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
          contents.set(
            c.of,
            stored(c.revision, { of: c.of, json: c.json, ...(c.assets && { assets: c.assets }) }),
          );
        }
        books.set(id, {
          summary: {
            id,
            name: snapshot.book.name,
            revision: snapshot.revision,
            createdAt: at,
            updatedAt: at,
          },
          contents,
          log: structuredClone(snapshot.changes),
          ids: new Set(snapshot.changes.map((a) => a.change.id)),
          assets: new Map(),
          followers: new Set(),
        });
        return true;
      },
      async [Symbol.asyncDispose]() {
        if (own) kept().followers.delete(own);
      },
    };
  }
}

/** A new backend kept in memory. */
export function memoryBackend(): MemoryBackend {
  return new MemoryBackend();
}
