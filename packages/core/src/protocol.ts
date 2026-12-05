// How a device and the server that orders a workbook's changes talk (decision 0009,
// docs/plans/collaboration.md): the messages, and the transport they go over. The server keeps
// one order of changes per workbook, numbered from 1 (`seq`); a device keeps the workbook as the
// order has placed it (its confirmed copy, at some `seq`) and its own changes not yet placed.
//
// - A device sends one change at a time (`submit`), with the `seq` its confirmed copy is at.
// - The server places it only if that is the last placed (`base` = its head): it applies it,
//   numbers it, answers `ack` to its device and sends `change` to every other device. A change
//   based on an older copy is answered `stale`; the device has had (or is about to have) the
//   changes it missed as `change`s, moves its pending changes past them, and sends again.
// - A change the engine refuses is answered `refused`, and is dropped by its device.
// - The server refuses changes from an engine older than it accepts (`update`): the device
//   updates the app before it sends again. A device does not apply a change from a newer engine
//   than its own: it updates first.
// - Before `welcome`, and again when the owner changes what it may do, the server says who the
//   device is to it (`joined`): the author its changes are credited to, which the server sets on
//   every change it places whatever the envelope said, and whether it may change the workbook.
//
// - Where each one is (presence) is not a change: the server keeps none of it and orders none of
//   it. A device says where it is (`presence`) when that changes, and the server passes it on to
//   every other device with the file open (`peer`), with who it is; it sends all of them at once
//   to a device that joins (`peers`), and says when one goes (`peer_left`). An agent's
//   presence is the server's own: where its tools read or write.
//
// Messages are JSON. This file is the only definition of them: the server (apps/server) and the
// devices (the app) both use it.

import type { Author, Envelope, Range } from '../wasm/usual_wasm.js';

/**
 * A place in a sheet that does not depend on how it is drawn (zoom, scroll, column widths): a
 * cell, and where in it, from its top-left corner (0) to its bottom-right (1).
 */
export type GridPoint = { row: number; col: number; x: number; y: number };

/** A place in a document's text: a paragraph's ID and an offset in its text, in UTF-16. */
export type TextPlace = { paragraph: string; at: number };

/** Where someone is in a workbook. */
export type Presence = {
  /** The sheet's ID. */
  sheet: string;
  /** The selection: its ranges, the last the one the active cell is in. */
  ranges: Range[];
  active: { row: number; col: number };
  /**
   * The mouse over the grid, for people: absent while it is not over it. Sent at most ten
   * times a second, and only while it moves.
   */
  pointer?: GridPoint | undefined;
  /** On a page (decision 0022): the ID of the element selected in Edit mode, if one is. */
  element?: string | undefined;
  /**
   * In a document (decision 0029): the selection's two ends, the caret at `focus`. The sheet's
   * own fields are still sent (A1), so that a device that does not know this reads it as being
   * on the tab, as its dot shows.
   */
  text?: { anchor: TextPlace; focus: TextPlace } | undefined;
};

/**
 * An agent whose app the server knows for sure: Claude on claude.ai, ChatGPT on chatgpt.com —
 * signed in through OAuth with its code sent to that site (decision 0019). The app shows their
 * own mark for these only; any other agent, whatever it calls itself, shows as itself.
 */
export type AgentBrand = 'claude' | 'chatgpt';

/** Someone else with the file open, as the server tells of them. */
export type Peer = {
  /**
   * Their connection (or, for an agent, its connection to the server's MCP): two tabs of one
   * person are two peers with the same author, which the app shows as one.
   */
  id: string;
  /** As their changes are credited: a person, a guest, or an agent for a person. */
  author: Author;
  kind: 'person' | 'guest' | 'agent';
  /** Where they are; absent until they say. */
  presence?: Presence | undefined;
  /** An agent the server knows to be Claude's or ChatGPT's. */
  brand?: AgentBrand | undefined;
  /** What an agent did there last: read the cells, or wrote them. People have none. */
  activity?: 'read' | 'write' | undefined;
  /** When the server last heard from them: milliseconds since 1970. */
  at: number;
};

/** A change as the order has placed it. */
export type Placed = { seq: number; envelope: Envelope };

/** From a device to the server. */
export type ClientMessage =
  /**
   * The first message on a connection: which workbook, the `seq` of the device's confirmed copy
   * (0 for none), and its engine's version.
   */
  | {
      type: 'hello';
      file: string;
      seq: number;
      engine: string;
      /**
       * The ID of the change it sent last and had no answer to (the connection closed first),
       * if any: the server may have placed it. Added after the first version of this file.
       */
      unanswered?: string | undefined;
    }
  /** A change made on top of the confirmed copy at `base`. */
  | { type: 'submit'; envelope: Envelope; base: number }
  /** Where this device is now; `null`: nowhere (it closed the file's view, or went idle). */
  | { type: 'presence'; presence: Presence | null };

/** From the server to a device. */
export type ServerMessage =
  /**
   * Who the device is to the server: the author its placed changes carry (its account, or the
   * name a guest typed), and whether it may `submit` (`edit`) or only receive (`view`).
   */
  | { type: 'joined'; author: Author; role: 'edit' | 'view' }
  /**
   * The answer to `hello`: the changes placed after the device's `seq`, or, when there are too
   * many or the device has no copy, the workbook's file at `seq` and the changes after it.
   */
  | {
      type: 'welcome';
      head: number;
      snapshot?: { seq: number; file: string } | undefined;
      changes: Placed[];
      /**
       * With a snapshot: the `seq` at which the `hello`'s unanswered change was placed, when it
       * was (the snapshot then holds it, and the device drops it). Without one, the change is
       * among `changes`, by its ID. Added after the first version of this file.
       */
      unanswered?: number | undefined;
    }
  /** The device's own change, placed at `seq`. */
  | { type: 'ack'; id: string; seq: number }
  /** Another device's change, placed at `seq`. */
  | { type: 'change'; placed: Placed }
  /** The device's change was based on an older copy than the server's `head`: move it and resend. */
  | { type: 'stale'; id: string; head: number }
  /** The engine refused the device's change: it is dropped. */
  | { type: 'refused'; id: string; code: string; message: string }
  /** The device's engine is older than the server accepts: update the app. */
  | { type: 'update'; engine: string }
  /** The device may not do what it asked (signed out, no access, view only). */
  | { type: 'denied'; reason: 'signed_out' | 'no_access' | 'view_only' }
  /** Everyone else with the file open, right after `welcome`. */
  | { type: 'peers'; peers: Peer[] }
  /** Someone else came, or moved, or (an agent) worked somewhere. */
  | { type: 'peer'; peer: Peer }
  /** Someone else's connection closed. */
  | { type: 'peer_left'; id: string };

/** How messages go between a device and the server: a WebSocket, or a stand-in in tests. */
export interface Transport {
  send(message: ClientMessage): void;
  /** Calls `listener` with each message from the server; returns how to stop. */
  onMessage(listener: (message: ServerMessage) => void): () => void;
  /** Calls `listener` when the connection opens or closes; returns how to stop. */
  onStatus(listener: (status: 'open' | 'closed') => void): () => void;
  close(): void;
}
