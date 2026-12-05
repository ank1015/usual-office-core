// Devices and the stand-in server, in Node, on the real engine. The randomised test is the one
// that proves the order: many copies changing one workbook at once, with delays, deliveries
// reordered between devices and copies going offline, all end as the server.
//
// SYNC_SEEDS=500 SYNC_STEPS=600 pnpm vitest run apps/web/src/sync/sync.test.ts, for long runs.

import {
  bodyParagraphs,
  CoreError,
  engineVersion,
  type Envelope,
  type Op,
  Workbook,
} from '@usual-office/core';
import type { ClientMessage, ServerMessage, Transport } from '@usual-office/core/protocol';
import { expect, test } from 'vitest';

import { DeviceCopy, newerEngine } from './device.ts';
import { moveSteps, type Step } from './moving.ts';
import { type Connection, MemoryOrder, OrderServer } from './server.ts';

const ONE = 'sheet-1';
const TWO = 'data';

/** Random numbers from a seed (mulberry32): the same seed, the same run. */
class Random {
  #state: number;
  constructor(seed: number) {
    this.#state = seed >>> 0;
  }
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }
  below(n: number): number {
    return Math.floor(this.next() * n);
  }
  chance(percent: number): boolean {
    return this.below(100) < percent;
  }
  pick<T>(items: readonly T[]): T {
    const item = items[this.below(items.length)];
    if (item === undefined) throw new Error('nothing to pick');
    return item;
  }
}

// The part of a sheet the random changes work in, so that they meet often.
const ROWS = 10;
const COLS = 6;

const columnName = (col: number) => String.fromCharCode(65 + col);
const a1 = (row: number, col: number) => `${columnName(col)}${row + 1}`;

function randomRange(r: Random) {
  const [a, b] = [r.below(ROWS), r.below(ROWS)];
  const [c, d] = [r.below(COLS), r.below(COLS)];
  return {
    startRow: Math.min(a, b),
    endRow: Math.max(a, b),
    startCol: Math.min(c, d),
    endCol: Math.max(c, d),
  };
}

function input(r: Random): string {
  switch (r.below(5)) {
    case 0:
      return String(r.below(100));
    case 1:
      return `text ${r.below(10)}`;
    case 2:
      return `=${a1(r.below(ROWS), r.below(COLS))}+${a1(r.below(ROWS), r.below(COLS))}`;
    case 3: {
      const range = randomRange(r);
      return `=SUM(${a1(range.startRow, range.startCol)}:${a1(range.endRow, range.endCol)})`;
    }
    default:
      return `=Data!${a1(r.below(ROWS), r.below(COLS))}*2`;
  }
}

/** A random operation on `book`: what people do, structural changes often among them. */
function randomOp(r: Random, book: Workbook): Op {
  const hasTwo = book.sheets().some((s) => s.id === TWO);
  const sheet = hasTwo && r.chance(25) ? TWO : ONE;
  const row = r.below(ROWS);
  const col = r.below(COLS);
  const [start, end] = [r.below(ROWS), r.below(ROWS)].toSorted((a, b) => a - b) as [number, number];
  const [first, last] = [r.below(COLS), r.below(COLS)].toSorted((a, b) => a - b) as [
    number,
    number,
  ];
  switch (r.below(20)) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
      return { type: 'setCell', sheet, row, col, input: input(r) };
    case 6:
      return { type: 'insertRows', sheet, at: start, count: 1 + r.below(2) };
    case 7:
      return { type: 'deleteRows', sheet, start, end: Math.min(end, start + 1) };
    case 8:
      return { type: 'insertColumns', sheet, at: first, count: 1 };
    case 9:
      return { type: 'deleteColumns', sheet, start: first, end: first };
    case 10:
      return {
        type: 'insertCells',
        sheet,
        range: randomRange(r),
        shift: r.chance(50) ? 'down' : 'right',
      };
    case 11:
      return {
        type: 'deleteCells',
        sheet,
        range: randomRange(r),
        shift: r.chance(50) ? 'up' : 'left',
      };
    case 12:
      return { type: 'setFormat', sheet, range: randomRange(r), format: { bold: true } };
    case 13:
      return { type: 'clearCells', sheet, ranges: [randomRange(r)] };
    case 14:
      return { type: 'merge', sheet, range: randomRange(r), how: 'all' };
    case 15:
      return { type: 'setNote', sheet, row, col, text: `note ${r.below(5)}` };
    case 16:
      return { type: 'hideRows', sheet, start, end };
    case 17:
      return hasTwo
        ? r.chance(50)
          ? { type: 'renameSheet', sheet: TWO, name: `Data${r.below(3)}` }
          : { type: 'removeSheet', sheet: TWO }
        : { type: 'addSheet', id: TWO, name: 'Data' };
    case 18:
      return { type: 'setColumnWidth', sheet, start: first, end: last, width: 40 + r.below(40) };
    default:
      return {
        type: 'sortRange',
        sheet,
        range: randomRange(r),
        keys: [{ column: first, ascending: r.chance(50) }],
        hasHeader: false,
      };
  }
}

/** The device's end of a connection: messages go as JSON, as over a socket. */
class Link implements Transport {
  toServer: ClientMessage[] = [];
  toDevice: ServerMessage[] = [];
  #messages = new Set<(message: ServerMessage) => void>();
  #statuses = new Set<(status: 'open' | 'closed') => void>();
  #open = false;

  send(message: ClientMessage): void {
    if (this.#open) this.toServer.push(JSON.parse(JSON.stringify(message)) as ClientMessage);
  }
  onMessage(listener: (message: ServerMessage) => void) {
    this.#messages.add(listener);
    return () => this.#messages.delete(listener);
  }
  onStatus(listener: (status: 'open' | 'closed') => void) {
    this.#statuses.add(listener);
    return () => this.#statuses.delete(listener);
  }
  close(): void {
    this.setOpen(false);
  }
  setOpen(open: boolean) {
    this.#open = open;
    for (const listener of this.#statuses) listener(open ? 'open' : 'closed');
  }
  deliver() {
    const message = this.toDevice.shift();
    if (message !== undefined) for (const listener of this.#messages) listener(message);
  }
}

/** A device as the editor uses it: its copy, its undo and redo, and its connection. */
class Device {
  readonly name: string;
  readonly copy: DeviceCopy;
  undos: Step[] = [];
  redos: Step[] = [];
  refused: Envelope[] = [];
  link: Link | undefined;
  connection: Connection | undefined;
  #count = 0;
  #ids: Random;

  constructor(name: string, file: string, seq: number, seed: number) {
    this.name = name;
    this.#ids = new Random(seed);
    this.copy = new DeviceCopy({
      file: 'file',
      confirmed: Workbook.fromJson(file),
      seq,
      view: Workbook.fromJson(file),
      shown: {
        receive: (past, change) => {
          const undos = moveSteps(this.copy.view, this.undos, past);
          const redos = moveSteps(this.copy.view, this.redos, past);
          change();
          this.undos = undos;
          this.redos = redos;
        },
        refused: (envelope) => {
          this.refused.push(envelope);
          this.undos = [];
          this.redos = [];
        },
      },
    });
  }

  envelope(ops: Op[], engine = engineVersion()): Envelope {
    this.#count++;
    return {
      id: `${this.name}-${this.#count}-${this.#ids.below(1e9)}`,
      device: this.name,
      count: this.#count,
      time: { unixMs: 1_800_000_000_000 + this.#count * 1000, utcOffsetMinutes: 0 },
      author: { id: this.name, name: this.name },
      engine,
      ops,
    };
  }

  /** Makes a change as the editor does; false when the engine refuses it here. */
  make(ops: Op[], into: 'undos' | 'redos' | 'new' = 'new'): boolean {
    const envelope = this.envelope(ops);
    let reverse: Op[];
    try {
      reverse = this.copy.view.applyEnvelope(envelope).reverse;
    } catch (refused) {
      if (!(refused instanceof CoreError)) throw refused;
      return false;
    }
    const step = { ops: reverse, sheet: ONE };
    if (into === 'new') {
      this.undos.push(step);
      this.redos = [];
    } else if (into === 'undos') this.undos.push(step);
    else this.redos.push(step);
    this.copy.made(envelope, reverse);
    return true;
  }

  undo(): void {
    const step = this.undos.pop();
    if (step !== undefined && !this.make(step.ops, 'redos')) {
      this.undos = [];
      this.redos = [];
    }
  }

  redo(): void {
    const step = this.redos.pop();
    if (step !== undefined && !this.make(step.ops, 'undos')) {
      this.undos = [];
      this.redos = [];
    }
  }

  online(server: OrderServer): void {
    const link = new Link();
    this.link = link;
    this.copy.connect(link);
    this.connection = server.connect((message) =>
      link.toDevice.push(JSON.parse(JSON.stringify(message)) as ServerMessage),
    );
    link.setOpen(true);
  }

  /** The connection drops: what was on its way is lost. */
  offline(): void {
    this.link?.setOpen(false);
    this.connection?.close();
    this.copy.disconnect();
    this.link = undefined;
    this.connection = undefined;
  }

  /** Delivers one message, one way or the other; false when there was none. */
  deliver(r: Random): boolean {
    const link = this.link;
    if (link === undefined) return false;
    const up = link.toServer.length > 0;
    const down = link.toDevice.length > 0;
    if (!up && !down) return false;
    if (up && (!down || r.chance(50))) {
      const message = link.toServer.shift();
      if (message !== undefined) this.connection?.receive(message);
    } else {
      link.deliver();
    }
    return true;
  }

  get busy(): boolean {
    return (
      (this.link?.toServer.length ?? 0) + (this.link?.toDevice.length ?? 0) > 0 ||
      this.copy.pending.length > 0
    );
  }
}

/** Every sheet's cells, values included, and the file. */
function contents(book: Workbook) {
  return {
    file: book.toJson(),
    cells: book.sheets().map((s) => ({ id: s.id, cells: book.cells(s.id) })),
  };
}

function startingFile(): string {
  using book = Workbook.create();
  book.apply({ type: 'addSheet', id: TWO, name: 'Data' });
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 4; col++) {
      book.apply({ type: 'setCell', sheet: ONE, row, col, input: String(row * 10 + col) });
    }
  }
  book.apply({ type: 'setCell', sheet: TWO, row: 0, col: 0, input: '5' });
  return book.toJson();
}

function run(seed: number, steps: number) {
  const r = new Random(seed);
  const file = startingFile();
  const order = new MemoryOrder(file);
  const server = new OrderServer(order);
  const devices = Array.from(
    { length: 3 + r.below(3) },
    (_, i) => new Device(`d${i}`, file, 0, seed * 31 + i),
  );
  for (const device of devices) device.online(server);
  for (let step = 0; step < steps; step++) {
    const device = r.pick(devices);
    const action = r.below(100);
    if (action < 38) {
      const ops = [randomOp(r, device.copy.view)];
      if (r.chance(15)) ops.push(randomOp(r, device.copy.view));
      device.make(ops);
    } else if (action < 46) device.undo();
    else if (action < 50) device.redo();
    else if (action < 53) {
      if (device.link === undefined) device.online(server);
      else device.offline();
    } else {
      // A delivery, on some device's connection: each in order, devices' in any order.
      const busy = devices.filter((d) => d.link !== undefined);
      if (busy.length > 0) r.pick(busy).deliver(r);
    }
  }
  for (const device of devices) if (device.link === undefined) device.online(server);
  for (let rounds = 0; devices.some((d) => d.busy); rounds++) {
    if (rounds > 100_000) throw new Error(`seed ${seed}: never settled`);
    for (const device of devices) device.deliver(r);
  }
  const expected = contents(order.workbook);
  for (const device of devices) {
    expect(device.copy.pending, `seed ${seed}, ${device.name}`).toEqual([]);
    expect(device.copy.seq, `seed ${seed}, ${device.name}`).toBe(order.head());
    expect(contents(device.copy.view), `seed ${seed}, ${device.name}: what it shows`).toEqual(
      expected,
    );
    expect(device.copy.confirmedFile(), `seed ${seed}, ${device.name}: confirmed`).toBe(
      expected.file,
    );
  }
  order.workbook.free();
  for (const device of devices) {
    device.copy.dispose();
    device.copy.view.free();
  }
  return order.head();
}

const SEEDS = Number(process.env['SYNC_SEEDS'] ?? 12);
const STEPS = Number(process.env['SYNC_STEPS'] ?? 250);

test(
  'copies changing one workbook at once, through the order, all end as the server',
  () => {
    const [seeds, steps] = [SEEDS, STEPS];
    let placed = 0;
    const first = Number(process.env['SYNC_FIRST'] ?? 1);
    for (let seed = first; seed < first + seeds; seed++) {
      try {
        placed += run(seed, steps);
      } catch (cause) {
        throw new Error(`seed ${seed}`, { cause });
      }
    }
    // The changes did meet: most were placed, not refused or dropped.
    expect(placed).toBeGreaterThan(seeds * steps * 0.15);
    // Long runs take as long as they are.
  },
  Math.max(120_000, SEEDS * STEPS * 10),
);

/** Two devices online, and a way to deliver every message still on its way. */
function pair(file = startingFile()) {
  const order = new MemoryOrder(file);
  const server = new OrderServer(order);
  const a = new Device('a', file, 0, 1);
  const b = new Device('b', file, 0, 2);
  a.online(server);
  b.online(server);
  const settle = () => {
    const r = new Random(3);
    while (a.busy || b.busy) {
      if (!a.deliver(r) && !b.deliver(r)) break;
    }
  };
  settle();
  return { order, server, a, b, settle };
}

const input0 = (device: Device, at: string) => device.copy.view.readRange(ONE, at).rows[0]?.[0];

test('undo restores a joined paragraph and its text after a peer edits another paragraph', () => {
  using book = Workbook.create();
  const sheet = 'memo';
  book.apply({ type: 'addTab', kind: 'doc', id: sheet, name: 'Memo' });
  book.apply({
    type: 'setDoc',
    sheet,
    paragraphs: ['A', 'B', 'C'].map((id) => ({ id, style: 'Normal', runs: [{ text: id }] })),
  });
  const { a, b, settle } = pair(book.toJson());
  expect(
    a.make([
      { type: 'deleteText', sheet, paragraph: 'B', from: 0, to: 1 },
      { type: 'joinParagraphs', sheet, paragraph: 'A' },
    ]),
  ).toBe(true);
  settle();
  expect(b.make([{ type: 'insertText', sheet, paragraph: 'C', at: 1, text: '!' }])).toBe(true);
  settle();
  a.undo();
  settle();
  for (const device of [a, b]) {
    expect(bodyParagraphs(device.copy.view.doc(sheet).blocks).map((p) => [p.id, p.runs])).toEqual([
      ['A', [{ text: 'A' }]],
      ['B', [{ text: 'B' }]],
      ['C', [{ text: 'C!' }]],
    ]);
  }
});

test('a pending edit moves past a row inserted above it, and undo undoes only its own change', () => {
  const { order, a, b, settle } = pair();
  // Both at once: b's insert is placed first.
  b.make([{ type: 'insertRows', sheet: ONE, at: 0, count: 1 }]);
  a.make([{ type: 'setCell', sheet: ONE, row: 2, col: 0, input: 'mine' }]);
  settle();
  expect(input0(a, 'A4')?.input).toBe('mine');
  expect(input0(b, 'A4')?.input).toBe('mine');
  // a's undo puts back what was in its cell, where it now is; b's row stays.
  a.undo();
  settle();
  for (const device of [a, b]) {
    expect(input0(device, 'A1')?.input ?? '').toBe('');
    expect(input0(device, 'A4')?.input).toBe('20');
    expect(contents(device.copy.view)).toEqual(contents(order.workbook));
  }
  // And redo puts it back again.
  a.redo();
  settle();
  expect(input0(b, 'A4')?.input).toBe('mine');
});

/** Delivers the device's first message to the server. */
function toServer(device: Device) {
  const message = device.link?.toServer.shift();
  if (message !== undefined) device.connection?.receive(message);
}

test('a change sent on an older copy is stale, moved and sent again', () => {
  const { order, a, b, settle } = pair();
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'a' }]);
  b.make([{ type: 'deleteRows', sheet: ONE, start: 0, end: 0 }]);
  b.make([{ type: 'setCell', sheet: ONE, row: 1, col: 1, input: 'b' }]);
  // a's goes first; b's delete is stale, then placed on top of it.
  toServer(a);
  toServer(b);
  expect(b.link?.toDevice.map((m) => m.type)).toEqual(['change', 'stale']);
  settle();
  expect(order.head()).toBe(3);
  // a's cell was in the row b deleted: gone. b's edit stays where b made it.
  for (const device of [a, b]) {
    expect(input0(device, 'A1')?.input).toBe('10');
    expect(input0(device, 'B2')?.input).toBe('b');
    expect(contents(device.copy.view)).toEqual(contents(order.workbook));
  }
});

test('a change the server refuses is dropped, and its device told', () => {
  const file = startingFile();
  const order = new MemoryOrder(file);
  // A server whose engine refuses everything but what came first.
  const strict = new OrderServer({
    head: () => order.head(),
    place: (envelope) => {
      if (envelope.ops.some((op) => op.type === 'setCell' && op.input === 'no')) {
        throw new CoreError('refused_here', 'Not this one.');
      }
      order.place(envelope);
    },
    since: (seq) => order.since(seq),
    file: () => order.file(),
    seqOf: (id) => order.seqOf(id),
  });
  const a = new Device('a', file, 0, 1);
  a.online(strict);
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'no' }]);
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 1, input: 'yes' }]);
  const r = new Random(1);
  while (a.deliver(r));
  expect(a.refused.map((e) => e.ops)).toEqual([
    [{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'no' }],
  ]);
  expect(input0(a, 'A1')?.input).toBe('0');
  expect(input0(a, 'B1')?.input).toBe('yes');
  expect(contents(a.copy.view)).toEqual(contents(order.workbook));
});

test('a change from a newer engine is not applied: the device stops to update', () => {
  const { order, server, a, b, settle } = pair();
  expect(newerEngine('0.10.0', '0.9.3')).toBe(true);
  expect(newerEngine(engineVersion(), engineVersion())).toBe(false);
  // A third device, on an engine newer than this one's.
  const newer = b.envelope(
    [{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'new' }],
    '999.0.0',
  );
  order.place(newer);
  server.placed({ seq: order.head(), envelope: newer });
  settle();
  expect(a.copy.status.stopped).toBe('update');
  expect(input0(a, 'A1')?.input).toBe('0');
  expect(a.copy.seq).toBe(0);
});

test('an engine older than the server accepts is told to update', () => {
  const order = new MemoryOrder(startingFile());
  const server = new OrderServer(order, { oldest: '999.0.0' });
  const a = new Device('a', startingFile(), 0, 1);
  a.online(server);
  const r = new Random(1);
  while (a.deliver(r));
  expect(a.copy.status.stopped).toBe('update');
});

test('an offline device catches up, and its change whose answer was lost is not sent twice', () => {
  const { order, server, a, b, settle } = pair();
  b.make([{ type: 'setCell', sheet: ONE, row: 9, col: 0, input: 'first' }]);
  settle();
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'sent' }]);
  // Sent and placed, but the connection drops before the answer comes.
  toServer(a);
  a.offline();
  b.make([{ type: 'insertRows', sheet: ONE, at: 0, count: 2 }]);
  settle();
  a.make([{ type: 'setCell', sheet: ONE, row: 1, col: 1, input: 'offline' }]);
  a.online(server);
  settle();
  expect(order.head()).toBe(4);
  for (const device of [a, b]) {
    expect(input0(device, 'A3')?.input).toBe('sent');
    expect(input0(device, 'B4')?.input).toBe('offline');
    expect(contents(device.copy.view)).toEqual(contents(order.workbook));
  }
});

test('a device whose copy the server no longer has the changes for gets its whole file', () => {
  const { order, a } = pair();
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'kept' }]);
  const r = new Random(1);
  while (a.deliver(r));
  const fresh = new Device('c', startingFile(), 0, 5);
  fresh.online(new OrderServer(order));
  while (fresh.deliver(r));
  expect(fresh.copy.seq).toBe(1);
  expect(contents(fresh.copy.view)).toEqual(contents(order.workbook));
});

test('given the whole file, a device drops its change the file already holds', () => {
  const { order, server, a, settle } = pair();
  a.make([{ type: 'insertRows', sheet: ONE, at: 0, count: 1 }]);
  // Placed, and the answer lost; the device's copy is at 0, so it is sent the whole file.
  toServer(a);
  a.offline();
  a.online(server);
  settle();
  expect(order.head()).toBe(1);
  expect(a.copy.pending).toEqual([]);
  expect(contents(a.copy.view)).toEqual(contents(order.workbook));
});

test("a change sent again, which the server's file already holds, is taken off", () => {
  const { order, a } = pair();
  a.make([{ type: 'insertRows', sheet: ONE, at: 0, count: 1 }]);
  toServer(a);
  a.offline();
  // As the server's rooms do: the whole file, which holds the change, and nothing to say so.
  const link = new Link();
  a.link = link;
  a.copy.connect(link);
  link.setOpen(true);
  a.copy.receive({
    type: 'welcome',
    head: 1,
    snapshot: { seq: 1, file: order.file() },
    changes: [],
  });
  const resent = link.toServer.find((message) => message.type === 'submit');
  if (resent?.type !== 'submit') throw new Error('The change was not sent again.');
  // Answered with the `seq` it was placed at, which the copy holds.
  a.copy.receive({ type: 'ack', id: resent.envelope.id, seq: 1 });
  expect(a.copy.pending).toEqual([]);
  expect(contents(a.copy.view)).toEqual(contents(order.workbook));
});

test('a device that may only view sends nothing', () => {
  const { order, a } = pair();
  a.copy.receive({ type: 'joined', author: { id: 'robin', name: 'Robin' }, role: 'view' });
  expect(a.copy.status.role).toBe('view');
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'not sent' }]);
  expect(a.link?.toServer).toEqual([]);
  expect(order.head()).toBe(0);
});

test("a device is told of each change the order placed, its own and others', with its seq", () => {
  const { a, b, settle } = pair();
  const told: number[] = [];
  const stop = a.copy.onPlaced((seq) => told.push(seq));
  a.make([{ type: 'setCell', sheet: ONE, row: 0, col: 0, input: 'mine' }]);
  settle();
  b.make([{ type: 'setCell', sheet: ONE, row: 1, col: 0, input: 'theirs' }]);
  settle();
  expect(told).toEqual([1, 2]);
  stop();
  b.make([{ type: 'setCell', sheet: ONE, row: 2, col: 0, input: 'unheard' }]);
  settle();
  expect(told).toEqual([1, 2]);
});
