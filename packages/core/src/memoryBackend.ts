// A backend kept in memory (spec/changes "The backend"): what the local backend does, without
// a store. For tests, and as the smallest example of the interface.

import type {
  Accepted,
  AssetStore,
  Backend,
  CommitResult,
  Content,
  WorkbookSession,
  WorkbookSummary,
} from './backend.ts';
import type { BookValue } from './book.ts';

type Kept = {
  summary: WorkbookSummary;
  book: BookValue;
  contents: Content[];
  /** Changes up to this revision are folded into `contents`. */
  folded: number;
  log: Accepted[];
  assets: Map<string, Uint8Array>;
  followers: Set<(accepted: Accepted) => void>;
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class MemoryBackend implements Backend {
  #books = new Map<string, Kept>();

  #kept(id: string): Kept {
    const kept = this.#books.get(id);
    if (!kept) throw new Error(`No workbook ${id}.`);
    return kept;
  }

  async workbooks(): Promise<WorkbookSummary[]> {
    return [...this.#books.values()].map((k) => ({ ...k.summary }));
  }

  async create(id: string, book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    const at = Date.now();
    const summary = { id, name: book.name, revision: 0, createdAt: at, updatedAt: at };
    this.#books.set(id, {
      summary,
      book: structuredClone(book),
      contents: structuredClone(contents),
      folded: 0,
      log: [],
      assets: new Map(),
      followers: new Set(),
    });
    return { ...summary };
  }

  async delete(id: string): Promise<void> {
    this.#books.delete(id);
  }

  /** Folds the changes up to `revision` into content the caller worked out (CHANGE-LOG-006). */
  fold(id: string, revision: number, book: BookValue, contents: Content[]): void {
    const kept = this.#kept(id);
    kept.book = structuredClone(book);
    kept.contents = structuredClone(contents);
    kept.folded = revision;
    kept.log = kept.log.filter((a) => a.revision > revision);
  }

  session(id: string): WorkbookSession {
    const kept = () => this.#kept(id);
    let own: ((accepted: Accepted) => void) | undefined;
    const assets: AssetStore = {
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
        return {
          revision: k.folded,
          book: structuredClone(k.book),
          contents: structuredClone(k.contents),
          changes: structuredClone(k.log),
        };
      },
      async commit(revision, changes): Promise<CommitResult> {
        const k = kept();
        if (revision < k.folded) return { folded: true };
        if (revision !== k.summary.revision)
          return { behind: structuredClone(k.log.filter((a) => a.revision > revision)) };
        const first = revision + 1;
        for (const [i, change] of changes.entries()) {
          const accepted = { revision: first + i, change: structuredClone(change) };
          k.log.push(accepted);
          k.summary.revision = accepted.revision;
          k.summary.updatedAt = Date.now();
          // Told after answering, as a channel to other pages would.
          queueMicrotask(() => {
            for (const follower of k.followers)
              if (follower !== own) follower(structuredClone(accepted));
          });
        }
        return { accepted: first };
      },
      async changesAfter(revision) {
        const k = kept();
        if (revision < k.folded) return undefined;
        return structuredClone(k.log.filter((a) => a.revision > revision));
      },
      follow(listener) {
        own = listener;
        const followers = kept().followers;
        followers.add(listener);
        return () => followers.delete(listener);
      },
      async [Symbol.asyncDispose]() {
        if (own) kept().followers.delete(own);
      },
    };
  }
}
