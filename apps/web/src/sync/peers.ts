// Who else has a file of the server's open, and where, as its room tells (`peers`, `peer`,
// `peer_left`: packages/core/src/protocol.ts), for the editor to draw. Kept outside React, as
// `sheet/panels.ts` is: the device fills it, the grid and the sheet tabs read it.
//
// - One entry per person (author), however many tabs they have: the one that said where it is
//   last wins. This tab's own author is never among them (its other tabs, or the person
//   themselves on another device).
// - An entry says what to draw now: whether they are idle (nothing from them for `IDLE_MS`, or
//   nowhere, or gone: drawn fading, where they were last), whether their name tag shows (their
//   selection moved in the last `TAG_MS`), and their mouse (moved in the last `POINTING_MS`).
// - Gone (their last tab closed, or the connection here closed), an entry stays `FADE_MS` to
//   fade, then goes. An agent has no tab to close: it goes once idle and faded.

import type { Author } from '@usual-office/core';
import type { AgentBrand, Peer, Presence } from '@usual-office/core/protocol';

import type { Clock } from './presence.ts';

export const IDLE_MS = 60_000;
export const FADE_MS = 200;
export const TAG_MS = 3_000;
export const POINTING_MS = 3_000;
/**
 * How long an agent's outline stays after each thing it does: it shows where it works, not a
 * selection of its own, so it goes once it is done; its cursor stays until it is idle.
 */
export const WORK_MS = 3_000;

/** Someone else, as drawn. */
export type Present = {
  /** Their author's ID: one entry per person. */
  id: string;
  author: Author;
  kind: Peer['kind'];
  /** Where they are, or were last while idle. */
  presence: Presence;
  /** Nothing from them lately, nowhere, or gone: their marks fade where they were. */
  idle: boolean;
  /** Their selection or sheet changed lately: their name shows by it. */
  tag: boolean;
  /** Their mouse moved lately: it shows. */
  pointing: boolean;
  /**
   * Their selection's outline shows: a person's while they are there; an agent's for
   * `WORK_MS` after each thing it does.
   */
  working: boolean;
  /** An agent's last: read the cells of its selection, or wrote them. */
  activity: 'read' | 'write' | undefined;
  /** An agent the server knows to be Claude's or ChatGPT's: its mark and colour. */
  brand: AgentBrand | undefined;
  /** Counts what was heard of them: a new value is news (an agent's next write flashes). */
  version: number;
};

type Connection = { peer: Peer; heard: number };

type Person = {
  author: Author;
  kind: Peer['kind'];
  presence: Presence | undefined;
  activity: 'read' | 'write' | undefined;
  brand: AgentBrand | undefined;
  /** When the connection that says where they are was last heard. */
  heard: number;
  /** Whether a connection of theirs says where they are now. */
  somewhere: boolean;
  /** When their sheet or selection, and their mouse, last changed. */
  movedAt: number;
  pointedAt: number;
  version: number;
  /** When their last connection went. */
  goneAt: number | undefined;
};

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

const sameWhere = (a: Presence, b: Presence) =>
  a.sheet === b.sheet &&
  a.active.row === b.active.row &&
  a.active.col === b.active.col &&
  JSON.stringify(a.ranges) === JSON.stringify(b.ranges) &&
  JSON.stringify(a.text) === JSON.stringify(b.text);

const samePointer = (a: Presence['pointer'], b: Presence['pointer']) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.row === b.row &&
    a.col === b.col &&
    a.x === b.x &&
    a.y === b.y);

export class PeerStore {
  readonly #clock: Clock;
  #self: Author | undefined;
  #connections = new Map<string, Connection>();
  #people = new Map<string, Person>();
  #present: Present[] = [];
  #listeners = new Set<() => void>();
  #timer: unknown;

  constructor(clock: Clock = realClock) {
    this.#clock = clock;
  }

  /** Who this tab is to the server (`joined`): never shown. */
  get self() {
    return this.#self;
  }

  joined(author: Author): void {
    this.#self = author;
    this.#update();
  }

  /** Everyone else with the file open, on joining: in place of whoever was known. */
  all(peers: readonly Peer[]): void {
    const now = this.#clock.now();
    const kept = new Set(peers.map((peer) => peer.id));
    for (const id of this.#connections.keys()) if (!kept.has(id)) this.#connections.delete(id);
    // Heard when the server last heard of them, not later: an agent idle for long is idle.
    for (const peer of peers) this.#hear(peer, Math.min(now, peer.at));
    for (const id of new Set([...this.#people.keys(), ...peers.map((p) => p.author.id)])) {
      this.#settle(id, now);
    }
    this.#update();
  }

  /** Someone came, moved, or (an agent) worked somewhere. */
  peer(peer: Peer): void {
    const now = this.#clock.now();
    this.#hear(peer, now);
    this.#settle(peer.author.id, now, true);
    this.#update();
  }

  /** A connection closed. */
  left(id: string): void {
    const connection = this.#connections.get(id);
    if (connection === undefined) return;
    this.#connections.delete(id);
    this.#settle(connection.peer.author.id, this.#clock.now());
    this.#update();
  }

  /** The connection here closed: what was known of the others is no longer so. */
  clear(): void {
    const ids = [...this.#people.keys()];
    this.#connections.clear();
    const now = this.#clock.now();
    for (const id of ids) this.#settle(id, now);
    this.#update();
  }

  /** Nothing more is drawn: the timers stop. */
  stop(): void {
    this.#clock.clearTimeout(this.#timer);
    this.#connections.clear();
    this.#people.clear();
    this.#present = [];
  }

  get present(): Present[] {
    return this.#present;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  snapshot = (): Present[] => this.#present;

  #hear(peer: Peer, heard: number): void {
    this.#connections.set(peer.id, { peer, heard });
  }

  /** A person's entry, from their connections now; `news`: something was heard of them. */
  #settle(id: string, now: number, news = false): void {
    let latest: Connection | undefined;
    let any: Connection | undefined;
    for (const connection of this.#connections.values()) {
      if (connection.peer.author.id !== id) continue;
      if (any === undefined || connection.heard >= any.heard) any = connection;
      if (connection.peer.presence === undefined) continue;
      if (latest === undefined || connection.heard >= latest.heard) latest = connection;
    }
    const person = this.#people.get(id);
    if (any === undefined) {
      if (person !== undefined && person.goneAt === undefined) {
        person.goneAt = now;
        person.somewhere = false;
      }
      return;
    }
    const chosen = latest ?? any;
    const presence = latest?.peer.presence;
    if (person === undefined) {
      this.#people.set(id, {
        author: chosen.peer.author,
        kind: chosen.peer.kind,
        presence,
        activity: chosen.peer.activity,
        brand: chosen.peer.brand,
        heard: chosen.heard,
        somewhere: presence !== undefined,
        movedAt: chosen.heard,
        pointedAt: presence?.pointer === undefined ? -Infinity : chosen.heard,
        version: 0,
        goneAt: undefined,
      });
      return;
    }
    if (presence !== undefined) {
      const was = person.presence;
      if (was === undefined || !sameWhere(was, presence) || !person.somewhere) {
        person.movedAt = chosen.heard;
      }
      if (
        presence.pointer !== undefined &&
        (was === undefined || !samePointer(was.pointer, presence.pointer))
      ) {
        person.pointedAt = chosen.heard;
      }
      person.presence = presence;
    }
    person.author = chosen.peer.author;
    person.kind = chosen.peer.kind;
    person.activity = chosen.peer.activity;
    person.brand = chosen.peer.brand;
    person.heard = chosen.heard;
    person.somewhere = presence !== undefined;
    person.goneAt = undefined;
    if (news) person.version += 1;
  }

  /** The entries as of now, told to the listeners; and a timer for the next that changes. */
  #update(): void {
    this.#clock.clearTimeout(this.#timer);
    this.#timer = undefined;
    const now = this.#clock.now();
    let next = Infinity;
    const later = (at: number) => {
      if (at > now && at < next) next = at;
    };
    const present: Present[] = [];
    for (const [id, person] of this.#people) {
      const idleAt = person.heard + IDLE_MS;
      const fadedAt =
        person.goneAt !== undefined
          ? person.goneAt + FADE_MS
          : person.kind === 'agent'
            ? idleAt + FADE_MS
            : Infinity;
      if (now >= fadedAt) {
        this.#people.delete(id);
        // An agent's connection has no end of its own: it ends here.
        for (const [key, connection] of this.#connections) {
          if (connection.peer.author.id === id) this.#connections.delete(key);
        }
        continue;
      }
      later(fadedAt);
      if (id === this.#self?.id || person.presence === undefined) continue;
      const idle = !person.somewhere || person.goneAt !== undefined || now >= idleAt;
      later(idleAt);
      later(person.movedAt + TAG_MS);
      later(person.pointedAt + POINTING_MS);
      const agent = person.kind === 'agent';
      if (agent) later(person.heard + WORK_MS);
      present.push({
        id,
        author: person.author,
        kind: person.kind,
        presence: person.presence,
        idle,
        tag: !idle && now < person.movedAt + TAG_MS,
        pointing:
          !idle && person.presence.pointer !== undefined && now < person.pointedAt + POINTING_MS,
        working: agent ? !idle && now < person.heard + WORK_MS : true,
        activity: person.activity,
        brand: person.brand,
        version: person.version,
      });
    }
    if (next !== Infinity) {
      this.#timer = this.#clock.setTimeout(() => this.#update(), next - now);
    }
    if (JSON.stringify(present) === JSON.stringify(this.#present)) return;
    this.#present = present;
    for (const listener of this.#listeners) listener();
  }
}
