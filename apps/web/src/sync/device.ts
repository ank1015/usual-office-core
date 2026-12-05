// A device's copy of a workbook whose changes a server puts in order (decision 0009; the plan's
// phase 2; the messages are packages/core/src/protocol.ts). It is the confirmed workbook, as
// the order has placed it up to `seq`, and the device's own changes not placed yet (pending)
// on top: what the person sees, `view`, is always the confirmed copy with the pending changes
// applied.
//
// - A change made here is applied to `view` at once (by the editor), and is pending. One at a
//   time is sent (`submit`, on the confirmed copy's `seq`); `ack` places it: it goes on the
//   confirmed copy.
// - Another device's change (`change`) goes on the confirmed copy. On `view`, the pending
//   changes are undone (by their reverses), it is applied, and the pending ones are applied
//   again, each moved past it by the engine's transform, read on the workbook as it stood
//   after the pending ones before it (decision 0011). The editor moves its undo steps past it
//   too, before `view` changes (`Shown.receive`).
// - `stale`: the sent change was based on an older copy. The changes it missed come (or came)
//   as `change`s and move it; it is sent again once the copy is at the server's head.
// - `refused`: the engine refused it on the server; it is taken off `view`, and the editor
//   shows why.
// - A change from a newer engine than this one is not applied, nor is anything after it: the
//   app must be updated (`update` too). Nor after `denied`.
// - `joined` says whether it may change the workbook: with `view`, nothing is sent.
//
// When `view` and the confirmed copy cannot be kept so (an undo refused, a change the server
// placed refused here, a change missed), the device asks the server for its whole file again.
//
// Where this device is (`presence`) is sent once the server has said who else is there
// (`peers`, after `welcome`), and again on each connection: a server that says nothing of the
// others does not pass presence on, and may not take it. Who else is there (`peers`, `peer`, `peer_left`) goes to `Peers`, which forgets
// them when the connection closes. Neither is a change: nothing of it touches the copies.

import {
  type Author,
  type Changed,
  CoreError,
  engineVersion,
  type Envelope,
  type Op,
  Workbook,
} from '@usual-office/core';
import type { Peer, Placed, Presence, ServerMessage, Transport } from '@usual-office/core/protocol';

import { inPlace } from './moving.ts';

/** A change of this device's not placed yet, and what undoes it on `view`. */
export type Pending = { envelope: Envelope; reverse: Op[] };

/** What shows the device's workbook: the editor. */
export interface Shown {
  /**
   * Others' changes are about to change the workbook: `past` is what they do to it as it is
   * now (what undo would do is moved past it), and `change` makes the change, giving what
   * changed.
   */
  receive(past: Op[], change: () => Changed[]): void;
  /** A change made here was refused, and is no longer on the workbook. */
  refused(envelope: Envelope, cause: CoreError): void;
}

/** What keeps the device's copy (in IndexedDB), told after each change to it. */
export interface Keeper {
  /** `placed` went on the confirmed copy; `whole` when the copy was replaced. */
  keep(device: DeviceCopy, placed: Placed[], whole: boolean): void;
}

/** What is told of the others with the file open (`peers.ts`). */
export interface Peers {
  /** Who this device is to the server. */
  joined(author: Author): void;
  all(peers: readonly Peer[]): void;
  peer(peer: Peer): void;
  left(id: string): void;
  /** The connection closed. */
  clear(): void;
}

/** Why the device stopped: its engine must be updated, or the server denied it. */
export type Stopped = 'update' | 'signed_out' | 'no_access' | 'view_only';

export type DeviceStatus = {
  /** Connected, and caught up with the server. */
  connected: boolean;
  /** What the server said it may do (`joined`); `undefined` until it said. */
  role: 'edit' | 'view' | undefined;
  /** How many of its changes are not placed yet. */
  pending: number;
  stopped: Stopped | undefined;
};

const versionParts = (version: string) =>
  version.split('.').map((part) => Number.parseInt(part) || 0);

/** Whether `engine` is a newer version than `than` (both `major.minor.patch`). */
export function newerEngine(engine: string, than: string): boolean {
  const [a, b] = [versionParts(engine), versionParts(than)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** An envelope of this device's own making, not sent: to undo pending changes on `view`. */
function local(of: Envelope, suffix: string, ops: Op[]): Envelope {
  return { ...of, id: `${of.id}~${suffix}`, ops };
}

export class DeviceCopy {
  readonly file: string;
  /** What the person sees: the confirmed copy and the pending changes. The editor's workbook. */
  readonly view: Workbook;
  #confirmed: Workbook;
  #seq: number;
  #pending: Pending[] = [];
  #shown: Shown;
  #keeper: Keeper | undefined;
  #peers: Peers | undefined;
  /** Where this device is, as last said; `undefined` until said. */
  #presence: Presence | null | undefined;
  /** The server told of the others on this connection: it takes presence. */
  #hearsPresence = false;
  #transport: Transport | undefined;
  #unsubscribe: (() => void)[] = [];
  #open = false;
  #welcomed = false;
  /** The ID of the change sent on this connection and not answered yet. */
  #inFlight: string | undefined;
  /** The ID of the change sent last and not answered, on this connection or one closed. */
  #unanswered: string | undefined;
  /** After `stale`: sent again once the confirmed copy is at this `seq`. */
  #waitFor = 0;
  /** The copy is not what the server has: the next `hello` asks for its whole file. */
  #lost = false;
  #stopped: Stopped | undefined;
  #role: 'edit' | 'view' | undefined;
  #status: DeviceStatus = { connected: false, role: undefined, pending: 0, stopped: undefined };
  #listeners = new Set<() => void>();
  #placedListeners = new Set<(seq: number) => void>();

  /**
   * `confirmed` is the workbook at `seq`, and `view` another copy of it (it is changed in
   * place); `pending` are the changes made on it and not placed, which are applied to `view`.
   */
  constructor(options: {
    file: string;
    confirmed: Workbook;
    seq: number;
    view: Workbook;
    pending?: readonly Envelope[];
    shown: Shown;
    keeper?: Keeper;
    peers?: Peers;
  }) {
    this.file = options.file;
    this.#confirmed = options.confirmed;
    this.#seq = options.seq;
    this.view = options.view;
    this.#shown = options.shown;
    this.#keeper = options.keeper;
    this.#peers = options.peers;
    const pending = options.pending ?? [];
    if (pending.length > 0) {
      // Shown as it changes: the editor may have drawn `view` already.
      this.#shown.receive([], () => {
        const changed: Changed[] = [];
        for (const envelope of pending) {
          try {
            const applied = this.view.applyEnvelope(envelope);
            this.#pending.push({ envelope, reverse: applied.reverse });
            changed.push(applied.changed);
          } catch (refused) {
            if (!(refused instanceof CoreError)) throw refused;
          }
        }
        return changed;
      });
    }
    this.#emit();
  }

  /** The `seq` of the confirmed copy: the last change the order placed that it holds. */
  get seq(): number {
    return this.#seq;
  }

  /** The changes made here and not placed yet, in order. */
  get pending(): Envelope[] {
    return this.#pending.map(({ envelope }) => envelope);
  }

  /** The pending changes with what undoes each on `view`: for a tab taking the order over. */
  get pendingWithReverses(): readonly Pending[] {
    return this.#pending;
  }

  /** The confirmed copy's file. */
  confirmedFile(): string {
    return this.#confirmed.toJson();
  }

  get status(): DeviceStatus {
    return this.#status;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Calls `listener` with the confirmed copy's new `seq` each time the order's changes (this
   * device's own or others') went on it: what shows a file's history as it grows.
   */
  onPlaced(listener: (seq: number) => void): () => void {
    this.#placedListeners.add(listener);
    return () => this.#placedListeners.delete(listener);
  }

  /** A change made on `view` (applied, with what undoes it): it is sent when it can be. */
  made(envelope: Envelope, reverse: Op[]): void {
    this.#pending.push({ envelope, reverse });
    this.#keeper?.keep(this, [], false);
    this.#send();
    this.#emit();
  }

  /** Talks to the server over `transport`, which is not open yet: `hello` when it opens. */
  connect(transport: Transport): void {
    this.disconnect();
    this.#transport = transport;
    this.#unsubscribe = [
      transport.onMessage((message) => this.receive(message)),
      transport.onStatus((status) => {
        this.#open = status === 'open';
        this.#welcomed = false;
        this.#inFlight = undefined;
        this.#hearsPresence = false;
        if (this.#open) this.#hello();
        else this.#peers?.clear();
        this.#emit();
      }),
    ];
  }

  disconnect(): void {
    if (this.#open) this.#peers?.clear();
    for (const stop of this.#unsubscribe) stop();
    this.#unsubscribe = [];
    this.#transport = undefined;
    this.#open = false;
    this.#welcomed = false;
    this.#hearsPresence = false;
    this.#inFlight = undefined;
    this.#emit();
  }

  /** Where this device is now (`null`: nowhere): sent when connected, and on each connection. */
  presence(presence: Presence | null): void {
    this.#presence = presence;
    this.#sendPresence();
  }

  /** The server's order does not have this copy (it is ahead of it): the next `hello` asks for its file. */
  lose(): void {
    this.#resync();
  }

  /** Frees the confirmed copy (`view` is its owner's). */
  dispose(): void {
    this.disconnect();
    this.#confirmed.free();
  }

  /** A message from the server. */
  receive(message: ServerMessage): void {
    if (this.#stopped !== undefined) return;
    const seq = this.#seq;
    switch (message.type) {
      case 'joined':
        this.#role = message.role;
        this.#peers?.joined(message.author);
        this.#send();
        break;
      case 'welcome': {
        if (message.snapshot !== undefined) {
          this.#lost = false;
          // The change whose answer was lost was placed: the snapshot holds it.
          if (
            message.unanswered !== undefined &&
            this.#pending[0]?.envelope.id === this.#unanswered
          ) {
            this.#pending.shift();
          }
          this.#reset(message.snapshot.file, message.snapshot.seq);
        }
        this.#unanswered = undefined;
        const caughtUp = message.changes.every((placed) => this.#placed(placed));
        if (caughtUp && this.#stopped === undefined) {
          this.#welcomed = true;
          this.#send();
        }
        break;
      }
      case 'ack': {
        const first = this.#pending[0];
        if (first?.envelope.id !== message.id || this.#inFlight !== message.id) return;
        if (message.seq <= this.#seq) {
          // Placed before, its answer lost: the server's file this copy was given holds it.
          this.#inFlight = undefined;
          this.#unanswered = undefined;
          this.#remove(undefined);
          this.#keeper?.keep(this, [], false);
          this.#send();
          break;
        }
        if (message.seq !== this.#seq + 1) return this.#resync();
        this.#confirm({ seq: message.seq, envelope: first.envelope });
        break;
      }
      case 'change':
        this.#placed(message.placed);
        break;
      case 'stale':
        if (this.#inFlight !== message.id) return;
        this.#inFlight = undefined;
        this.#unanswered = undefined;
        this.#waitFor = message.head;
        this.#send();
        break;
      case 'refused':
        if (this.#inFlight !== message.id) return;
        this.#inFlight = undefined;
        this.#unanswered = undefined;
        if (this.#pending[0]?.envelope.id === message.id) {
          this.#remove(new CoreError(message.code, message.message));
          this.#keeper?.keep(this, [], false);
        }
        this.#send();
        break;
      case 'update':
        this.#stopped = 'update';
        break;
      case 'denied':
        this.#stopped = message.reason;
        break;
      case 'peers':
        this.#peers?.all(message.peers);
        if (!this.#hearsPresence) {
          this.#hearsPresence = true;
          // A new connection: the server knows nothing of where this device is.
          if (this.#presence !== null) this.#sendPresence();
        }
        break;
      case 'peer':
        this.#peers?.peer(message.peer);
        break;
      case 'peer_left':
        this.#peers?.left(message.id);
        break;
    }
    if (this.#seq !== seq) for (const listener of this.#placedListeners) listener(this.#seq);
    this.#emit();
  }

  /** A change the order placed: this device's own, or another's. False when it stopped. */
  #placed(placed: Placed): boolean {
    if (placed.seq <= this.#seq) return true;
    if (placed.seq !== this.#seq + 1) {
      this.#resync();
      return false;
    }
    const { envelope } = placed;
    if (newerEngine(envelope.engine, engineVersion())) {
      this.#stopped = 'update';
      return false;
    }
    if (this.#pending[0]?.envelope.id === envelope.id) return this.#confirm(placed);
    if (!this.#others(envelope)) {
      this.#resync();
      return false;
    }
    this.#seq = placed.seq;
    this.#keeper?.keep(this, [placed], false);
    this.#send();
    return true;
  }

  /** This device's first pending change, placed. */
  #confirm(placed: Placed): boolean {
    try {
      this.#confirmed.applyEnvelope(placed.envelope);
    } catch {
      this.#resync();
      return false;
    }
    this.#seq = placed.seq;
    this.#pending.shift();
    if (this.#inFlight === placed.envelope.id) this.#inFlight = undefined;
    if (this.#unanswered === placed.envelope.id) this.#unanswered = undefined;
    this.#waitFor = 0;
    this.#keeper?.keep(this, [placed], false);
    this.#send();
    return true;
  }

  /**
   * Another device's change: on the confirmed copy, and on `view` under the pending ones,
   * moved past it. False when `view` or the confirmed copy refuses it.
   */
  #others(change: Envelope): boolean {
    const view = this.view;
    let ok = true;
    if (this.#pending.length === 0) {
      this.#shown.receive(change.ops, () => {
        try {
          return [view.applyEnvelope(change).changed];
        } catch {
          ok = false;
          return [];
        }
      });
    } else {
      // Each pending change moved past the change, and the change past it, read on the
      // workbook as it stood after the pending changes before it.
      let past = change.ops;
      let moved = this.#pending.map(({ envelope }) => envelope);
      if (!inPlace(change.ops)) {
        this.#back();
        moved = [];
        for (const pending of this.#pending) {
          try {
            const [mine, theirs] = view.transformSequences(pending.envelope.ops, past);
            moved.push({ ...pending.envelope, ops: mine });
            past = theirs;
            pending.reverse = view.applyEnvelope(pending.envelope).reverse;
          } catch {
            // Undone, it no longer applies: `view` is made again from the server's file.
            return false;
          }
        }
      }
      const refusals: [Envelope, CoreError][] = [];
      this.#shown.receive(past, () => {
        const changed = this.#back();
        try {
          changed.push(view.applyEnvelope(change).changed);
        } catch {
          ok = false;
        }
        this.#pending = [];
        for (const envelope of moved) {
          // All it acted on is gone: nothing is left of it to send.
          if (envelope.ops.length === 0) continue;
          try {
            const applied = view.applyEnvelope(envelope);
            this.#pending.push({ envelope, reverse: applied.reverse });
            changed.push(applied.changed);
          } catch (refused) {
            if (!(refused instanceof CoreError)) throw refused;
            refusals.push([envelope, refused]);
          }
        }
        return changed;
      });
      for (const [envelope, cause] of refusals) this.#shown.refused(envelope, cause);
    }
    if (!ok) return false;
    try {
      this.#confirmed.applyEnvelope(change);
    } catch {
      return false;
    }
    return true;
  }

  /**
   * Undoes the pending changes on `view`, the last first, so that it is the confirmed copy;
   * where an undo is refused, it is made the confirmed copy whole.
   */
  #back(): Changed[] {
    const changed: Changed[] = [];
    for (let i = this.#pending.length - 1; i >= 0; i--) {
      const pending = this.#pending[i];
      if (pending === undefined) continue;
      try {
        changed.push(
          this.view.applyEnvelope(local(pending.envelope, 'back', pending.reverse)).changed,
        );
      } catch {
        const whole: Op = { type: 'replaceWorkbook', file: this.#confirmed.toJson() };
        changed.push(this.view.applyEnvelope(local(pending.envelope, 'whole', [whole])).changed);
        break;
      }
    }
    return changed;
  }

  /**
   * The first pending change taken off `view`: refused by the server (`cause`), or already in
   * the confirmed copy.
   */
  #remove(cause: CoreError | undefined): void {
    const [first, ...rest] = this.#pending;
    if (first === undefined) return;
    const refusals: [Envelope, CoreError][] = cause === undefined ? [] : [[first.envelope, cause]];
    this.#shown.receive([], () => {
      const changed = this.#back();
      this.#pending = [];
      for (const { envelope } of rest) {
        try {
          const applied = this.view.applyEnvelope(envelope);
          this.#pending.push({ envelope, reverse: applied.reverse });
          changed.push(applied.changed);
        } catch (refused) {
          if (!(refused instanceof CoreError)) throw refused;
          refusals.push([envelope, refused]);
        }
      }
      return changed;
    });
    for (const [envelope, error] of refusals) this.#shown.refused(envelope, error);
  }

  /** The confirmed copy replaced by the server's file at `seq`; the pending changes on it. */
  #reset(file: string, seq: number): void {
    const confirmed = Workbook.fromJson(file);
    this.#confirmed.free();
    this.#confirmed = confirmed;
    this.#seq = seq;
    const whole: Op = { type: 'replaceWorkbook', file };
    const pending = this.#pending;
    const refusals: [Envelope, CoreError][] = [];
    this.#shown.receive([whole], () => {
      const template = pending[0]?.envelope;
      const changed: Changed[] = [];
      changed.push(
        this.view.applyEnvelope({
          id: `snapshot~${seq}`,
          device: template?.device ?? 'server',
          count: 0,
          time: template?.time ?? { unixMs: 0, utcOffsetMinutes: 0 },
          author: template?.author ?? { id: 'server', name: 'Server' },
          engine: engineVersion(),
          ops: [whole],
        }).changed,
      );
      this.#pending = [];
      // Made on a copy the server no longer has: applied as they are, if they still can be.
      for (const { envelope } of pending) {
        try {
          const applied = this.view.applyEnvelope(envelope);
          this.#pending.push({ envelope, reverse: applied.reverse });
          changed.push(applied.changed);
        } catch (refused) {
          if (!(refused instanceof CoreError)) throw refused;
          refusals.push([envelope, refused]);
        }
      }
      return changed;
    });
    this.#keeper?.keep(this, [], true);
    for (const [envelope, cause] of refusals) this.#shown.refused(envelope, cause);
  }

  /** Something was missed or does not apply here: the server's whole file is asked for. */
  #resync(): void {
    this.#lost = true;
    if (this.#open) this.#hello();
  }

  #hello(): void {
    this.#welcomed = false;
    this.#inFlight = undefined;
    this.#waitFor = 0;
    this.#transport?.send({
      type: 'hello',
      file: this.file,
      seq: this.#lost ? 0 : this.#seq,
      engine: engineVersion(),
      ...(this.#unanswered === undefined ? {} : { unanswered: this.#unanswered }),
    });
  }

  /** Sends the first pending change, when nothing is in flight and the copy is caught up. */
  #send(): void {
    if (!this.#open || !this.#welcomed || this.#stopped !== undefined) return;
    if (this.#role === 'view') return;
    if (this.#inFlight !== undefined || this.#seq < this.#waitFor) return;
    const first = this.#pending[0];
    if (first === undefined) return;
    this.#inFlight = first.envelope.id;
    this.#unanswered = first.envelope.id;
    this.#transport?.send({ type: 'submit', envelope: first.envelope, base: this.#seq });
  }

  #sendPresence(): void {
    if (!this.#open || !this.#hearsPresence || this.#stopped !== undefined) return;
    if (this.#presence === undefined) return;
    this.#transport?.send({ type: 'presence', presence: this.#presence });
  }

  #emit(): void {
    const status: DeviceStatus = {
      connected: this.#open && this.#welcomed,
      role: this.#role,
      pending: this.#pending.length,
      stopped: this.#stopped,
    };
    const old = this.#status;
    if (
      old.connected === status.connected &&
      old.role === status.role &&
      old.pending === status.pending &&
      old.stopped === status.stopped
    ) {
      return;
    }
    this.#status = status;
    for (const listener of this.#listeners) listener();
  }
}
