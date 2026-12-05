import { Workbook } from '@usual-office/core';
import type {
  ClientMessage,
  Peer,
  Presence,
  ServerMessage,
  Transport,
} from '@usual-office/core/protocol';
import { expect, test } from 'vitest';

import { DeviceCopy } from './device.ts';
import { FADE_MS, IDLE_MS, PeerStore, POINTING_MS, TAG_MS, WORK_MS } from './peers.ts';
import {
  type Clock,
  MOST_RANGES,
  IDLE_MS as SEND_IDLE_MS,
  POINTER_MS,
  PresenceSender,
  WHERE_MS,
} from './presence.ts';

/** A clock that moves only when told. */
function fakeClock() {
  let now = 1_000_000;
  let next = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: Clock = {
    now: () => now,
    setTimeout: (run, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id as number);
    },
  };
  function advance(ms: number) {
    const until = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, t]) => t.at <= until)
        .toSorted((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  }
  return { clock, advance };
}

const range = (row: number, col: number) => ({
  startRow: row,
  startCol: col,
  endRow: row,
  endCol: col,
});
const at = (row: number, col: number, sheet = 's1'): Presence => ({
  sheet,
  ranges: [range(row, col)],
  active: { row, col },
});
const sam = { id: 'user:sam', name: 'sam@example.com' };
const robin = { id: 'guest:robin', name: 'Robin' };
const me = { id: 'user:me', name: 'me@example.com' };
const claude = { id: 'agent:1', name: 'Claude (for sam@example.com)' };
const peer = (
  id: string,
  author: Peer['author'],
  presence?: Presence,
  more: Partial<Peer> = {},
): Peer => ({
  id,
  author,
  kind: author.id.startsWith('agent:')
    ? 'agent'
    : author.id.startsWith('guest:')
      ? 'guest'
      : 'person',
  presence,
  at: 1_000_000,
  ...more,
});

test('two tabs of one person show as one, the one that moved last; this tab’s author never', () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  store.joined(me);
  store.all([peer('c1', sam, at(0, 0)), peer('c2', me, at(5, 5)), peer('c3', robin, at(1, 1))]);
  expect(store.present.map((p) => [p.id, p.presence.active])).toEqual([
    ['user:sam', { row: 0, col: 0 }],
    ['guest:robin', { row: 1, col: 1 }],
  ]);
  advance(10);
  store.peer(peer('c4', sam, at(3, 3)));
  expect(store.present.filter((p) => p.id === 'user:sam').map((p) => p.presence.active)).toEqual([
    { row: 3, col: 3 },
  ]);
  advance(10);
  store.peer(peer('c1', sam, at(0, 2)));
  expect(store.present.find((p) => p.id === 'user:sam')?.presence.active).toEqual({
    row: 0,
    col: 2,
  });
  // The tab that moved last went nowhere (hidden): the other one is where they are.
  advance(10);
  store.peer(peer('c1', sam, undefined));
  const shown = store.present.find((p) => p.id === 'user:sam');
  expect(shown?.presence.active).toEqual({ row: 3, col: 3 });
  expect(shown?.idle).toBe(false);
});

test('a person’s tag shows as they move, folds after a while, and they go idle with nothing from them', () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  let told = 0;
  store.subscribe(() => told++);
  store.peer(peer('c1', sam, at(0, 0)));
  expect(store.present[0]).toMatchObject({ tag: true, idle: false, pointing: false });
  advance(TAG_MS);
  expect(store.present[0]).toMatchObject({ tag: false, idle: false });
  // Their mouse alone does not show the tag again.
  store.peer(peer('c1', sam, { ...at(0, 0), pointer: { row: 0, col: 0, x: 0.5, y: 0.5 } }));
  expect(store.present[0]).toMatchObject({ tag: false, pointing: true });
  advance(POINTING_MS);
  expect(store.present[0]).toMatchObject({ pointing: false });
  advance(IDLE_MS);
  expect(store.present[0]).toMatchObject({ idle: true, tag: false });
  // Back on their next move, the tag with them.
  store.peer(peer('c1', sam, at(2, 0)));
  expect(store.present[0]).toMatchObject({ idle: false, tag: true });
  expect(told).toBeGreaterThan(4);
});

test('someone who goes nowhere fades where they were; gone, they fade and are dropped', () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  store.peer(peer('c1', robin, at(4, 2)));
  store.peer(peer('c1', robin, undefined));
  expect(store.present[0]).toMatchObject({ idle: true, presence: at(4, 2) });
  store.peer(peer('c1', robin, at(4, 2)));
  expect(store.present[0]).toMatchObject({ idle: false, tag: true });
  store.left('c1');
  expect(store.present[0]).toMatchObject({ idle: true });
  advance(FADE_MS);
  expect(store.present).toEqual([]);
});

test('the connection closing forgets everyone; joining again brings them back', () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  store.all([peer('c1', sam, at(0, 0)), peer('c2', robin, at(1, 1))]);
  store.clear();
  expect(store.present.every((p) => p.idle)).toBe(true);
  advance(FADE_MS);
  expect(store.present).toEqual([]);
  store.all([peer('c1', sam, at(0, 0), { at: clock.now() })]);
  expect(store.present.map((p) => p.id)).toEqual(['user:sam']);
  // A list in place of the last: who is not in it has gone.
  store.all([peer('c2', robin, at(1, 1), { at: clock.now() })]);
  expect(store.present.map((p) => [p.id, p.idle])).toEqual([
    ['user:sam', true],
    ['guest:robin', false],
  ]);
});

test('an agent counts each thing it does, fades after a minute with nothing more, and is dropped', () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  store.peer(peer('mcp', claude, at(0, 0), { activity: 'read' }));
  const first = store.present[0];
  expect(first).toMatchObject({ kind: 'agent', activity: 'read', idle: false });
  advance(1000);
  store.peer(peer('mcp', claude, at(0, 0), { activity: 'write' }));
  const second = store.present[0];
  expect(second?.activity).toBe('write');
  // The same range written again is news: its flash starts again.
  store.peer(peer('mcp', claude, at(0, 0), { activity: 'write' }));
  expect(store.present[0]?.version).toBeGreaterThan(second?.version ?? Infinity);
  expect(second?.version).toBeGreaterThan(first?.version ?? Infinity);
  advance(IDLE_MS);
  expect(store.present[0]?.idle).toBe(true);
  advance(FADE_MS);
  expect(store.present).toEqual([]);
  // Long idle when joining: it is not shown, and is dropped.
  store.all([peer('mcp', claude, at(0, 0), { activity: 'read', at: clock.now() - 5 * IDLE_MS })]);
  expect(store.present).toEqual([]);
});

test("an agent's outline shows while it works, then goes; its cursor stays until it is idle", () => {
  const { clock, advance } = fakeClock();
  const store = new PeerStore(clock);
  store.peer(peer('mcp', claude, at(0, 0), { activity: 'read', brand: 'claude' }));
  // Claude's for sure, as the server says: drawn with its mark and colour.
  expect(store.present[0]).toMatchObject({ working: true, idle: false, brand: 'claude' });
  advance(WORK_MS - 1);
  expect(store.present[0]?.working).toBe(true);
  advance(1);
  // Done: the outline goes, the cursor stays.
  expect(store.present[0]).toMatchObject({ working: false, idle: false });
  // Its next call outlines again.
  store.peer(peer('mcp', claude, at(0, 0), { activity: 'write' }));
  expect(store.present[0]).toMatchObject({ working: true, activity: 'write' });
  advance(IDLE_MS);
  expect(store.present[0]).toMatchObject({ working: false, idle: true });
  // A person's selection is theirs while they are there: it does not go.
  store.peer(peer('c1', robin, at(1, 1), { at: clock.now() }));
  advance(WORK_MS * 2);
  expect(store.present.find((p) => p.id === 'guest:robin')?.working).toBe(true);
});

test('where this tab is: the first at once, then at most every so often, the last kept', () => {
  const { clock, advance } = fakeClock();
  const sent: (Presence | null)[] = [];
  const here = new PresenceSender((p) => sent.push(p), clock);
  here.where(at(0, 0));
  expect(sent).toEqual([at(0, 0)]);
  here.where(at(0, 1));
  here.where(at(0, 2));
  advance(WHERE_MS - 1);
  expect(sent).toHaveLength(1);
  advance(1);
  expect(sent).toEqual([at(0, 0), at(0, 2)]);
  // The same again is not sent.
  advance(1000);
  here.where(at(0, 2));
  expect(sent).toHaveLength(2);
  // A room takes so many ranges at most: the last ones, the active cell's among them.
  const many = Array.from({ length: MOST_RANGES + 5 }, (_, i) => range(i, 0));
  here.where({ sheet: 's1', ranges: many, active: { row: MOST_RANGES + 4, col: 0 } });
  expect(sent.at(-1)?.ranges).toEqual(many.slice(5));
});

test('the mouse, ten times a second at most, while it moves; leaving the grid, once', () => {
  const { clock, advance } = fakeClock();
  const sent: (Presence | null)[] = [];
  const here = new PresenceSender((p) => sent.push(p), clock);
  here.where(at(0, 0));
  advance(1000);
  for (let i = 0; i < 20; i++) {
    here.pointer({ row: 0, col: 0, x: i / 20, y: 0.5 });
    advance(10);
  }
  // 200 ms of moves: the first at once, then one each tenth of a second, the last as it was.
  expect(sent.length - 1).toBe(3);
  expect(sent.at(-1)?.pointer).toEqual({ row: 0, col: 0, x: 0.95, y: 0.5 });
  advance(POINTER_MS);
  expect(sent.length - 1).toBe(3);
  here.pointer(undefined);
  advance(POINTER_MS);
  expect(sent.at(-1)).toEqual(at(0, 0));
  const count = sent.length;
  here.pointer(undefined);
  advance(POINTER_MS);
  expect(sent).toHaveLength(count);
});

test('nowhere while hidden or idle, and where it is again on coming back', () => {
  const { clock, advance } = fakeClock();
  const sent: (Presence | null)[] = [];
  const here = new PresenceSender((p) => sent.push(p), clock);
  here.where(at(1, 1));
  here.hidden(true);
  expect(sent.at(-1)).toBeNull();
  here.where(at(2, 2));
  advance(WHERE_MS);
  expect(sent.at(-1)).toBeNull();
  here.hidden(false);
  expect(sent.at(-1)).toEqual(at(2, 2));
  advance(SEND_IDLE_MS);
  expect(sent.at(-1)).toBeNull();
  here.activity();
  expect(sent.at(-1)).toEqual(at(2, 2));
  here.stop();
  here.where(at(3, 3));
  advance(SEND_IDLE_MS * 2);
  expect(sent.at(-1)).toEqual(at(2, 2));
});

/** A connection that keeps what the device sent, and gives it what the test says. */
class Link implements Transport {
  sent: ClientMessage[] = [];
  #messages = new Set<(message: ServerMessage) => void>();
  #statuses = new Set<(status: 'open' | 'closed') => void>();
  #open = false;
  send(message: ClientMessage) {
    if (this.#open) this.sent.push(message);
  }
  onMessage(listener: (message: ServerMessage) => void) {
    this.#messages.add(listener);
    return () => this.#messages.delete(listener);
  }
  onStatus(listener: (status: 'open' | 'closed') => void) {
    this.#statuses.add(listener);
    return () => this.#statuses.delete(listener);
  }
  close() {
    this.setOpen(false);
  }
  setOpen(open: boolean) {
    this.#open = open;
    for (const listener of this.#statuses) listener(open ? 'open' : 'closed');
  }
  give(message: ServerMessage) {
    for (const listener of this.#messages) listener(message);
  }
}

test('a device says where it is once told of the others, again on each connection, and hears them', () => {
  const { clock, advance } = fakeClock();
  const file = Workbook.create();
  const json = file.toJson();
  file.free();
  const peers = new PeerStore(clock);
  const copy = new DeviceCopy({
    file: 'file',
    confirmed: Workbook.fromJson(json),
    seq: 0,
    view: Workbook.fromJson(json),
    shown: { receive: (_past, change) => void change(), refused: () => undefined },
    peers,
  });
  const link = new Link();
  copy.connect(link);
  copy.presence(at(0, 0));
  link.setOpen(true);
  const presences = () => link.sent.filter((m) => m.type === 'presence');
  // Not before the server has said who else is there: one that does not, takes none.
  link.give({ type: 'joined', author: me, role: 'edit' });
  link.give({ type: 'welcome', head: 0, snapshot: { seq: 0, file: json }, changes: [] });
  expect(presences()).toEqual([]);
  link.give({
    type: 'peers',
    peers: [peer('c1', sam, at(2, 2), { at: clock.now() }), peer('c2', me, at(1, 1))],
  });
  expect(peers.present.map((p) => p.id)).toEqual(['user:sam']);
  expect(presences()).toEqual([{ type: 'presence', presence: at(0, 0) }]);
  link.give({ type: 'peer', peer: peer('c3', robin, at(3, 3)) });
  link.give({ type: 'peer_left', id: 'c1' });
  advance(FADE_MS);
  expect(peers.present.map((p) => p.id)).toEqual(['guest:robin']);
  copy.presence(at(4, 4));
  expect(presences().at(-1)).toEqual({ type: 'presence', presence: at(4, 4) });

  // Closed, the others are forgotten; open again, it says where it is again.
  link.setOpen(false);
  advance(FADE_MS);
  expect(peers.present).toEqual([]);
  link.sent = [];
  link.setOpen(true);
  link.give({ type: 'welcome', head: 0, changes: [] });
  link.give({ type: 'peers', peers: [] });
  expect(presences()).toEqual([{ type: 'presence', presence: at(4, 4) }]);
  // Nowhere is said too, but not on connecting, where the server knows nothing of it anyway.
  copy.presence(null);
  expect(presences().at(-1)).toEqual({ type: 'presence', presence: null });
  link.setOpen(false);
  link.sent = [];
  link.setOpen(true);
  link.give({ type: 'welcome', head: 0, changes: [] });
  link.give({ type: 'peers', peers: [] });
  expect(presences()).toEqual([]);
  copy.dispose();
  copy.view.free();
});
