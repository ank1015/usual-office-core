import type { ServerMessage } from '@usual-office/core/protocol';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  DENIED_CLOSE,
  FIRST_WAIT_MS,
  LONGEST_WAIT_MS,
  type SocketLike,
  socketTransport,
  socketUrl,
} from './socketTransport.ts';

/** A WebSocket stand-in, which the test opens, closes and sends to. */
class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  closedWith: number | undefined;
  #listeners: Record<string, ((event: never) => void)[]> = {};

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: never) => void) {
    (this.#listeners[type] ??= []).push(listener);
  }

  #emit(type: string, event: unknown) {
    for (const listener of this.#listeners[type] ?? []) listener(event as never);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number) {
    this.closedWith = code;
    this.readyState = 3;
  }

  // What the server does:
  opened() {
    this.readyState = 1;
    this.#emit('open', {});
  }

  says(message: ServerMessage) {
    this.#emit('message', { data: JSON.stringify(message) });
  }

  closes(code = 1006) {
    this.readyState = 3;
    this.#emit('close', { code });
  }
}

let sockets: FakeSocket[];
let events: EventTarget;

function transport() {
  return socketTransport('file 1', {
    connect: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    location: { protocol: 'https:', host: 'office.test' },
    // No jitter: the longest wait, so the test knows when the next try is.
    random: () => 0.999_999,
    events,
  });
}

function last(): FakeSocket {
  const socket = sockets.at(-1);
  if (socket === undefined) throw new Error('No socket');
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  events = new EventTarget();
});
afterEach(() => vi.useRealTimers());

test('the address is the file’s room, over TLS when the page is', () => {
  expect(socketUrl('a/b', { protocol: 'https:', host: 'office.test' })).toBe(
    'wss://office.test/api/files/a%2Fb/socket',
  );
  expect(socketUrl('a', { protocol: 'http:', host: 'localhost:8787' })).toBe(
    'ws://localhost:8787/api/files/a/socket',
  );
});

test('messages go both ways, and the status is reported', () => {
  const t = transport();
  const statuses: string[] = [];
  const received: ServerMessage[] = [];
  t.onStatus((status) => statuses.push(status));
  t.onMessage((message) => received.push(message));
  expect(last().url).toBe('wss://office.test/api/files/file%201/socket');

  // Sent before it opens: dropped (the sync client says hello on open).
  t.send({ type: 'hello', file: 'file 1', seq: 0, engine: '0.1.0' });
  expect(last().sent).toEqual([]);
  last().opened();
  expect(statuses).toEqual(['open']);
  t.send({ type: 'hello', file: 'file 1', seq: 3, engine: '0.1.0' });
  expect(JSON.parse(last().sent[0] ?? '')).toEqual({
    type: 'hello',
    file: 'file 1',
    seq: 3,
    engine: '0.1.0',
  });
  last().says({ type: 'ack', id: 'c1', seq: 4 });
  expect(received).toEqual([{ type: 'ack', id: 'c1', seq: 4 }]);

  last().closes();
  expect(statuses).toEqual(['open', 'closed']);
});

test('closed, it opens again after waits that double, up to a longest, and reset on open', () => {
  transport();
  const waits: number[] = [];
  for (let i = 0; i < 8; i++) {
    last().closes();
    waits.push(nextWait());
  }
  expect(waits[0]).toBeCloseTo(FIRST_WAIT_MS, -1);
  expect(waits[1]).toBeCloseTo(2 * FIRST_WAIT_MS, -1);
  expect(waits[2]).toBeCloseTo(4 * FIRST_WAIT_MS, -1);
  expect(Math.max(...waits)).toBeLessThanOrEqual(LONGEST_WAIT_MS);
  expect(waits.at(-1)).toBeCloseTo(LONGEST_WAIT_MS, -1);

  // Once open, the next wait is the first again.
  last().opened();
  last().closes();
  expect(nextWait()).toBeCloseTo(FIRST_WAIT_MS, -1);
});

/** Runs to the next try, and says how long it waited. */
function nextWait(): number {
  const start = Date.now();
  const before = sockets.length;
  while (sockets.length === before) vi.advanceTimersByTime(10);
  return Date.now() - start;
}

test('back online, it opens again at once', () => {
  transport();
  last().closes();
  last().closes();
  expect(sockets.length).toBe(1);
  events.dispatchEvent(new Event('online'));
  expect(sockets.length).toBe(2);
});

test('after close(), it does not open again', () => {
  const t = transport();
  const statuses: string[] = [];
  t.onStatus((status) => statuses.push(status));
  last().opened();
  t.close();
  expect(last().closedWith).toBe(1000);
  expect(statuses).toEqual(['open', 'closed']);
  vi.advanceTimersByTime(LONGEST_WAIT_MS * 2);
  events.dispatchEvent(new Event('online'));
  expect(sockets.length).toBe(1);
});

test('denied by the server, it does not open again', () => {
  const t = transport();
  const received: ServerMessage[] = [];
  t.onMessage((message) => received.push(message));
  last().opened();
  last().says({ type: 'denied', reason: 'no_access' });
  last().closes(DENIED_CLOSE);
  vi.advanceTimersByTime(LONGEST_WAIT_MS * 2);
  events.dispatchEvent(new Event('online'));
  expect(sockets.length).toBe(1);
  expect(received).toEqual([{ type: 'denied', reason: 'no_access' }]);
});
