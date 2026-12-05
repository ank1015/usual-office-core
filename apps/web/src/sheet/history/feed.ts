// A server file's changes as a pane shows them: the newest page first, older pages as it asks
// (scrolling down), and, while it is open, the newer changes on top as the room places them (the
// sync session says when: `Sync.onPlaced`). One fetch at a time, so that pages fit together;
// the room placing many changes at once fetches the newer ones once.

import type { HistoryEntry } from '@usual-office/core/history';

import {
  fetchHistory,
  type Fetched,
  newerThan,
  type Problem,
  withNewer,
  withOlder,
} from './api.ts';

export type FeedState = {
  entries: HistoryEntry[];
  /** Older changes may be fetched. */
  more: boolean;
  /** The first page is not here yet. */
  loading: boolean;
  /** Why the last fetch failed; cleared by the next that does not. */
  problem: Problem | undefined;
  /** The file's newest change, as the last page fetched said. */
  head: number | undefined;
};

export type FeedOptions = {
  sheet?: string | undefined;
  range?: string | undefined;
  /** Entries a page: 50, as the pane shows them. */
  limit?: number;
  fetcher?: typeof fetch;
  /** Waits so many milliseconds: a timer, or a test's. */
  wait?: (ms: number) => Promise<void>;
};

/**
 * How many times a fetch is asked again while the server works out what older changes did (503
 * with Retry-After, decision 0016), before it is shown as unavailable.
 */
const BUSY_TRIES = 30;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ChangesFeed {
  readonly #file: string;
  readonly #options: FeedOptions;
  #state: FeedState = {
    entries: [],
    more: false,
    loading: true,
    problem: undefined,
    head: undefined,
  };
  #listeners = new Set<() => void>();
  #queue: Promise<void> = Promise.resolve();
  #olderAsked = false;
  #newerAsked = false;
  /** Counts starts and stops: an answer to a fetch of an earlier one is dropped. */
  #generation = 0;

  constructor(file: string, options: FeedOptions = {}) {
    this.#file = file;
    this.#options = options;
  }

  get state(): FeedState {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Fetches the newest page, afresh: on opening, and to try again. */
  start(): Promise<void> {
    this.#generation += 1;
    return this.#run(async (generation) => {
      const answer = await this.#fetch(undefined, generation);
      if (answer === undefined) return;
      if (!answer.ok) return this.#set({ loading: false, problem: answer.problem });
      this.#set({
        entries: answer.value.entries,
        more: answer.value.more,
        loading: false,
        problem: undefined,
        head: answer.value.head,
      });
    });
  }

  /** Fetches the next older page, if there is one and none is being fetched. */
  older(): Promise<void> {
    if (this.#olderAsked || !this.#state.more || this.#state.loading) return this.#queue;
    this.#olderAsked = true;
    return this.#run(async (generation) => {
      this.#olderAsked = false;
      const last = this.#state.entries.at(-1);
      if (!this.#state.more || last === undefined) return;
      const answer = await this.#fetch(last.seq, generation);
      if (answer === undefined) return;
      if (!answer.ok) return this.#set({ problem: answer.problem });
      this.#set({ ...withOlder(this.#fetched(), answer.value), problem: undefined });
    });
  }

  /** The room placed changes: the newer ones are fetched, once for however many came. */
  newer(): Promise<void> {
    if (this.#newerAsked) return this.#queue;
    this.#newerAsked = true;
    return this.#run(async (generation) => {
      this.#newerAsked = false;
      if (this.#state.loading) return;
      const top = this.#state.entries[0]?.seq ?? 0;
      const gathered: HistoryEntry[] = [];
      let before: number | undefined;
      let head: number | undefined;
      for (;;) {
        const answer = await this.#fetch(before, generation);
        if (answer === undefined) return;
        if (!answer.ok) return this.#set({ problem: answer.problem });
        head ??= answer.value.head;
        const { newer, reached } = newerThan(top, answer.value);
        gathered.push(...newer);
        const last = answer.value.entries.at(-1);
        if (reached || last === undefined) break;
        before = last.seq;
      }
      this.#set({ ...withNewer(this.#fetched(), gathered), problem: undefined, head });
    });
  }

  /** Nothing more is shown, until started again: answers still coming are dropped. */
  stop(): void {
    this.#generation += 1;
  }

  #fetched(): Fetched {
    return { entries: this.#state.entries, more: this.#state.more };
  }

  /** A page, or undefined when the feed was started again or stopped since `generation`. */
  async #fetch(before: number | undefined, generation: number) {
    const { sheet, range, limit = 50, fetcher, wait = sleep } = this.#options;
    for (let tries = 1; ; tries++) {
      const answer = await fetchHistory(this.#file, { before, limit, sheet, range }, fetcher);
      if (generation !== this.#generation) return undefined;
      // The server is working out what older changes did: asked again quietly, as it says.
      if (answer.ok || answer.retryAfter === undefined || tries >= BUSY_TRIES) return answer;
      await wait(answer.retryAfter * 1000);
      if (generation !== this.#generation) return undefined;
    }
  }

  #run(task: (generation: number) => Promise<void>): Promise<void> {
    // An answer that is not the history's (a server of another version) is shown as a problem,
    // and the next fetch still runs.
    const generation = this.#generation;
    this.#queue = this.#queue
      .then(() => task(generation))
      .catch(() => {
        if (generation === this.#generation) this.#set({ loading: false, problem: 'unavailable' });
      });
    return this.#queue;
  }

  #set(next: Partial<FeedState>) {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }
}
