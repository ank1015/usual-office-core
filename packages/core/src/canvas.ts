// The canvas engine (spec/canvas): one `Canvas` handle per canvas tab, its operations applied
// in atomic batches with a context, and its reads.

import { AssetStore, keepAsset, namedAssets } from './assets.ts';
import type { EngineHandle, LinkAddress, OpenOptions, PartContext } from './engine.ts';
import { call, CoreError } from './errors.ts';
import {
  consumeCheckpointDelta,
  packChunks,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
import { opsToJsonWithBinaries, packBinaries, parseJson, toJson } from './json.ts';
import { instrument } from './boundaryPerf.ts';
export { CoreError } from './errors.ts';
import { Canvas as WasmCanvas } from '../wasm-canvas/usual_wasm_canvas.js';

// The opt-in boundary profiler (`boundaryPerf.ts`): Vite folds this away in ordinary builds.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
if (perf) instrument(WasmCanvas);
import type {
  CanvasRenderOptions,
  CanvasAncestor as Ancestor,
  CanvasAnchor as Anchor,
  CanvasApplied as Applied,
  CanvasAssetEntry as AssetEntry,
  CanvasAssetUses as AssetUses,
  CanvasCatalogEntry as CatalogEntry,
  CanvasChange as Change,
  CanvasChecked as Checked,
  CanvasChildNode as ChildNode,
  CanvasCodeLink as CodeLink,
  CanvasCommentCount as CommentCount,
  CanvasCommentsQuery as CommentsQuery,
  CanvasComponentDef,
  CanvasComponentsQuery as ComponentsQuery,
  CanvasComponentView,
  CanvasContextInput as Context,
  CanvasCountTextOptions as CountTextOptions,
  CanvasDesignContext as DesignContext,
  CanvasDesignContextQuery as DesignContextQuery,
  CanvasEditorDelta,
  CanvasEditorSnapshot,
  CanvasElementEntry as ElementEntry,
  CanvasElementHtmlOptions as ElementHtmlOptions,
  CanvasFamilyUse as FamilyUse,
  CanvasFlowStart as FlowStart,
  CanvasFontFamily as FontFamily,
  CanvasFrameAssets as FrameAssets,
  CanvasFrameEntry as FrameEntry,
  CanvasFrameHtmlOptions as FrameHtmlOptions,
  CanvasGuide as Guide,
  CanvasHyperlink as Hyperlink,
  CanvasInteraction as Interaction,
  CanvasLibrary as Library,
  CanvasLibraryAsset,
  CanvasLibraryLink as LibraryLink,
  CanvasLibraryUpdate as LibraryUpdate,
  CanvasLinkView as LinkView,
  CanvasOp as Op,
  CanvasOutline as Outline,
  CanvasOutlineOptions as OutlineOptions,
  CanvasPageEntry as PageEntry,
  CanvasPrototype as Prototype,
  CanvasPublication as Publication,
  CanvasPublishEntry as PublishEntry,
  CanvasUsageRead as UsageRead,
  CanvasPreviewValue as PreviewValue,
  CanvasCandidate as Candidate,
  CanvasCandidateOptions as CandidateOptions,
  CanvasReadHtml as ReadHtml,
  CanvasReadHtmlOptions as ReadHtmlOptions,
  CanvasReadingOrderOptions as ReadingOrderOptions,
  CanvasRenderBundle as RenderBundle,
  CanvasRendered as Rendered,
  CanvasRevisionEntry as RevisionEntry,
  CanvasSearched as Searched,
  CanvasSearchOptions as SearchOptions,
  CanvasSelected as Selected,
  CanvasSelectedMany as SelectedMany,
  CanvasSelectOptions as SelectOptions,
  CanvasSnapshot,
  CanvasStreamInfo as StreamInfo,
  CanvasSummary as Summary,
  CanvasSummaryQuery as SummaryQuery,
  CanvasTextCount as TextCount,
  CanvasTheme as Theme,
  CanvasThreadView as ThreadView,
  CanvasToken as Token,
  CanvasTokenKind as TokenKind,
  CanvasTokensQuery as TokensQuery,
  CanvasTokenUsage as TokenUsage,
  CanvasTreeEntry as TreeEntry,
  CanvasTreeOptions as TreeOptions,
  CanvasLayerEntry as LayerEntry,
  CanvasVersionEntry as VersionEntry,
  CanvasVersionHtmlOptions as VersionHtmlOptions,
} from '../wasm-canvas/usual_wasm_canvas.js';

export type {
  CanvasAncestor as Ancestor,
  CanvasAssetRef as AssetRef,
  CanvasChildNode as ChildNode,
  CanvasCodeLink as CodeLink,
  CanvasElementEntry as ElementEntry,
  CanvasElementHtmlOptions as ElementHtmlOptions,
  CanvasElementOp as ElementOp,
  CanvasForm as Form,
  CanvasFrameAssets as FrameAssets,
  CanvasFrameHtmlOptions as FrameHtmlOptions,
  CanvasHyperlink as Hyperlink,
  CanvasOutline as Outline,
  CanvasOutlineOptions as OutlineOptions,
  CanvasReadHtml as ReadHtml,
  CanvasReadHtmlOptions as ReadHtmlOptions,
  CanvasRenderBundle as RenderBundle,
  CanvasRendered as Rendered,
  CanvasSearched as Searched,
  CanvasSearchOptions as SearchOptions,
  CanvasSearchResult as SearchResult,
  CanvasSelected as Selected,
  CanvasSelectedMany as SelectedMany,
  CanvasSelectOptions as SelectOptions,
  CanvasTreeEntry as TreeEntry,
  CanvasTreeOptions as TreeOptions,
  CanvasLayerEntry as LayerEntry,
  CanvasLayerComponent as LayerComponent,
  CanvasVersionHtmlOptions as VersionHtmlOptions,
  CanvasAnchor as Anchor,
  CanvasApplied as Applied,
  CanvasApproval as Approval,
  CanvasAssetEntry as AssetEntry,
  CanvasAssetUses as AssetUses,
  CanvasAuthor as Author,
  CanvasCatalogEntry as CatalogEntry,
  CanvasCause as Cause,
  CanvasChange as Change,
  CanvasChangeKind as ChangeKind,
  CanvasChecked as Checked,
  CanvasCommentAnchor as CommentAnchor,
  CanvasCommentCount as CommentCount,
  CanvasCommentsQuery as CommentsQuery,
  CanvasComponentOp as ComponentOp,
  CanvasComponentsQuery as ComponentsQuery,
  CanvasContextInput as Context,
  CanvasCountTextOptions as CountTextOptions,
  CanvasDesignContext as DesignContext,
  CanvasDesignContextQuery as DesignContextQuery,
  CanvasEditSize as EditSize,
  CanvasFamilyUse as FamilyUse,
  CanvasFlowStart as FlowStart,
  CanvasFontFace as FontFace,
  CanvasFontFamily as FontFamily,
  CanvasFrameEntry as FrameEntry,
  CanvasFrameRecord as FrameRecord,
  CanvasGuide as Guide,
  CanvasInteraction as Interaction,
  CanvasIssue as Issue,
  CanvasLibrary as Library,
  CanvasLibraryLink as LibraryLink,
  CanvasLibraryUpdate as LibraryUpdate,
  CanvasLink as Link,
  CanvasLinkView as LinkView,
  CanvasOp as Op,
  CanvasPageEntry as PageEntry,
  CanvasProp as Prop,
  CanvasProtoOp as ProtoOp,
  CanvasPrototype as Prototype,
  CanvasPublication as Publication,
  CanvasPublishEntry as PublishEntry,
  CanvasUsageRead as UsageRead,
  CanvasPreviewValue as PreviewValue,
  CanvasCandidate as Candidate,
  CanvasCandidateOptions as CandidateOptions,
  CanvasReadingOrderOptions as ReadingOrderOptions,
  CanvasRevisionEntry as RevisionEntry,
  CanvasSlot as Slot,
  CanvasStatus as Status,
  CanvasStreamInfo as StreamInfo,
  CanvasSummary as Summary,
  CanvasSummaryQuery as SummaryQuery,
  CanvasTextCount as TextCount,
  CanvasTheme as Theme,
  CanvasThread as Thread,
  CanvasThreadView as ThreadView,
  CanvasToken as Token,
  CanvasTokenKind as TokenKind,
  CanvasTokenOp as TokenOp,
  CanvasTokensQuery as TokensQuery,
  CanvasTokenUsage as TokenUsage,
  CanvasVersionEntry as VersionEntry,
  CanvasUnmarked as Unmarked,
} from '../wasm-canvas/usual_wasm_canvas.js';

/** A component definition; a component without code has `code: null`. */
export type ComponentDef = Omit<CanvasComponentDef, 'code'> & { code: CodeLink | null };
/** `component(id)`: the definition with its parts. */
export type ComponentView = Omit<CanvasComponentView, 'code'> & { code: CodeLink | null };
/** A component as an import carries it; `code` may be `null` or left out. */
export type Snapshot = Omit<CanvasSnapshot, 'code'> & { code?: CodeLink | null };
/** An asset of a library tab, with its bytes, for `setLibraries`. */
export type LibraryAsset = CanvasLibraryAsset & { bytes: Uint8Array };
/** A read with the frame revision it was made at, for `ifRevision`. */
export type Revised<T> = T & { revision: number };
/** A value (LINK-VALUE-001), or a canvas picture (CANVAS-LINK-009) with its asset's bytes. */
export type LinkValue =
  | { type: 'text'; paragraphs: { text: string; style?: string }[] }
  | {
      type: 'table';
      header: boolean;
      columns: { name: string }[];
      rows: { text: string; value?: unknown }[][];
    }
  | {
      type: 'picture';
      format: string;
      width: number;
      height: number;
      alt?: string;
      asset: string;
      bytes: Uint8Array;
    };
/** `renderFrame`'s options (CANVAS-EL-009): asset ids to the URLs the render form uses. */
export type RenderOptions = Omit<CanvasRenderOptions, 'assetUrls'> & {
  assetUrls?: Record<string, string>;
};
/** Lightweight Tier 1 mirror of the canvas shell (metadata only; no HTML or asset bytes). */
export type EditorSnapshot = Omit<
  CanvasEditorSnapshot,
  'assetHashes' | 'commentCounts' | 'publication'
> & {
  assetHashes: Record<string, string>;
  commentCounts: Record<string, CommentCount>;
  publication: Publication | null;
};
/** Incremental patch applied to `EditorSnapshot` after a batch or library sync. */
export type EditorDelta = Omit<CanvasEditorDelta, 'assetHashes' | 'commentCounts'> & {
  assetHashes?: Record<string, string>;
  commentCounts?: Record<string, CommentCount>;
};

/** A read the engine returns as JSON. */
function read<T>(fn: () => string): T {
  return parseJson<T>(call(fn));
}

/** An optional argument, sent as JSON. */
const optional = (value: object | undefined) => (value === undefined ? undefined : toJson(value));

/** A batch the engine returns: either a 1-call JSON string (fast path when no sideband bytes)
 * or a `CanvasBatchResult` handle carrying sideband asset bytes. */
function applied(
  result:
    | string
    | {
        takeJson(): string;
        takeData(): Uint8Array;
        takeLengths(): Uint32Array;
        takeDelta(): string | undefined;
        free(): void;
      },
  onDelta?: (delta: EditorDelta | undefined) => void,
): Applied {
  if (typeof result === 'string') {
    const wire = parseJson<{ applied: Applied; delta?: EditorDelta }>(result);
    onDelta?.(wire.delta);
    return wire.applied;
  }
  let json: string;
  let data: Uint8Array;
  let lengths: Uint32Array;
  let deltaJson: string | undefined;
  try {
    json = result.takeJson();
    deltaJson = result.takeDelta();
    lengths = result.takeLengths();
    data = lengths.length > 0 ? result.takeData() : new Uint8Array(0);
  } finally {
    result.free();
  }
  onDelta?.(deltaJson !== undefined ? parseJson<EditorDelta>(deltaJson) : undefined);
  const batch = parseJson<Applied>(json);
  if (lengths.length === 0) return batch;
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const length of lengths) {
    parts.push(data.subarray(at, at + length));
    at += length;
  }
  const withBytes = (ops: Op[]) => {
    for (const op of ops) {
      if (op.type !== 'addAsset' && op.type !== 'refreshLink') continue;
      const bytes: unknown = op.bytes;
      if (typeof bytes === 'object' && bytes !== null && '$bytes' in bytes) {
        const part = parts[(bytes as { $bytes: number }).$bytes];
        if (part !== undefined) op.bytes = part;
      }
    }
  };
  withBytes(batch.reverse);
  if (batch.streamReverse !== undefined) withBytes(batch.streamReverse);
  return batch;
}

/**
 * One canvas tab, held in the engine's memory. Call `free()` (or use `using`) when done with it.
 */
/** What `Canvas.view()` gives: the canvas's pages and every frame on them. */
export type CanvasView = { pages: PageEntry[]; frames: FrameEntry[] };

export class Canvas implements EngineHandle<Op, CanvasView, LinkValue> {
  /** The kind of a change's part for it: `canvas`, for an HTML tab's page too (`pageKind`). */
  readonly kind = 'canvas';
  #inner: WasmCanvas;
  #assets: AssetStore;
  #pendingDelta: EditorDelta | undefined;
  #deltaListener: ((delta: EditorDelta) => void) | undefined;

  private constructor(inner: WasmCanvas, options: OpenOptions = {}) {
    this.#inner = inner;
    this.#assets = options.assets ?? new AssetStore();
  }

  /** The store its asset bytes are kept in: operations naming an asset (`{ asset }`) for
   * their bytes find them there. */
  get assetStore(): AssetStore {
    return this.#assets;
  }

  /**
   * Applies a change's canvas part (`EngineHandle`): the element IDs it creates are worked out
   * from the change (CHANGE-ID-001), and an accepted change's revisions are not checked again
   * (CHANGE-LOG-003).
   */
  applyPart(ops: Op[], ctx: PartContext): { reverse: Op[] } {
    return { reverse: this.apply(ops, canvasContext(ctx)).reverse };
  }

  /** A full chunked checkpoint (`EngineHandle`): `checkpointFull()`. */
  checkpoint(): CheckpointDelta {
    return this.checkpointFull();
  }

  /** Registers a synchronous listener invoked whenever `apply`, `commitUnit`, or `setLibraries` emits a delta. */
  setDeltaListener(listener: ((delta: EditorDelta) => void) | undefined): void {
    this.#deltaListener = listener;
  }

  static fromCheckpointPacked(bytes: Uint8Array, options: OpenOptions = {}): Canvas {
    return new Canvas(
      call(() => WasmCanvas.fromCheckpointPacked(bytes)),
      options,
    );
  }

  static fromCheckpoint(
    manifest: Uint8Array,
    chunks: ChunkSource,
    options: OpenOptions = {},
  ): Canvas {
    const { keys, data, lengths } = packChunks(chunks);
    return new Canvas(
      call(() => WasmCanvas.fromCheckpoint(manifest, keys, data, lengths)),
      options,
    );
  }

  checkpointPacked(): Uint8Array<ArrayBuffer> {
    return this.#inner.checkpointPacked() as Uint8Array<ArrayBuffer>;
  }

  checkpointFull(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointFull());
  }

  checkpointDirty(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointDirty());
  }

  #emitDelta(delta: EditorDelta | undefined): void {
    if (delta === undefined) return;
    if (this.#deltaListener) this.#deltaListener(delta);
    else this.#pendingDelta = delta;
  }

  /** An empty canvas: one page, `p1`, named "Page 1", and no frames. */
  static create(options: OpenOptions = {}): Canvas {
    return new Canvas(new WasmCanvas(), options);
  }

  /** A new HTML tab's page: one page `p1` and one frame `f1` "Page", 1280 × 800 (HTML-MODEL-001). */
  static createHtml(context: Context, options: OpenOptions = {}): Canvas {
    return new Canvas(
      call(() => WasmCanvas.createHtml(JSON.stringify(context))),
      options,
    );
  }

  /** `'canvas'`, or `'html'` for an HTML tab's page (HTML-MODEL-001). */
  get pageKind(): 'canvas' | 'html' {
    return this.#inner.kind() === 'html' ? 'html' : 'canvas';
  }

  /** A new HTML tab's page made from a copy of a frame (HTML-TAB-002), sharing this canvas's
   * store. This canvas is unchanged. */
  htmlPage(frame: string, context: Context): Canvas {
    return new Canvas(
      call(() => this.#inner.htmlPage(frame, JSON.stringify(context))),
      { assets: this.#assets },
    );
  }

  /**
   * The canvas a native file holds. The bytes of assets the file was written without
   * (`toJson()`) are given by `assetData`, by asset ID or SHA-256, or else found in `assets` (the store) by
   * the SHA-256 the file names. With `loading`, a video whose bytes are not given is opened
   * loading (CANVAS-MODEL-002): `fillAsset` gives them later.
   */
  static fromJson(
    json: string,
    assetData?: Map<string, Uint8Array> | Record<string, Uint8Array>,
    options: OpenOptions & { loading?: boolean } = {},
  ): Canvas {
    const entries =
      assetData === undefined
        ? []
        : assetData instanceof Map
          ? [...assetData]
          : Object.entries(assetData);
    if (options.assets) {
      const given = new Set(entries.map(([id]) => id));
      for (const entry of options.assets.entries(namedAssets(json)))
        if (!given.has(entry[0])) entries.push(entry);
    }
    const { data, lengths } = packBinaries(entries.map(([, bytes]) => bytes));
    const ids = entries.map(([id]) => id);
    const loading = options.loading === true;
    return new Canvas(
      call(() => WasmCanvas.fromJson(json, ids, data, lengths, loading)),
      options,
    );
  }

  /** The ids of the assets opened loading (`fromJson` with `loading`): their bytes come later. */
  loadingAssets(): string[] {
    return this.#inner.loadingAssets();
  }

  /** Gives a loading asset its bytes. Not an edit: no change is made, nothing is undone. */
  fillAsset(asset: string, bytes: Uint8Array): void {
    call(() => this.#inner.fillAsset(asset, bytes));
    if (this.#deltaListener) {
      const delta = this.consumeEditorDelta();
      if (delta) this.#deltaListener(delta);
    }
  }

  /**
   * The canvas's native file. Assets leave out their bytes, naming them by SHA-256, and their
   * bytes are kept in `assetStore`; with `assetData: true` the file carries them itself.
   */
  toJson(options: { assetData?: boolean } = {}): string {
    const assetData = options.assetData ?? false;
    const json = call(() => this.#inner.toJson(assetData));
    if (!assetData) this.#shareAssets(json);
    return json;
  }

  /** The native file with the bytes of every asset it names. */
  toJsonWithAssets(): string {
    return this.toJson({ assetData: true });
  }

  /** Keeps in the store the bytes of the assets a file written without them names. */
  #shareAssets(json: string): void {
    if (namedAssets(json).every((sha) => this.#assets.has(sha))) return;
    const file = parseJson<{ assets?: { id: string; asset?: string }[] }>(json);
    for (const { id, asset } of file.assets ?? []) {
      if (asset === undefined || this.#assets.has(asset)) continue;
      keepAsset(this.#assets, asset, this.#inner.assetBytes(id));
    }
  }

  #resolve = (asset: string) => this.#assets.get(asset);

  /** Applies one operation, or an array as one atomic batch. Apply `reverse` to undo it. An
   * operation's `bytes` may name an asset in the store (`{ asset }`) instead of carrying them. */
  apply(input: Op | Op[], context: Context): Applied {
    const { json, data, lengths } = opsToJsonWithBinaries(input, this.#resolve);
    const cx = JSON.stringify(context);
    return applied(
      call(() => this.#inner.apply(json, data, lengths, cx)),
      (delta) => this.#emitDelta(delta),
    );
  }

  /** Runs a batch as `apply` would and undoes it: what it would change, or why it is refused. */
  check(input: Op | Op[], context: Context): Checked {
    const { json, data, lengths } = opsToJsonWithBinaries(input, this.#resolve);
    const cx = JSON.stringify(context);
    return read(() => this.#inner.check(json, data, lengths, cx));
  }

  /** Starts an atomic unit: the batches until `commitUnit` or `rollbackUnit` are one. */
  beginUnit(): void {
    this.#inner.beginUnit();
  }

  /** Ends the innermost unit, with its batches' reverse, changes and issues as one. */
  commitUnit(): Applied {
    return applied(
      call(() => this.#inner.commitUnit()),
      (delta) => this.#emitDelta(delta),
    );
  }

  /**
   * Lightweight mirror snapshot of the canvas shell (metadata only; no HTML sources or asset
   * bytes), and enables incremental `EditorDelta` emission on subsequent mutations.
   */
  editorSnapshot(): EditorSnapshot {
    this.#pendingDelta = undefined;
    return read(() => this.#inner.editorSnapshot());
  }

  /** Consumes the incremental delta from the latest `apply` / `commitUnit` / `setLibraries`. */
  consumeEditorDelta(): EditorDelta | undefined {
    if (this.#pendingDelta !== undefined) {
      const delta = this.#pendingDelta;
      this.#pendingDelta = undefined;
      return delta;
    }
    const raw = call(() => this.#inner.takeEditorDelta());
    return raw !== undefined ? parseJson<EditorDelta>(raw) : undefined;
  }

  /** Bundled frame render: render HTML, unmarked list, referenced assets, and used font families. */
  renderFrameBundle(frame: string, options?: RenderOptions): RenderBundle {
    return read(() => this.#inner.renderFrameBundle(frame, optional(options)));
  }

  /** Evaluates multiple CSS selectors against a list of elements in one engine call. */
  matchSelectors(
    frame: string,
    elements: readonly string[],
    selectors: readonly string[],
  ): number[][] {
    return read(() => this.#inner.matchSelectors(frame, toJson(elements), toJson(selectors)));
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

  view(): CanvasView {
    return { pages: this.pages(), frames: this.frames() };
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

  /** A frame's HTML: the source form (default) or the agent form (CANVAS-EL-008, -010). */
  frameHtml(frame: string, options?: FrameHtmlOptions): string {
    return call(() => this.#inner.frameHtml(frame, optional(options)));
  }

  /** The document an iframe loads (CANVAS-EL-009). */
  renderFrame(frame: string, options?: RenderOptions): Rendered {
    return read(() => this.#inner.renderFrame(frame, optional(options)));
  }

  /** The frame's layers: `body`'s element descendants that are layers (CANVAS-EDIT-041). */
  layers(frame: string): LayerEntry[] {
    return read(() => this.#inner.layers(frame));
  }

  elementTree(frame: string, options?: TreeOptions): TreeEntry[] {
    return read(() => this.#inner.elementTree(frame, optional(options)));
  }

  element(frame: string, element: string): ElementEntry {
    return read(() => this.#inner.element(frame, element));
  }

  childNodes(frame: string, element: string): ChildNode[] {
    return read(() => this.#inner.childNodes(frame, element));
  }

  ancestors(frame: string, element: string): Ancestor[] {
    return read(() => this.#inner.ancestors(frame, element));
  }

  hyperlink(frame: string, element: string): Hyperlink {
    return read(() => this.#inner.hyperlink(frame, element));
  }

  /** `[data-uo-id="eN"]`: finds the element in the agent and render forms. */
  elementSelector(frame: string, element: string): string {
    return call(() => this.#inner.elementSelector(frame, element));
  }

  elementHtml(frame: string, element: string, options?: ElementHtmlOptions): string {
    return call(() => this.#inner.elementHtml(frame, element, optional(options)));
  }

  /** A bounded read of one form of a frame, or of one element (CANVAS-AGENT-009). */
  readHtml(frame: string, options?: ReadHtmlOptions): Revised<ReadHtml> {
    return read(() => this.#inner.readHtml(frame, optional(options)));
  }

  /** A text view of a frame's element tree (CANVAS-AGENT-011). */
  outline(frame: string, options?: OutlineOptions): Revised<Outline> {
    return read(() => this.#inner.outline(frame, optional(options)));
  }

  /** Literal text across frames (CANVAS-AGENT-012). */
  search(query: string, options?: SearchOptions): Searched {
    return read(() => this.#inner.search(query, optional(options)));
  }

  /**
   * `replaceText`'s dry run (CANVAS-AGENT-015): how many times `find` occurs in the form
   * `replaceText` would use (`form`, `null` when none has it). It applies only when `count` is 1.
   */
  countText(frame: string, find: string, options?: CountTextOptions): Revised<TextCount> {
    return read(() => this.#inner.countText(frame, find, optional(options)));
  }

  select(frame: string, selector: string, options?: SelectOptions): Revised<Selected> {
    return read(() => this.#inner.select(frame, selector, optional(options)));
  }

  selectMany(
    frames: string[] | 'all',
    selector: string,
    options: { limit?: number } = {},
  ): SelectedMany {
    return read(() => this.#inner.selectMany(toJson(frames), selector, optional(options)));
  }

  matches(frame: string, element: string, selector: string): boolean {
    return call(() => this.#inner.matches(frame, element, selector));
  }

  /** Every `asset:<id>` a frame names (CANVAS-AGENT-027). */
  frameAssets(frame: string): FrameAssets {
    return read(() => this.#inner.frameAssets(frame));
  }

  /** The id of the data link an element names, or `null` (CANVAS-LINK-005). */
  elementLink(frame: string, element: string): string | null {
    return call(() => this.#inner.elementLink(frame, element)) ?? null;
  }

  /**
   * The value an anchor gives (CANVAS-LINK-007): `text`, `table`, or `picture` with its asset's
   * bytes: `linkValue(anchor)`, or as every engine handle takes it, `linkValue(part, { anchor })`.
   * Throws `missingAddress` when the anchor's element is gone; a canvas has no addresses of its
   * own, so a range is `missingAddress` too.
   */
  linkValue(anchor: string): LinkValue;
  linkValue(part: string | undefined, at: LinkAddress): LinkValue;
  linkValue(first: string | undefined, at?: LinkAddress): LinkValue {
    let anchor: string;
    if (at === undefined) anchor = first ?? '';
    else if ('anchor' in at) anchor = at.anchor;
    else throw new CoreError('missingAddress', 'A canvas has no addresses, only anchors.');
    const value = read<LinkValue>(() => this.#inner.linkValue(anchor));
    if (value.type === 'picture') value.bytes = this.assetBytes(value.asset);
    return value;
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

  versionHtml(frame: string, version: string, options?: VersionHtmlOptions): string {
    return call(() => this.#inner.versionHtml(frame, version, optional(options)));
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

  /**
   * The publications of the workbook's other canvas tabs (CANVAS-COMP-029), with the assets
   * their components name, copied when a component is used or pulled. Not stored.
   */
  setLibraries(libraries: Library[], assets: LibraryAsset[] = []): void {
    const json = toJson(libraries);
    const meta = toJson(assets.map(({ bytes: _bytes, ...asset }) => asset));
    const { data, lengths } = packBinaries(assets.map((asset) => asset.bytes));
    call(() => this.#inner.setLibraries(json, meta, data, lengths));
    if (this.#deltaListener) {
      const delta = this.consumeEditorDelta();
      if (delta) this.#deltaListener(delta);
    }
  }

  tokens(query?: TokensQuery): Token[] {
    return read(() => this.#inner.tokens(optional(query)));
  }

  tokenThemes(): Theme[] {
    return read(() => this.#inner.tokenThemes());
  }

  /** The value a token comes to under a theme (an id or a name), or `null`. */
  resolveToken(name: string, theme?: string): string | null {
    return this.#inner.resolveToken(name, theme) ?? null;
  }

  nextTokenName(kind: TokenKind): string {
    return call(() => this.#inner.nextTokenName(kind));
  }

  tokenUsage(name: string): TokenUsage {
    return read(() => this.#inner.tokenUsage(name));
  }

  /** The theme id the frame's root names, or `null`. */
  frameTheme(frame: string): string | null {
    return call(() => this.#inner.frameTheme(frame)) ?? null;
  }

  /** The `<style data-uo-tokens>` block of a frame's render form, or `null`. */
  tokenBlock(frame: string): string | null {
    return call(() => this.#inner.tokenBlock(frame)) ?? null;
  }

  tokensCss(): string {
    return this.#inner.tokensCss();
  }

  tokensTailwind(): string {
    return this.#inner.tokensTailwind();
  }

  tokensMarkdown(): string {
    return this.#inner.tokensMarkdown();
  }

  tokensBrief(): string {
    return this.#inner.tokensBrief();
  }

  components(query?: ComponentsQuery): CatalogEntry[] {
    return read(() => this.#inner.components(optional(query)));
  }

  component(id: string): ComponentView {
    return read(() => this.#inner.component(id));
  }

  componentSignature(id: string): string {
    return call(() => this.#inner.componentSignature(id));
  }

  componentRevisions(id: string, options: { full?: boolean } = {}): RevisionEntry[] {
    return read(() => this.#inner.componentRevisions(id, options.full ?? false));
  }

  componentUsages(id: string): UsageRead[] {
    return read(() => this.#inner.componentUsages(id));
  }

  instances(frame: string): UsageRead[] {
    return read(() => this.#inner.instances(frame));
  }

  componentPreview(id: string, options: { props?: Record<string, PreviewValue> } = {}): string {
    return call(() => this.#inner.componentPreview(id, toJson(options)));
  }

  componentCandidates(options: Partial<CandidateOptions> = {}): Candidate[] {
    return read(() => this.#inner.componentCandidates(toJson(options)));
  }

  publication(): Publication | null {
    return read(() => this.#inner.publication());
  }

  publishPreview(options: { components?: string[] } = {}): PublishEntry[] {
    return read(() => this.#inner.publishPreview(optional(options.components)));
  }

  libraryLinks(): LibraryLink[] {
    return read(() => this.#inner.libraryLinks());
  }

  libraryUpdates(): LibraryUpdate[] {
    return read(() => this.#inner.libraryUpdates());
  }

  flowStart(page: string): FlowStart | null {
    return read(() => this.#inner.flowStart(page));
  }

  interactions(frame: string, element: string): Interaction[] {
    return read(() => this.#inner.interactions(frame, element));
  }

  prototype(): Prototype {
    return read(() => this.#inner.prototype());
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

/** A change's part context as `Canvas.apply` takes it: the element ids the batch creates are
 * worked out from the change (CHANGE-ID-001); an accepted change's revisions are not checked
 * again (CHANGE-LOG-003). */
export function canvasContext(ctx: PartContext): Context {
  return {
    author: ctx.author,
    at: ctx.time.unixMs,
    ...(ctx.ifRevision && !ctx.accepted && { ifRevision: ctx.ifRevision }),
    ...(ctx.changeId !== undefined && { change: ctx.changeId }),
  } as Context;
}
