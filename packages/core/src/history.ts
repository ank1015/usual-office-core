// A server file's history, as the server gives it and the app shows it (Review → Show Changes):
// each change the file's room has placed, who made it and when, and what it did, in words and,
// for cells, from what to what. The room writes a change's summary when it places it, from what
// the engine says it changed and reverses (decision 0012), and writes those of changes placed
// before summaries existed the first time they are asked for.
//
//   GET /api/files/:id/history?before=<seq>&limit=<n>&sheet=<sheet id>&range=<A1 address>
//
// Anyone who may open the file may read its history. Entries come newest first, at most `limit`
// (default 50, at most 200), placed before `before` (default: after the head, so the newest).
// With `sheet`, only the entries that changed that sheet; with `range` too (`B2`, `A1:D30`),
// only those that changed a cell in it, by the cells' places when the change was made. Undo and
// restoring a version are changes too, and are listed.
//
// This file is the only definition of these types (the items' come from the engine, which works
// them out): the server (apps/server) and the app both use them.

import type { Author, SummaryItem } from '../wasm/usual_wasm.js';
import type { AgentBrand } from './protocol.ts';

/**
 * What a change did, in parts, and one cell a change set, before and after: the engine's types
 * (`crates/core/src/history.rs`, which says each field), as it works them out when the room places
 * a change. Their shape is as this file had it written out before they were the engine's.
 */
export type { CellChange, CellShown, SummaryItem } from '../wasm/usual_wasm.js';

export type HistoryEntry = {
  seq: number;
  /** The envelope's ID. */
  id: string;
  /** When the room placed it: milliseconds since 1970. */
  at: number;
  /** Who it is credited to: a person, a guest, or an agent for a person. */
  author: Author;
  /** The agent's, when the server knows it to be Claude or ChatGPT (`AgentBrand`). */
  brand?: AgentBrand | undefined;
  items: SummaryItem[];
  /** It undid an earlier change (by its reverses), or restored a version. */
  undo?: boolean | undefined;
  restore?: boolean | undefined;
};

export type HistoryPage = {
  /** The file's head: the newest change's `seq`. */
  head: number;
  entries: HistoryEntry[];
  /** There are older entries: ask again with `before` = the last entry's `seq`. */
  more: boolean;
};
