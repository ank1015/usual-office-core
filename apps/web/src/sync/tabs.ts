// Tabs of one browser editing one file at once, live: the stand-in server (`server.ts`) between
// them, over a `BroadcastChannel`, with a Web Lock saying which holds the order.
//
// Of the tabs that have a file open, the one holding the lock holds the order: its editor is
// the editor as it is with no other tab (it applies and saves every change, as before), and
// it places the other tabs' changes on its workbook, numbered as storage numbers them. The
// others are devices of it (`device.ts`): they save nothing of the workbook. What it places
// goes to them only once saved, so no tab ever has a change the file has not. When it closes,
// the lock goes to another, which catches up from what is stored, places its own pending
// changes, and holds the order from then.

import { CoreError, type Envelope, type Op, Workbook } from '@usual-office/core';
import type { ClientMessage, Placed, ServerMessage, Transport } from '@usual-office/core/protocol';

import { opening } from '../file/opening.ts';
import { readSheet } from '../storage.ts';
import { DeviceCopy } from './device.ts';
import { type Connection, type Order, OrderServer } from './server.ts';
import type { Sync, SyncPort, SyncState } from './session.ts';

/** What goes over the channel. */
type Wire =
  /** A tab looks for the one that holds the order. */
  | { kind: 'who'; tab: string }
  /** The tab that holds the order says so. */
  | { kind: 'leader'; tab: string }
  /** A tab closes the file. */
  | { kind: 'bye'; tab: string }
  | { kind: 'client'; from: string; to: string; message: ClientMessage }
  | { kind: 'server'; from: string; to: string; message: ServerMessage };

/** How many placed changes the tab holding the order keeps to send tabs that missed them. */
const KEPT = 2000;

/**
 * Posts to the other tabs. Called so because the lint rule asking `window.postMessage` for its
 * target origin (unicorn's require-post-message-target-origin) takes every `postMessage` for a
 * window's, and a channel has no origin to give (passing one does not type-check).
 */
function broadcast(channel: BroadcastChannel, wire: Wire): void {
  Reflect.apply(channel.postMessage, channel, [wire]);
}

const lockName = (file: string) => `usual-office:order:${file}`;
const channelName = (file: string) => `usual-office:file:${file}`;

/** A device tab's connection to the tab holding the order. */
class TabTransport implements Transport {
  leader: string | undefined;
  readonly #session: TabSession;
  #messages = new Set<(message: ServerMessage) => void>();
  #statuses = new Set<(status: 'open' | 'closed') => void>();

  constructor(session: TabSession) {
    this.#session = session;
  }

  send(message: ClientMessage): void {
    if (this.leader !== undefined)
      this.#session.post({ kind: 'client', from: this.#session.tab, to: this.leader, message });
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
    this.lost();
  }

  /** `tab` holds the order. */
  leads(tab: string): void {
    if (tab === this.leader) return;
    this.lost();
    this.leader = tab;
    for (const listener of this.#statuses) listener('open');
  }

  lost(): void {
    if (this.leader === undefined) return;
    this.leader = undefined;
    for (const listener of this.#statuses) listener('closed');
  }

  deliver(message: ServerMessage): void {
    for (const listener of this.#messages) listener(message);
  }
}

/** The order kept by the tab that holds it: its editor's workbook, numbered as stored. */
class TabOrder implements Order {
  head: () => number;
  #session: TabSession;

  constructor(session: TabSession) {
    this.#session = session;
    this.head = () => session.headSeq;
  }

  place(envelope: Envelope): void {
    this.#session.placeOther(envelope);
  }

  since(seq: number): Placed[] | undefined {
    return this.#session.since(seq);
  }

  file(): string {
    return this.#session.file();
  }

  seqOf(id: string): number | undefined {
    return this.#session.seqOf(id);
  }
}

/** Where the file was when the tab opened it. */
export type Opened =
  /** Holding the order: what is stored is numbered up to `base`, `log` the changes after its copy. */
  | { role: 'order'; base: number; log: Placed[] }
  /** A device: the confirmed copy, at `seq`. */
  | { role: 'device'; confirmed: Workbook; seq: number };

export class TabSession implements Sync {
  readonly id: string;
  readonly tab = crypto.randomUUID();
  #channel: BroadcastChannel;
  #state: SyncState;
  #listeners = new Set<() => void>();
  #release: (() => void) | undefined;
  #waiting = new AbortController();
  #opened: Opened | undefined;
  /** A device's confirmed copy, until its device has it. */
  #unclaimed: Workbook | undefined;
  #port: SyncPort | undefined;
  #granted = false;
  #left = false;
  // A device.
  #transport = new TabTransport(this);
  #device: DeviceCopy | undefined;
  #stopDevice: (() => void) | undefined;
  // Holding the order.
  #server: OrderServer | undefined;
  #connections = new Map<string, Connection>();
  #head = 0;
  #savedSeq = 0;
  #log: Placed[] = [];
  #outbox: { to: string; message: ServerMessage; gate: number }[] = [];

  private constructor(id: string, leads: boolean) {
    this.id = id;
    this.#channel = new BroadcastChannel(channelName(id));
    this.#channel.addEventListener('message', (event: MessageEvent<Wire>) =>
      this.#heard(event.data),
    );
    this.#state = {
      role: leads ? 'order' : 'device',
      saving: false,
      failed: false,
      update: false,
      readOnly: false,
    };
  }

  /**
   * Joins the tabs that have the file open: holds the order at once if none does, else waits
   * for it. `undefined` where the browser has no channels or locks: the file is edited alone.
   */
  static async join(id: string): Promise<TabSession | undefined> {
    if (typeof BroadcastChannel === 'undefined' || navigator.locks === undefined) return undefined;
    let release: (() => void) | undefined;
    const held = await new Promise<boolean>((resolve) => {
      void navigator.locks.request(lockName(id), { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise<void>((done) => (release = done));
      });
    });
    const session = new TabSession(id, held);
    session.#release = release;
    if (!held) session.#wait();
    return session;
  }

  get state(): SyncState {
    return this.#state;
  }

  get headSeq(): number {
    return this.#head;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Where the file was when opened, read after joining (so after the lock, when held). */
  opened(opened: Opened): void {
    this.#opened = opened;
    if (opened.role === 'device') this.#unclaimed = opened.confirmed;
  }

  attach(port: SyncPort): () => void {
    this.#port = port;
    const opened = this.#opened;
    if (opened?.role === 'order') {
      this.#lead(opened.base, opened.log);
      port.lead(opened.base, []);
      this.#announce();
    } else if (opened?.role === 'device' && this.#unclaimed !== undefined) {
      this.#follow(port, this.#unclaimed, opened.seq);
      this.#unclaimed = undefined;
      if (this.#granted) void this.#takeOver();
    }
    return () => {
      this.#port = undefined;
    };
  }

  made(envelope: Envelope, reverse: Op[]): void {
    this.#device?.made(envelope, reverse);
  }

  placedHere(envelope: Envelope): void {
    const placed = this.#placed(envelope);
    this.#server?.placed(placed);
  }

  saved(seq: number): void {
    this.#savedSeq = Math.max(this.#savedSeq, seq);
    this.#flush();
  }

  async leave(): Promise<void> {
    if (this.#left) return;
    this.#left = true;
    this.#waiting.abort();
    const port = this.#port;
    if (this.#state.role === 'order' && port !== undefined) await port.flushed();
    this.#flush();
    this.post({ kind: 'bye', tab: this.tab });
    this.#stopDevice?.();
    this.#device?.dispose();
    this.#device = undefined;
    this.#unclaimed?.free();
    this.#unclaimed = undefined;
    this.#channel.close();
    this.#release?.();
  }

  post(wire: Wire): void {
    if (!this.#left || wire.kind === 'bye' || wire.kind === 'server')
      broadcast(this.#channel, wire);
  }

  /** Holding the order: another tab's change, placed on the editor's workbook. */
  placeOther(envelope: Envelope): void {
    const port = this.#port;
    if (port === undefined) throw new CoreError('closing', 'The file is being closed.');
    port.place(envelope);
    this.#placed(envelope);
  }

  since(seq: number): Placed[] | undefined {
    const first = this.#log[0];
    if (seq === this.#head) return [];
    if (first === undefined || seq < first.seq - 1) return undefined;
    return this.#log.filter((placed) => placed.seq > seq);
  }

  file(): string {
    const port = this.#port;
    if (port === undefined) throw new CoreError('closing', 'The file is being closed.');
    return port.view.toJson();
  }

  seqOf(id: string): number | undefined {
    return this.#log.find((placed) => placed.envelope.id === id)?.seq;
  }

  #placed(envelope: Envelope): Placed {
    this.#head += 1;
    const placed = { seq: this.#head, envelope };
    this.#log.push(placed);
    if (this.#log.length > KEPT) this.#log.splice(0, this.#log.length - KEPT);
    return placed;
  }

  #set(next: Partial<SyncState>): void {
    const state = { ...this.#state, ...next };
    if (
      state.role === this.#state.role &&
      state.saving === this.#state.saving &&
      state.failed === this.#state.failed &&
      state.update === this.#state.update
    ) {
      return;
    }
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  #heard(wire: Wire): void {
    if (this.#left) return;
    const leads = this.#state.role === 'order' && this.#server !== undefined;
    switch (wire.kind) {
      case 'who':
        if (leads) this.#announce();
        break;
      case 'leader':
        if (!leads) this.#transport.leads(wire.tab);
        break;
      case 'bye':
        if (leads) {
          this.#connections.get(wire.tab)?.close();
          this.#connections.delete(wire.tab);
        } else if (wire.tab === this.#transport.leader) this.#transport.lost();
        break;
      case 'client': {
        if (!leads || wire.to !== this.tab) return;
        const server = this.#server;
        if (server === undefined) return;
        let connection = this.#connections.get(wire.from);
        if (connection === undefined) {
          const to = wire.from;
          connection = server.connect((message) => {
            this.#outbox.push({ to, message, gate: this.#head });
            this.#flush();
          });
          this.#connections.set(to, connection);
        }
        connection.receive(wire.message);
        break;
      }
      case 'server':
        if (!leads && wire.to === this.tab && wire.from === this.#transport.leader) {
          this.#transport.deliver(wire.message);
        }
        break;
    }
  }

  /** Sends what is saved, in order. */
  #flush(): void {
    while (this.#outbox[0] !== undefined && this.#outbox[0].gate <= this.#savedSeq) {
      const { to, message } = this.#outbox[0];
      this.#outbox.shift();
      broadcast(this.#channel, { kind: 'server', from: this.tab, to, message } satisfies Wire);
    }
  }

  #announce(): void {
    this.post({ kind: 'leader', tab: this.tab });
  }

  #lead(base: number, log: Placed[]): void {
    this.#head = base;
    this.#savedSeq = base;
    this.#log = log.filter((placed) => placed.seq <= base);
    this.#server = new OrderServer(new TabOrder(this), {
      // A tab of a newer version: this one reloads, and that one takes the order over.
      newer: () => this.#set({ update: true }),
    });
    this.#set({ role: 'order', saving: false });
  }

  #follow(port: SyncPort, confirmed: Workbook, seq: number): void {
    const device = new DeviceCopy({
      file: this.id,
      confirmed,
      seq,
      view: port.view,
      shown: port.shown,
    });
    this.#device = device;
    const update = () =>
      this.#set({
        saving: device.status.pending > 0,
        update: device.status.stopped === 'update',
      });
    const unsubscribe = device.subscribe(update);
    device.connect(this.#transport);
    this.#stopDevice = () => {
      unsubscribe();
      device.disconnect();
    };
    this.post({ kind: 'who', tab: this.tab });
  }

  /** Waits for the order: given it when the tab holding it closes. */
  #wait(): void {
    navigator.locks
      .request(lockName(this.id), { signal: this.#waiting.signal }, () => {
        this.#granted = true;
        if (this.#device !== undefined) void this.#takeOver();
        return new Promise<void>((done) => (this.#release = done));
      })
      .catch((cause: unknown) => {
        // Closed before the order came: nothing to take over.
        if (!(cause instanceof DOMException && cause.name === 'AbortError')) throw cause;
      });
  }

  /** The tab holding the order closed: this one catches up from storage and holds it. */
  async #takeOver(): Promise<void> {
    const device = this.#device;
    // A tab that must update leaves the order to one that need not.
    if (device === undefined || this.#left || device.status.stopped !== undefined) return;
    this.#stopDevice?.();
    this.#transport.lost();
    const { file, changes } = await readSheet(this.id);
    if (this.#left || file.kind !== 'sheet') return;
    const copySeq = file.seq ?? 0;
    const last = file.lastSeq ?? copySeq;
    if (device.seq < copySeq || device.seq > last) {
      // What it missed is in the saved copy: the copy as stored is taken whole.
      using stored = opening(file.content, changes);
      device.receive({
        type: 'welcome',
        head: last,
        snapshot: { seq: last, file: stored.toJson() },
        changes: [],
      });
    } else {
      changes.forEach((envelope, i) => {
        device.receive({ type: 'change', placed: { seq: copySeq + i + 1, envelope } });
      });
    }
    const port = this.#port;
    if (port === undefined || this.#left) return;
    this.#lead(
      device.seq,
      changes.map((envelope, i) => ({ seq: copySeq + i + 1, envelope })),
    );
    port.lead(device.seq, device.pendingWithReverses);
    this.#device = undefined;
    device.dispose();
    this.#announce();
  }
}
