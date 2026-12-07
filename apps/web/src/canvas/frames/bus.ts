// The trusted channel to one frame's runtime (CANVAS-EDIT-002): the `MessagePort` the runtime
// sends with `uo:ready`, then every message either way over it. Requests carry a `reqId` and
// their replies, `<type>-result`, echo it.

import type {
  Commands,
  EventOf,
  EventType,
  Reply,
  RequestType,
  Send,
} from '../runtime/protocol.ts';

/** A message to or from the frame runtime: `{ type, … }`. `runtime/protocol.ts` types them. */
export type FrameMessage = { type: string; [field: string]: unknown };

/** A message with no reply, as the protocol types it. */
export type CommandMessage = { [K in keyof Commands]: { type: K } & Commands[K] }[keyof Commands];

/** How long a reply is waited for (CANVAS-EDIT-002); after it the reply is `null`. */
export const REPLY_MS = 2000;
/** How long `uo:snapshot` is waited for. */
export const SNAPSHOT_MS = 15000;

type Pending = { resolve: (value: unknown) => void; timer: ReturnType<typeof setTimeout> };

export class FrameBus {
  readonly frame: string;
  #port: MessagePort | undefined;
  #queue: FrameMessage[] = [];
  #pending = new Map<number, Pending>();
  #handlers = new Map<string, Set<(message: FrameMessage) => void>>();
  #readyListeners = new Set<() => void>();
  #draining = new Map<MessagePort, ReturnType<typeof setTimeout>>();
  #drainWaiters: (() => void)[] = [];
  #nextId = 1;
  /** The runtime's latest commit `basis` seen (CANVAS-EDIT-004). */
  basis = 0;

  constructor(frame: string) {
    this.frame = frame;
  }

  /** Whether the port is connected. */
  get ready(): boolean {
    return this.#port !== undefined;
  }

  /**
   * Called by the frame host with the port the runtime sent with `uo:ready`; `first` goes before
   * anything queued.
   */
  connect(port: MessagePort, first?: FrameMessage): void {
    this.#port?.close();
    this.#port = port;
    port.addEventListener('message', (event: MessageEvent<unknown>) => {
      // A port let go of still gives its last messages, until the runtime says it unloaded.
      if (port !== this.#port) {
        const data = event.data as { type?: unknown } | null;
        if (data?.type === 'uo:unload') this.#closeDrained(port);
        else this.#receive(event.data);
        return;
      }
      this.#receive(event.data);
    });
    port.start();
    if (first) port.postMessage(first, []);
    const queued = this.#queue;
    this.#queue = [];
    for (const message of queued) port.postMessage(message, []);
    for (const listener of this.#readyListeners) listener();
  }

  /**
   * Called when the iframe goes away or reloads. Pending requests resolve `null`. With `drain`,
   * the port is kept that many ms, or until the runtime's `uo:unload`, for what the runtime sends
   * as its document goes: the text typed last (CANVAS-EDIT-027).
   */
  disconnect(drain = 0): void {
    const port = this.#port;
    if (port && drain > 0)
      this.#draining.set(
        port,
        setTimeout(() => this.#closeDrained(port), drain),
      );
    else port?.close();
    this.#port = undefined;
    this.#queue = [];
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.resolve(null);
      this.#pending.delete(id);
    }
  }

  /** Sends a message without a reply. Before the port is connected it waits in a queue. */
  send(message: CommandMessage | FrameMessage): void {
    if (this.#port) this.#port.postMessage(message, []);
    else this.#queue.push(message);
  }

  /**
   * Sends a request and resolves with the reply's `result` field, or `null` when none came in
   * time (or the frame went away). Requests made before the port is connected wait for it, and
   * their time starts when they are made.
   */
  request<K extends RequestType>(
    type: K,
    fields: Send<K>,
    timeout?: number,
  ): Promise<Reply<K> | null>;
  request<T = unknown>(
    type: string,
    fields?: Record<string, unknown>,
    timeout?: number,
  ): Promise<T | null>;
  request<T = unknown>(type: string, fields: object = {}, timeout?: number): Promise<T | null> {
    const reqId = this.#nextId++;
    const ms = timeout ?? (type === 'uo:snapshot' ? SNAPSHOT_MS : REPLY_MS);
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(reqId);
        resolve(null);
      }, ms);
      this.#pending.set(reqId, { resolve: resolve as (value: unknown) => void, timer });
      this.send({ ...fields, type, reqId });
    });
  }

  /** Calls `handler` for each message of a type from the runtime. Returns the unsubscribe. */
  on<K extends EventType>(type: K, handler: (message: EventOf<K>) => void): () => void;
  on(type: string, handler: (message: FrameMessage) => void): () => void;
  on(type: string, handler: (message: never) => void): () => void {
    let set = this.#handlers.get(type);
    if (!set) this.#handlers.set(type, (set = new Set()));
    const added = handler as (message: FrameMessage) => void;
    set.add(added);
    return () => set.delete(added);
  }

  /** Calls `listener` each time the port connects (the first load and every reload). */
  onReady(listener: () => void): () => void {
    this.#readyListeners.add(listener);
    return () => this.#readyListeners.delete(listener);
  }

  #closeDrained(port: MessagePort): void {
    clearTimeout(this.#draining.get(port));
    this.#draining.delete(port);
    port.close();
    if (this.#draining.size > 0) return;
    const waiting = this.#drainWaiters;
    this.#drainWaiters = [];
    for (const done of waiting) done();
  }

  /** Resolves once no port let go of is still giving its last messages. */
  drained(): Promise<void> {
    if (this.#draining.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.#drainWaiters.push(resolve));
  }

  #receive(data: unknown): void {
    if (typeof data !== 'object' || data === null) return;
    const message = data as FrameMessage;
    if (typeof message.type !== 'string') return;
    const reqId = message['reqId'];
    if (typeof reqId === 'number' && message.type.endsWith('-result')) {
      const pending = this.#pending.get(reqId);
      if (pending) {
        this.#pending.delete(reqId);
        clearTimeout(pending.timer);
        pending.resolve(message['result'] ?? null);
      }
      return;
    }
    for (const handler of this.#handlers.get(message.type) ?? []) handler(message);
  }
}
