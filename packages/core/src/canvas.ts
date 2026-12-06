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

/** The canvas engine's refusals, thrown as `{ code, message, details? }`, as `CoreError`s. */
function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
      const { code, message, details } = error as {
        code: string;
        message: string;
        details?: unknown;
      };
      throw new CoreError(code, message, details);
    }
    throw new CoreError('unknown', error instanceof Error ? error.message : String(error));
  }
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
    return call(() => this.#inner.apply(json, data, lengths, context));
  }

  /** Runs a batch as `apply` would and undoes it: what it would change, or why it is refused. */
  check(input: Op | Op[], context: Context): Checked {
    const { json, data, lengths } = opsJson(input);
    return call(() => this.#inner.check(json, data, lengths, context));
  }

  /** Starts an atomic unit: the batches until `commitUnit` or `rollbackUnit` are one. */
  beginUnit(): void {
    this.#inner.beginUnit();
  }

  /** Ends the innermost unit, with its batches' reverse, changes and issues as one. */
  commitUnit(): Applied {
    return call(() => this.#inner.commitUnit());
  }

  /** Undoes the innermost unit's batches, returning the changes undoing made. */
  rollbackUnit(): Change[] {
    return call(() => this.#inner.rollbackUnit());
  }

  revision(): number {
    return this.#inner.revision();
  }

  summary(query?: SummaryQuery): Summary {
    return call(() => this.#inner.summary(query));
  }

  pages(): PageEntry[] {
    return call(() => this.#inner.pages());
  }

  frames(options: { page?: string } = {}): FrameEntry[] {
    return call(() => this.#inner.frames(options.page));
  }

  frame(id: string): FrameEntry {
    return call(() => this.#inner.frame(id));
  }

  /** A frame's HTML source. */
  frameHtml(frame: string): string {
    return call(() => this.#inner.frameHtml(frame));
  }

  guides(page?: string): Guide[] {
    return call(() => this.#inner.guides(page));
  }

  assets(): AssetEntry[] {
    return call(() => this.#inner.assets());
  }

  assetBytes(asset: string): Uint8Array {
    return call(() => this.#inner.assetBytes(asset));
  }

  assetUses(asset: string): AssetUses {
    return call(() => this.#inner.assetUses(asset));
  }

  fonts(): FontFamily[] {
    return call(() => this.#inner.fonts());
  }

  fontFamilies(options: { frame?: string } = {}): FamilyUse[] {
    return call(() => this.#inner.fontFamilies(options.frame));
  }

  versions(frame: string): VersionEntry[] {
    return call(() => this.#inner.versions(frame));
  }

  versionHtml(frame: string, version: string): string {
    return call(() => this.#inner.versionHtml(frame, version));
  }

  readingOrder(page: string, options?: ReadingOrderOptions): string[] {
    return call(() => this.#inner.readingOrder(page, options));
  }

  streams(): StreamInfo[] {
    return call(() => this.#inner.streams());
  }

  comments(query?: CommentsQuery): ThreadView[] {
    return call(() => this.#inner.comments(query));
  }

  /** The thread holding a message, by the id of any of its messages. */
  comment(id: string): ThreadView {
    return call(() => this.#inner.comment(id));
  }

  commentCounts(): Record<string, CommentCount> {
    return call(() => this.#inner.commentCounts());
  }

  links(options: { frame?: string } = {}): LinkView[] {
    return call(() => this.#inner.links(options.frame));
  }

  anchors(): Anchor[] {
    return call(() => this.#inner.anchors());
  }

  designContext(query?: DesignContextQuery): DesignContext {
    return call(() => this.#inner.designContext(query));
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
