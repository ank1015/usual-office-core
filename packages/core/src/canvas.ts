// The canvas engine (spec/canvas): one `Canvas` handle per canvas tab, its operations applied
// in atomic batches with a context, and its reads.

import { CoreError } from './errors.ts';
export { CoreError } from './errors.ts';
import { Canvas as WasmCanvas } from '../wasm/usual_wasm.js';
import type {
  CanvasAnchor as Anchor,
  CanvasApplied as Applied,
  CanvasAssetEntry as AssetEntry,
  CanvasAssetUses as AssetUses,
  CanvasChange as Change,
  CanvasChecked as Checked,
  CanvasCommentCount as CommentCount,
  CanvasCommentsQuery as CommentsQuery,
  CanvasContextInput as Context,
  CanvasDesignContext as DesignContext,
  CanvasDesignContextQuery as DesignContextQuery,
  CanvasFamilyUse as FamilyUse,
  CanvasFontFamily as FontFamily,
  CanvasFrameEntry as FrameEntry,
  CanvasGuide as Guide,
  CanvasLinkView as LinkView,
  CanvasOp as Op,
  CanvasPageEntry as PageEntry,
  CanvasReadingOrderOptions as ReadingOrderOptions,
  CanvasStreamInfo as StreamInfo,
  CanvasSummary as Summary,
  CanvasSummaryQuery as SummaryQuery,
  CanvasThreadView as ThreadView,
  CanvasVersionEntry as VersionEntry,
} from '../wasm/usual_wasm.js';

export type {
  CanvasAnchor as Anchor,
  CanvasApplied as Applied,
  CanvasApproval as Approval,
  CanvasAssetEntry as AssetEntry,
  CanvasAssetUses as AssetUses,
  CanvasAuthor as Author,
  CanvasCause as Cause,
  CanvasChange as Change,
  CanvasChangeKind as ChangeKind,
  CanvasChecked as Checked,
  CanvasCommentAnchor as CommentAnchor,
  CanvasCommentCount as CommentCount,
  CanvasCommentsQuery as CommentsQuery,
  CanvasContextInput as Context,
  CanvasDesignContext as DesignContext,
  CanvasDesignContextQuery as DesignContextQuery,
  CanvasEditSize as EditSize,
  CanvasFamilyUse as FamilyUse,
  CanvasFontFace as FontFace,
  CanvasFontFamily as FontFamily,
  CanvasFrameEntry as FrameEntry,
  CanvasFrameRecord as FrameRecord,
  CanvasGuide as Guide,
  CanvasIssue as Issue,
  CanvasLink as Link,
  CanvasLinkView as LinkView,
  CanvasOp as Op,
  CanvasPageEntry as PageEntry,
  CanvasReadingOrderOptions as ReadingOrderOptions,
  CanvasStreamInfo as StreamInfo,
  CanvasSummary as Summary,
  CanvasSummaryQuery as SummaryQuery,
  CanvasThread as Thread,
  CanvasThreadView as ThreadView,
  CanvasVersionEntry as VersionEntry,
} from '../wasm/usual_wasm.js';

/**
 * The canvas engine's refusals, thrown as Errors whose message is `{ code, message, details? }`
 * as JSON, as `CoreError`s.
 */
function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    let refusal: { code?: unknown; message?: unknown; details?: unknown } | undefined;
    try {
      refusal = JSON.parse(text) as typeof refusal;
    } catch {
      refusal = undefined;
    }
    if (typeof refusal?.code === 'string' && typeof refusal.message === 'string') {
      throw new CoreError(refusal.code, refusal.message, refusal.details);
    }
    const coded = /^\[([a-zA-Z_]+)\] (.*)$/s.exec(text);
    if (coded?.[1] !== undefined && coded[2] !== undefined) throw new CoreError(coded[1], coded[2]);
    throw new CoreError('unknown', text);
  }
}

/** A read the engine returns as JSON. */
function read<T>(fn: () => string): T {
  return JSON.parse(call(fn)) as T;
}

/** An optional argument, sent as JSON. */
const optional = (value: object | undefined) =>
  value === undefined ? undefined : JSON.stringify(value);

/** A batch the engine returns, with each asset's bytes (JSON numbers) as a `Uint8Array`. */
function withBytes(ops: Op[]): Op[] {
  for (const op of ops) {
    if (op.type === 'addAsset' && Array.isArray(op.bytes)) {
      op.bytes = Uint8Array.from(op.bytes as number[]);
    }
  }
  return ops;
}

function applied(json: string): Applied {
  const result = JSON.parse(json) as Applied;
  withBytes(result.reverse);
  if (result.streamReverse !== undefined) withBytes(result.streamReverse);
  return result;
}

/** Byte strings one after another, with where each ends. */
function packed(parts: Uint8Array[]): { data: Uint8Array; lengths: Uint32Array } {
  const lengths = Uint32Array.from(parts, (part) => part.length);
  const data = new Uint8Array(lengths.reduce((sum, length) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return { data, lengths };
}

// Operations cross as JSON, read by the reader the file needs. A property set to `undefined`
// reads as `null`, a lone surrogate as U+FFFD, and each `Uint8Array` crosses beside the JSON,
// named in it as `{ "$bytes": index }`.
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
function opsJson(input: Op | Op[]) {
  const binaries: Uint8Array[] = [];
  const json = JSON.stringify(input, (_key, value: unknown) => {
    if (value === undefined) return null;
    if (value instanceof Uint8Array) {
      binaries.push(value);
      return { $bytes: binaries.length - 1 };
    }
    if (typeof value === 'string') return value.replace(loneSurrogate, '�');
    return value;
  });
  return { json, ...packed(binaries) };
}

/**
 * One canvas tab, held in the engine's memory. Call `free()` (or use `using`) when done with it.
 */
export class Canvas implements Disposable {
  #inner: WasmCanvas;

  private constructor(inner: WasmCanvas) {
    this.#inner = inner;
  }

  /** An empty canvas: one page, `p1`, named "Page 1", and no frames. */
  static create(): Canvas {
    return new Canvas(new WasmCanvas());
  }

  /**
   * The canvas a native file holds. `assetData` gives the bytes of assets the file was written
   * without (`toJson({ assetData: false })`).
   */
  static fromJson(
    json: string,
    assetData?: Map<string, Uint8Array> | Record<string, Uint8Array>,
  ): Canvas {
    const entries =
      assetData === undefined
        ? []
        : assetData instanceof Map
          ? [...assetData]
          : Object.entries(assetData);
    const { data, lengths } = packed(entries.map(([, bytes]) => bytes));
    const ids = entries.map(([id]) => id);
    return new Canvas(call(() => WasmCanvas.fromJson(json, ids, data, lengths)));
  }

  /** The canvas's native file. With `assetData: false`, assets leave out their bytes. */
  toJson(options: { assetData?: boolean } = {}): string {
    return call(() => this.#inner.toJson(options.assetData ?? true));
  }

  /** Applies one operation, or an array as one atomic batch. Apply `reverse` to undo it. */
  apply(input: Op | Op[], context: Context): Applied {
    const { json, data, lengths } = opsJson(input);
    const cx = JSON.stringify(context);
    return applied(call(() => this.#inner.apply(json, data, lengths, cx)));
  }

  /** Runs a batch as `apply` would and undoes it: what it would change, or why it is refused. */
  check(input: Op | Op[], context: Context): Checked {
    const { json, data, lengths } = opsJson(input);
    const cx = JSON.stringify(context);
    return read(() => this.#inner.check(json, data, lengths, cx));
  }

  /** Starts an atomic unit: the batches until `commitUnit` or `rollbackUnit` are one. */
  beginUnit(): void {
    this.#inner.beginUnit();
  }

  /** Ends the innermost unit, with its batches' reverse, changes and issues as one. */
  commitUnit(): Applied {
    return applied(call(() => this.#inner.commitUnit()));
  }

  /** Undoes the innermost unit's batches, returning the changes undoing made. */
  rollbackUnit(): Change[] {
    return read(() => this.#inner.rollbackUnit());
  }

  revision(): number {
    return this.#inner.revision();
  }

  summary(query?: SummaryQuery): Summary {
    return read(() => this.#inner.summary(optional(query)));
  }

  pages(): PageEntry[] {
    return read(() => this.#inner.pages());
  }

  frames(options: { page?: string } = {}): FrameEntry[] {
    return read(() => this.#inner.frames(options.page));
  }

  frame(id: string): FrameEntry {
    return read(() => this.#inner.frame(id));
  }

  /** A frame's HTML source. */
  frameHtml(frame: string): string {
    return call(() => this.#inner.frameHtml(frame));
  }

  guides(page?: string): Guide[] {
    return read(() => this.#inner.guides(page));
  }

  assets(): AssetEntry[] {
    return read(() => this.#inner.assets());
  }

  assetBytes(asset: string): Uint8Array {
    return call(() => this.#inner.assetBytes(asset));
  }

  assetUses(asset: string): AssetUses {
    return read(() => this.#inner.assetUses(asset));
  }

  fonts(): FontFamily[] {
    return read(() => this.#inner.fonts());
  }

  fontFamilies(options: { frame?: string } = {}): FamilyUse[] {
    return read(() => this.#inner.fontFamilies(options.frame));
  }

  versions(frame: string): VersionEntry[] {
    return read(() => this.#inner.versions(frame));
  }

  versionHtml(frame: string, version: string): string {
    return call(() => this.#inner.versionHtml(frame, version));
  }

  readingOrder(page: string, options?: ReadingOrderOptions): string[] {
    return read(() => this.#inner.readingOrder(page, optional(options)));
  }

  streams(): StreamInfo[] {
    return read(() => this.#inner.streams());
  }

  comments(query?: CommentsQuery): ThreadView[] {
    return read(() => this.#inner.comments(optional(query)));
  }

  /** The thread holding a message, by the id of any of its messages. */
  comment(id: string): ThreadView {
    return read(() => this.#inner.comment(id));
  }

  commentCounts(): Record<string, CommentCount> {
    return read(() => this.#inner.commentCounts());
  }

  links(options: { frame?: string } = {}): LinkView[] {
    return read(() => this.#inner.links(options.frame));
  }

  anchors(): Anchor[] {
    return read(() => this.#inner.anchors());
  }

  designContext(query?: DesignContextQuery): DesignContext {
    return read(() => this.#inner.designContext(optional(query)));
  }

  /** The bytes of frame HTML the engine has parsed (CANVAS-EL-035). */
  parseCount(): number {
    return this.#inner.parseCount();
  }

  free(): void {
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}
