// The shape every engine handle shares (`Document`, `Sheets`, `Canvas`, `Deck`): what a workbook
// needs to hold an engine as a tab, as `usual_base::TabEngine` is in Rust (docs/vision.md).

import type { Author, LinkAddress, LinkValue, Time } from '../wasm-book/usual_wasm_book.js';
import type { AssetStore } from './assets.ts';
import type { CheckpointDelta } from './checkpoint.ts';

export type { LinkAddress, LinkValue };

/** What a handle is opened with. */
export type OpenOptions = {
  /** Where the handle finds and keeps asset bytes: the workbook's store, shared by its tabs.
   * Default: a new store of the handle's own. */
  assets?: AssetStore;
};

/** The change a part's operations are applied under (CHANGE-ENV-001). */
export type PartContext = {
  /** Who made the change. */
  author: Author;
  /** When, in the workbook's timezone (CHANGE-SAME-001). */
  time: Time;
  /** The change's ID: random numbers and new IDs are worked out from it (CHANGE-SAME-002). When
   * a refused change is undone, the engine's latest change before it, which may be none. */
  changeId: string | undefined;
  /** The change was accepted elsewhere, checked under its author's access there, and is applied
   * without checking it again (CHANGE-SAME-003). */
  accepted?: boolean;
  /** The revisions the operations were made against, checked unless `accepted` (CHANGE-LOG-003). */
  ifRevision?: Record<string, number>;
};

/** A part's operations applied: the operations that undo them. */
export type AppliedPart<Op> = { reverse: Op[] };

/**
 * One engine's handle as a workbook holds it as a tab. Each engine's class adds its own reads and
 * richer apply; these are the same for all of them.
 */
export interface EngineHandle<Op, View = unknown, Value = LinkValue> extends Disposable {
  /** The kind of a change's part that carries its operations: `document`, `sheets`, `canvas`
   * or `slides`. */
  readonly kind: string;
  /** The store its asset bytes are kept in (`OpenOptions.assets`). */
  readonly assetStore: AssetStore;
  /** Applies a change's part for it, all or nothing; returns the reverse. */
  applyPart(ops: Op[], ctx: PartContext): AppliedPart<Op>;
  /** What it holds now, read once: a document's blocks, a workbook's sheets, a canvas's pages
   * and frames, a deck's slides. Changing the handle afterwards does not change it; finer reads
   * (a sheet's cells, a frame's elements) are the engine's own methods. */
  view(): View;
  /** Its native file, without asset bytes: they are in `assetStore`. */
  toJson(): string;
  /** A full chunked checkpoint. */
  checkpoint(): CheckpointDelta;
  /**
   * The value a data link to it gives: the anchor or address `at`, in the part `part` for an
   * engine whose tabs are parts of one engine (the sheet's ID for the sheets). Throws
   * `CoreError` `missingAddress` when there is no such place, `wrongKind` when it is no source
   * of links.
   */
  linkValue(part: string | undefined, at: LinkAddress): Value;
  free(): void;
}
