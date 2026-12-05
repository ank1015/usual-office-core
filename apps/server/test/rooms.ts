// A device for the rooms' tests: a WebSocket to a file's room, speaking the protocol
// (packages/core/src/protocol.ts), with what it was sent kept in order to be read one by one.
// Who else is there and where (`peers`, `peer`, `peer_left`) is kept apart, in order, read by
// `presence()`: the other messages are read as if there were none.

import { type Author, engineVersion, type Envelope, type Op, Workbook } from '@usual-office/core';
import type { ClientMessage, ServerMessage } from '@usual-office/core/protocol';

import { post, type Server } from './worker.ts';

export type Closed = { code: number; reason: string };

type PresenceMessage = Extract<ServerMessage, { type: 'peers' | 'peer' | 'peer_left' }>;

function isPresence(message: ServerMessage): message is PresenceMessage {
  return message.type === 'peers' || message.type === 'peer' || message.type === 'peer_left';
}

/** Messages in the order received, read one by one. */
class Inbox<T> {
  readonly #queue: T[] = [];
  #waiting: ((message: T) => void) | undefined;
  readonly #closed: Promise<Closed>;

  constructor(closed: Promise<Closed>) {
    this.#closed = closed;
  }

  put(message: T) {
    const waiting = this.#waiting;
    this.#waiting = undefined;
    if (waiting === undefined) this.#queue.push(message);
    else waiting(message);
  }

  next(): Promise<T> {
    const message = this.#queue.shift();
    if (message !== undefined) return Promise.resolve(message);
    return new Promise((resolve, reject) => {
      this.#waiting = resolve;
      void this.#closed.then((closed) => {
        if (this.#waiting === resolve) {
          reject(new Error(`Closed (${closed.code} ${closed.reason}) while waiting for a message`));
        }
      });
    });
  }

  /** What has come and not been read. */
  get waiting(): readonly T[] {
    return this.#queue;
  }
}

export class Device {
  readonly #ws: WebSocket;
  readonly #inbox: Inbox<ServerMessage>;
  readonly #presence: Inbox<PresenceMessage>;
  /** The type of every message received, in order, presence or not. */
  readonly received: ServerMessage['type'][] = [];
  /** Resolves when the server closes the connection. */
  readonly closed: Promise<Closed>;
  #count = 0;
  readonly id = crypto.randomUUID();

  constructor(ws: WebSocket) {
    this.#ws = ws;
    this.closed = new Promise((resolve) => {
      ws.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }));
    });
    this.#inbox = new Inbox(this.closed);
    this.#presence = new Inbox(this.closed);
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      this.received.push(message.type);
      if (isPresence(message)) this.#presence.put(message);
      else this.#inbox.put(message);
    });
  }

  static async open(server: Server, fileId: string, cookie?: string): Promise<Device> {
    const headers: Record<string, string> = cookie === undefined ? {} : { Cookie: cookie };
    return new Device(await server.connect(`/api/files/${fileId}/socket`, headers));
  }

  send(message: ClientMessage | Record<string, unknown>): void {
    this.#ws.send(JSON.stringify(message));
  }

  /** The next message from the server, in the order sent, but those of presence. */
  next(): Promise<ServerMessage> {
    return this.#inbox.next();
  }

  /** The next message of presence (`peers`, `peer`, `peer_left`), which must be of `type`. */
  async presence<T extends PresenceMessage['type']>(
    type: T,
  ): Promise<Extract<PresenceMessage, { type: T }>> {
    const message = await this.#presence.next();
    if (message.type !== type) {
      throw new Error(`Expected ${type}, got ${JSON.stringify(message).slice(0, 300)}`);
    }
    return message as Extract<PresenceMessage, { type: T }>;
  }

  /** Messages of presence come and not yet read. */
  get unreadPresence(): readonly PresenceMessage[] {
    return this.#presence.waiting;
  }

  /** The next message, which must be of `type`. */
  async expect<T extends ServerMessage['type']>(
    type: T,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const message = await this.next();
    if (message.type !== type) {
      throw new Error(`Expected ${type}, got ${JSON.stringify(message).slice(0, 300)}`);
    }
    return message as Extract<ServerMessage, { type: T }>;
  }

  /** The answer to this device's own change: what others placed meanwhile is passed over. */
  async answer(): Promise<ServerMessage> {
    for (;;) {
      const message = await this.next();
      if (message.type !== 'change') return message;
    }
  }

  /** Says hello at `seq`: answered `joined` and `welcome`, which are given. */
  async hello(file: string, seq = 0) {
    this.send({ type: 'hello', file, seq, engine: engineVersion() });
    const joined = await this.expect('joined');
    const welcome = await this.expect('welcome');
    return { joined, welcome };
  }

  /** A change of this device's. */
  envelope(ops: Op[], author: Author = { id: 'local', name: 'You' }): Envelope {
    return {
      id: crypto.randomUUID(),
      device: this.id,
      count: this.#count++,
      time: { unixMs: Date.UTC(2026, 10, 29, 12), utcOffsetMinutes: 0 },
      author,
      engine: engineVersion(),
      ops,
    };
  }

  submit(envelope: Envelope, base: number): void {
    this.send({ type: 'submit', envelope, base });
  }

  close(): void {
    this.#ws.close(1000, 'Done');
  }
}

export const SHEET = 'sheet-1';

/** A change made on a device of no connection's (a backup's changes). */
export function change(ops: Op[]): Envelope {
  return {
    id: crypto.randomUUID(),
    device: 'offline',
    count: 0,
    time: { unixMs: Date.UTC(2026, 10, 29, 12), utcOffsetMinutes: 0 },
    author: { id: 'local', name: 'You' },
    engine: engineVersion(),
    ops,
  };
}

export function setCell(row: number, col: number, input: string, sheet = SHEET): Op {
  return { type: 'setCell', sheet, row, col, input };
}

/** A new workbook's file, with `inputs` typed into column A of its first sheet. */
export function workbookFile(...inputs: string[]): string {
  using workbook = Workbook.create();
  for (const [row, input] of inputs.entries()) workbook.apply(setCell(row, 0, input));
  return workbook.toJson();
}

/** Puts a workbook on the server for the account whose session `cookie` is: its file's ID. */
export async function upload(
  server: Server,
  cookie: string,
  content = workbookFile(),
  changes: Envelope[] = [],
  name = 'Book',
): Promise<string> {
  const response = await post(server, '/api/files', { name, content, changes }, { Cookie: cookie });
  const body = (await response.json()) as { file?: { id: string } };
  if (response.status !== 201 || body.file === undefined) {
    throw new Error(`Not uploaded: ${response.status} ${JSON.stringify(body)}`);
  }
  return body.file.id;
}

/** The workbook a welcome gives, built as a device builds it: its snapshot, then its changes. */
export function workbookOf(welcome: Extract<ServerMessage, { type: 'welcome' }>): Workbook {
  if (welcome.snapshot === undefined) throw new Error('The welcome has no snapshot');
  const workbook = Workbook.fromJson(welcome.snapshot.file);
  for (const { envelope } of welcome.changes) workbook.applyEnvelope(envelope);
  return workbook;
}

/** A cell's input, as the workbook has it. */
export function inputAt(workbook: Workbook, row: number, col: number, sheet = SHEET): string {
  return workbook.cells(sheet).find((cell) => cell.row === row && cell.col === col)?.input ?? '';
}
