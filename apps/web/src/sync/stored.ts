// A spreadsheet that is also on a server (`SheetFile.server`): this browser is a device of its
// room's order (`device.ts`), over the room's WebSocket (`transportFor`), and keeps its copy in
// IndexedDB (`saveSynced`), so that it opens, and can be changed, offline, and what it changed
// is sent once it is back. Until connected, its changes stay on this device.
//
// As stored, its changes up to `server.holds` are the order's: held by the server's copy at
// `server.seq` (a backup's), or placed after it (`server.placed` of them, kept by this client).
// The confirmed copy is the saved copy with those, at `server.seq + server.placed`. The changes
// after are this device's own, not placed yet.

import type { Envelope, Op, Workbook } from '@usual-office/core';
import type { Placed, Transport } from '@usual-office/core/protocol';

import { opening } from '../file/opening.ts';
import { saveSynced, type ServerLink, type SheetFile } from '../storage.ts';
import { DeviceCopy, type Keeper } from './device.ts';
import { PeerStore } from './peers.ts';
import { PresenceSender } from './presence.ts';
import { transportFor } from './serverFiles.ts';
import type { PresenceLink, Sync, SyncPort, SyncState } from './session.ts';

/** How many of the order's changes are kept after the saved copy before it is renewed. */
const RENEW_PLACED = 500;
/** The room's close code when the device's copy is ahead of its order. */
const OUT_OF_SYNC = 4009;

export type ServerSheet = SheetFile & { server: ServerLink };

export class ServerSession implements Sync, Keeper {
  /** The workbook the editor shows: the confirmed copy, with the pending changes on it. */
  readonly view: Workbook;
  /**
   * Where this tab is, sent through the device once it is attached, and where the others are.
   * Each tab of the file has its own connection, and says where it is itself.
   */
  readonly presence: PresenceLink;
  readonly #file: ServerSheet;
  #confirmed: Workbook | undefined;
  #seq: number;
  #pending: Envelope[];
  #keeps: boolean;
  #device: DeviceCopy | undefined;
  #transport: Transport | undefined;
  #state: SyncState;
  #listeners = new Set<() => void>();
  #placedListeners = new Set<(seq: number) => void>();
  #saves = Promise.resolve();
  #saving = 0;
  /** Placed changes not saved yet: a failed save's are saved with the next. */
  #unsaved: Envelope[] = [];
  #sinceCopy: number;

  /**
   * `changes` are those after the file's saved copy, as stored. `keeps`: this tab keeps the
   * file's copy (it holds the file's lock); others' changes are kept once the order has them.
   */
  constructor(file: ServerSheet, changes: readonly Envelope[], keeps: boolean) {
    this.#file = file;
    const copy = file.seq ?? 0;
    const order = Math.max(file.server.holds ?? 0, copy);
    const held = changes.slice(0, order - copy);
    this.#pending = changes.slice(order - copy);
    this.#confirmed = opening(file.content, held);
    this.view = opening(file.content, held);
    this.#seq = file.server.seq + (file.server.placed ?? 0);
    this.#sinceCopy = held.length;
    this.#keeps = keeps;
    this.presence = {
      here: new PresenceSender((presence) => this.#device?.presence(presence)),
      peers: new PeerStore(),
    };
    this.#state = {
      role: 'device',
      saving: false,
      failed: false,
      update: false,
      readOnly: file.server.role === 'view',
      cloud: changes.length > held.length ? 'saving' : 'saved',
    };
  }

  get state(): SyncState {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  onPlaced = (listener: (seq: number) => void): (() => void) => {
    this.#placedListeners.add(listener);
    return () => this.#placedListeners.delete(listener);
  };

  attach(port: SyncPort): () => void {
    const confirmed = this.#confirmed;
    if (confirmed === undefined) return () => undefined;
    this.#confirmed = undefined;
    const device = new DeviceCopy({
      file: this.#file.server.id,
      confirmed,
      seq: this.#seq,
      view: port.view,
      pending: this.#pending,
      shown: port.shown,
      peers: this.presence.peers,
      ...(this.#keeps ? { keeper: this } : {}),
    });
    this.#device = device;
    // Said before the editor was attached.
    device.presence(this.presence.here.current);
    device.onPlaced((seq) => {
      for (const listener of this.#placedListeners) listener(seq);
    });
    device.subscribe(() => {
      const { role, stopped, pending } = device.status;
      this.#set({
        cloud: pending > 0 ? 'saving' : 'saved',
        update: stopped === 'update',
        readOnly:
          role === undefined
            ? this.#file.server.role === 'view'
            : role === 'view' || stopped === 'view_only',
      });
    });
    const transport = transportFor(this.#file.server.id, {
      // The room has not this copy: its whole file is asked for.
      closed: (code) => {
        if (code === OUT_OF_SYNC) device.lose();
      },
    });
    this.#transport = transport;
    device.connect(transport);
    return () => undefined;
  }

  made(envelope: Envelope, reverse: Op[]): void {
    this.#device?.made(envelope, reverse);
  }

  placedHere(): void {
    // The room holds the order.
  }

  saved(): void {
    // The device keeps itself (`keep`).
  }

  keep(device: DeviceCopy, placed: Placed[], whole: boolean): void {
    this.#unsaved.push(...placed.map((p) => p.envelope));
    this.#sinceCopy += placed.length;
    const renew = whole || this.#sinceCopy >= RENEW_PLACED;
    const copy = renew ? { content: device.confirmedFile(), seq: device.seq } : undefined;
    if (renew) this.#sinceCopy = 0;
    const pending = device.pending;
    this.#saving += 1;
    this.#set({ saving: true });
    this.#saves = this.#saves.then(async () => {
      const writing = this.#unsaved.slice();
      try {
        await saveSynced(this.#file.id, {
          // A copy holds them all.
          placed: copy === undefined ? writing : [],
          pending,
          ...(copy === undefined ? {} : { copy }),
        });
        this.#unsaved.splice(0, writing.length);
        this.#saving -= 1;
        this.#set({ saving: this.#saving > 0, failed: false });
      } catch {
        // Shown as not saved; the next change saves these again, with its own.
        this.#saving -= 1;
        this.#set({ saving: this.#saving > 0, failed: true });
      }
    });
  }

  async leave(): Promise<void> {
    this.presence.here.stop();
    this.presence.peers.stop();
    this.#transport?.close();
    await this.#saves;
    this.#device?.dispose();
    this.#device = undefined;
    this.#confirmed?.free();
  }

  #set(next: Partial<SyncState>): void {
    const state = { ...this.#state, ...next };
    if (
      state.saving === this.#state.saving &&
      state.failed === this.#state.failed &&
      state.update === this.#state.update &&
      state.readOnly === this.#state.readOnly &&
      state.cloud === this.#state.cloud
    ) {
      return;
    }
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}
