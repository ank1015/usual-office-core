// A stand-in for the server that puts a workbook's changes in order (the plan's phase 2), by
// the rules of packages/core/src/protocol.ts: a change is placed only on the last placed
// (`base` = head), else `stale`; it is applied with the engine, and what the engine refuses is
// `refused`. Used by the tests, with a workbook of its own (`MemoryOrder`), and between tabs of
// one browser, where the tab that holds the order places changes on its editor's workbook
// (`tabs.ts`).

import { CoreError, engineVersion, type Envelope, Workbook } from '@usual-office/core';
import type { ClientMessage, Placed, ServerMessage } from '@usual-office/core/protocol';

import { newerEngine } from './device.ts';

/** The order of a workbook's changes, and the workbook they make. */
export interface Order {
  /** The `seq` of the last change placed. */
  head(): number;
  /** Applies a change on the workbook at the head, as the next: refused, it throws. */
  place(envelope: Envelope): void;
  /** The changes placed after `seq`, in order; `undefined` when they are no longer kept. */
  since(seq: number): Placed[] | undefined;
  /** The workbook's file, at the head. */
  file(): string;
  /** The `seq` a change was placed at, by its ID; `undefined` when not placed (or not known). */
  seqOf(id: string): number | undefined;
}

/** An order kept in memory, with a workbook of its own: for tests. */
export class MemoryOrder implements Order {
  readonly workbook: Workbook;
  #log: Placed[] = [];
  #seqs = new Map<string, number>();

  constructor(file?: string) {
    this.workbook = file === undefined ? Workbook.create() : Workbook.fromJson(file);
  }

  head(): number {
    return this.#log.length;
  }

  place(envelope: Envelope): void {
    this.workbook.applyEnvelope(envelope);
    this.#log.push({ seq: this.#log.length + 1, envelope });
    this.#seqs.set(envelope.id, this.#log.length);
  }

  since(seq: number): Placed[] {
    return this.#log.slice(seq);
  }

  file(): string {
    return this.workbook.toJson();
  }

  seqOf(id: string): number | undefined {
    return this.#seqs.get(id);
  }
}

/** A device's connection to the server. */
export type Connection = {
  /** A message from the device. */
  receive(message: ClientMessage): void;
  /** The device left: it is sent nothing more. */
  close(): void;
};

export type ServerOptions = {
  /** The oldest engine whose changes are accepted: older devices are told to `update`. */
  oldest?: string;
  /**
   * A change from a newer engine than this one, which it cannot apply: it is not answered (its
   * device keeps it), and this is called. Without it, the change is applied all the same.
   */
  newer?: (envelope: Envelope) => void;
};

export class OrderServer {
  readonly #order: Order;
  readonly #options: ServerOptions;
  readonly #devices = new Set<{ send: (message: ServerMessage) => void; welcomed: boolean }>();

  constructor(order: Order, options: ServerOptions = {}) {
    this.#order = order;
    this.#options = options;
  }

  /** A device connects: `send` takes the messages to it, in order. */
  connect(send: (message: ServerMessage) => void): Connection {
    const device = { send, welcomed: false };
    this.#devices.add(device);
    return {
      receive: (message) => {
        if (this.#devices.has(device)) this.#receive(device, message);
      },
      close: () => {
        this.#devices.delete(device);
      },
    };
  }

  /** A change placed by the server's own device (the tab's editor): sent to every device. */
  placed(placed: Placed): void {
    for (const device of this.#devices) {
      if (device.welcomed) device.send({ type: 'change', placed });
    }
  }

  #receive(
    device: { send: (message: ServerMessage) => void; welcomed: boolean },
    message: ClientMessage,
  ): void {
    const { oldest } = this.#options;
    if (message.type === 'hello') {
      if (oldest !== undefined && newerEngine(oldest, message.engine)) {
        device.send({ type: 'update', engine: oldest });
        return;
      }
      const head = this.#order.head();
      // A device with no copy (0), one the server does not know (ahead of it), or one too far
      // behind for the changes kept, is sent the whole file.
      const changes =
        message.seq > 0 && message.seq <= head ? this.#order.since(message.seq) : undefined;
      if (changes !== undefined) {
        device.send({ type: 'welcome', head, changes });
      } else {
        const placed =
          message.unanswered === undefined ? undefined : this.#order.seqOf(message.unanswered);
        device.send({
          type: 'welcome',
          head,
          snapshot: { seq: head, file: this.#order.file() },
          changes: [],
          ...(placed === undefined ? {} : { unanswered: placed }),
        });
      }
      device.welcomed = true;
      return;
    }
    if (!device.welcomed) return;
    // Where the device is: this stand-in for the server keeps no presence.
    if (message.type === 'presence') return;
    const { envelope, base } = message;
    if (oldest !== undefined && newerEngine(oldest, envelope.engine)) {
      device.send({ type: 'update', engine: oldest });
      return;
    }
    if (this.#options.newer !== undefined && newerEngine(envelope.engine, engineVersion())) {
      this.#options.newer(envelope);
      return;
    }
    // Sent again (its answer was lost): answered as it was, as the server's rooms do.
    const placedAt = this.#order.seqOf(envelope.id);
    if (placedAt !== undefined) {
      device.send({ type: 'ack', id: envelope.id, seq: placedAt });
      return;
    }
    const head = this.#order.head();
    if (base !== head) {
      device.send({ type: 'stale', id: envelope.id, head });
      return;
    }
    try {
      this.#order.place(envelope);
    } catch (refused) {
      const error = refused instanceof CoreError ? refused : undefined;
      device.send({
        type: 'refused',
        id: envelope.id,
        code: error?.code ?? 'unknown',
        message: refused instanceof Error ? refused.message : String(refused),
      });
      return;
    }
    const placed = { seq: this.#order.head(), envelope };
    device.send({ type: 'ack', id: envelope.id, seq: placed.seq });
    for (const other of this.#devices) {
      if (other !== device && other.welcomed) other.send({ type: 'change', placed });
    }
  }
}
