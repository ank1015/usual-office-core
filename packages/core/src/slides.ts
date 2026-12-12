// The slides engine (spec/slides): one `Deck` handle per slides tab, its operations applied in
// atomic batches with a context, its reads, and its display list laid out with the app's
// measurer.

import { AssetStore, keepAsset } from './assets.ts';
import type { EngineHandle, LinkAddress, LinkValue, OpenOptions, PartContext } from './engine.ts';
import { call, CoreError } from './errors.ts';
import {
  consumeCheckpointDelta,
  packChunks,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
import { fromPptxRaw as ioFromPptxRaw, slidesToPptx as ioSlidesToPptx } from './io.ts';
import { opsToJsonWithBinaries, packBinaries, parseJson } from './json.ts';
export { CoreError } from './errors.ts';
import { Slides as WasmSlides } from '../wasm-slides/usual_wasm_slides.js';

import type {
  SlidesLinkField as LinkField,
  SlidesTextField as TextField,
  SlidesTextItem as TextItem,
  SlidesApplied as Applied,
  SlidesCommentThread as CommentThread,
  SlidesContext as Context,
  SlidesDesignContext as DesignContext,
  SlidesDesignTheme as DesignTheme,
  SlidesDisplayList as DisplayList,
  SlidesFont as Font,
  SlidesFontFaceView as FontFaceView,
  SlidesIssue as Issue,
  SlidesOp as Op,
  SlidesOutlineSlide as OutlineSlide,
  SlidesSectionView as SectionView,
  SlidesSummary as Summary,
  SlidesSlideView as SlideView,
  SlidesLayoutView as LayoutView,
  SlidesAssetView as AssetView,
  SlidesHandleView as HandleView,
  SlidesTextFormat as TextFormat,
  SlidesShapeStyleView as ShapeStyleView,
  SlidesNotesPage as NotesPage,
  SlidesMasterView as MasterView,
  SlidesFinding as Finding,
  SlidesTableView as TableView,
  SlidesTableStyleView as TableStyleView,
  SlidesPictureView as PictureView,
  SlidesChartView as ChartView,
  SlidesClip as Clip,
} from '../wasm-slides/usual_wasm_slides.js';

export type {
  SlidesLinkField as LinkField,
  SlidesTextField as TextField,
  SlidesNotesPage as NotesPage,
  SlidesPageBox as PageBox,
  SlidesMasterView as MasterView,
  SlidesMasterLayoutView as MasterLayoutView,
  SlidesSectionView as SectionView,
  SlidesFinding as Finding,
  SlidesAddShape as AddShape,
  SlidesApplied as Applied,
  SlidesAuthor as Author,
  SlidesChange as Change,
  SlidesCommentThread as CommentThread,
  SlidesContext as Context,
  SlidesDesignContext as DesignContext,
  SlidesDesignTheme as DesignTheme,
  SlidesDisplayList as DisplayList,
  SlidesFillSpec as FillSpec,
  SlidesFont as Font,
  SlidesFontFaceView as FontFaceView,
  SlidesIssue as Issue,
  SlidesItem as Item,
  SlidesOp as Op,
  SlidesOutlineSlide as OutlineSlide,
  SlidesSummary as Summary,
  SlidesSlideView as SlideView,
  SlidesObjectView as ObjectView,
  SlidesPlaceholderView as PlaceholderView,
  SlidesLayoutView as LayoutView,
  SlidesAssetView as AssetView,
  SlidesHandleView as HandleView,
  SlidesPaint as Paint,
  SlidesStroke as Stroke,
  SlidesGlyphRun as GlyphRun,
  SlidesTextLine as TextLine,
  SlidesWarpView as WarpView,
  SlidesEffectsView as EffectsView,
  SlidesRunSet as RunSet,
  SlidesParaSet as ParaSet,
  SlidesShapeSet as ShapeSet,
  SlidesTextFormat as TextFormat,
  SlidesRunFormat as RunFormat,
  SlidesParaFormat as ParaFormat,
  SlidesBodyFormat as BodyFormat,
  SlidesTextItem as TextItem,
  SlidesPathItem as PathItem,
  SlidesShapeStyleView as ShapeStyleView,
  SlidesStyleSpec as StyleSpec,
  SlidesColorSpec as ColorSpec,
  SlidesLineSpec as LineSpec,
  SlidesTableView as TableView,
  SlidesTableCellView as TableCellView,
  SlidesTableStyleView as TableStyleView,
  SlidesPictureView as PictureView,
  SlidesChartView as ChartView,
  SlidesChartSeriesView as ChartSeriesView,
  SlidesChartSpec as ChartSpec,
  SlidesChartLink as ChartLink,
  SlidesCropSpec as CropSpec,
  SlidesLinkSpec as LinkSpec,
  SlidesFrameItem as FrameItem,
  SlidesImageItem as ImageItem,
  SlidesCellBox as CellBox,
  SlidesCorrections as Corrections,
  SlidesClip as Clip,
} from '../wasm-slides/usual_wasm_slides.js';

/** A run measured: each grapheme cluster's length in UTF-16 code units and its advance in px
 * (with the font's spacing), and the font's ascent and descent in px, both positive. */
export type Measured = { clusters: [number, number][]; ascent: number; descent: number };

/** Measures text for the display list: the app gives the browser's (a canvas's `measureText`),
 * as the documents' line metrics are measured. */
export type Measurer = (text: string, font: Font) => Measured;

/** What the display list is drawn for. */
export type DisplayOptions = {
  /** Draw empty placeholders' prompts, for the editor. */
  prompts?: boolean;
  /** The time for date fields, in ms since 1970; without it they show their stored text. */
  now?: number;
  /** The object whose text is being edited: no prompt, and a text item even when empty. */
  editing?: string;
};

/** A new deck's size: 1280 × 720 (`widescreen`), 960 × 720 (`standard`), or any, in px. */
export type NewSize = 'widescreen' | 'standard' | { width: number; height: number };

function read<T>(fn: () => string): T {
  return parseJson<T>(call(fn));
}

const MAX_FONT_CACHE_SIZE = 512;
const fontCache = new Map<string, Font>();

/** The engine's measure callback for an app's measurer: fonts arrive as flat primitive scalars
 * with zero JSON serialization/parsing across the WASM boundary. */
function measureFn(
  measurer: Measurer,
): (
  text: string,
  family: string,
  size: number,
  flags: number,
  spacing: number,
  language?: string,
) => Float64Array {
  return (text, family, size, flags, spacing, language) => {
    const key = `${family}\0${size}\0${flags}\0${spacing}\0${language ?? ''}`;
    let font = fontCache.get(key);
    if (!font) {
      font = {
        family,
        size,
        bold: (flags & 1) !== 0,
        italic: (flags & 2) !== 0,
        spacing,
        ...(language !== undefined ? { language } : {}),
      };
      if (fontCache.size >= MAX_FONT_CACHE_SIZE) {
        const oldest = fontCache.keys().next().value;
        if (oldest !== undefined) fontCache.delete(oldest);
      }
      fontCache.set(key, font);
    }
    const m = measurer(text, font);
    const out = new Float64Array(2 + m.clusters.length * 2);
    out[0] = m.ascent;
    out[1] = m.descent;
    for (let i = 0; i < m.clusters.length; i++) {
      const pair = m.clusters[i];
      if (pair === undefined) continue;
      out[2 + i * 2] = pair[0];
      out[3 + i * 2] = pair[1];
    }
    return out;
  };
}

/** Lends the deck the bytes it lacks from the store, and keeps the bytes it holds there. */
function syncSlidesAssets(inner: WasmSlides, store: AssetStore): void {
  const missing = inner.missingAssetShas();
  if (missing.length > 0) {
    const shas: string[] = [];
    const blobs: Uint8Array[] = [];
    for (const sha of missing) {
      const bytes = store.get(sha);
      if (bytes) {
        shas.push(sha);
        blobs.push(bytes);
      }
    }
    if (shas.length > 0) {
      const { data, lengths } = packBinaries(blobs);
      call(() => inner.fillAssetsBySha(shas, data, lengths));
    }
  }
  for (const sha of inner.heldAssetShas()) {
    if (!store.has(sha)) {
      const bytes = inner.assetBytesBySha(sha);
      if (bytes) keepAsset(store, sha, bytes);
    }
  }
}

/**
 * One slides tab, held in the engine's memory. Call `free()` (or use `using`) when done with it.
 */
/** What `Deck.view()` gives: its size and slides, and each slide's outline. */
export type DeckView = { summary: Summary; outline: OutlineSlide[] };

export class Deck implements EngineHandle<Op, DeckView> {
  readonly kind = 'slides';
  #inner: WasmSlides;
  #assets: AssetStore;
  #mutationRev = 0;
  #summaryCache: { rev: number; value: Summary } | undefined;
  #sectionsCache: { rev: number; value: SectionView[] } | undefined;

  private constructor(inner: WasmSlides, options: OpenOptions, syncAssets = false) {
    this.#inner = inner;
    this.#assets = options.assets ?? new AssetStore();
    if (syncAssets) syncSlidesAssets(inner, this.#assets);
  }

  /** A new deck from the Usual template: a master, its eleven layouts and a title slide. */
  static create(size: NewSize = 'widescreen', options: OpenOptions = {}): Deck {
    return new Deck(
      call(() => WasmSlides.create(JSON.stringify(size))),
      options,
      true,
    );
  }

  /** The deck a .pptx, .potx or .ppsx file holds. Throws `CoreError` when it does not open. */
  static fromPptx(bytes: Uint8Array, options: OpenOptions = {}): Deck {
    const { checkpoint, assetIds, assetData, assetLengths } = ioFromPptxRaw(bytes);
    return new Deck(
      call(() => WasmSlides.fromCheckpointPacked(checkpoint, assetIds, assetData, assetLengths)),
      options,
      true,
    );
  }

  static fromCheckpointPacked(
    bytes: Uint8Array,
    assetData?: Map<string, Uint8Array> | Record<string, Uint8Array>,
    options: OpenOptions = {},
  ): Deck {
    const entries =
      assetData === undefined
        ? []
        : assetData instanceof Map
          ? [...assetData]
          : Object.entries(assetData);
    const { data, lengths } = packBinaries(entries.map(([, b]) => b));
    const ids = entries.map(([id]) => id);
    return new Deck(
      call(() => WasmSlides.fromCheckpointPacked(bytes, ids, data, lengths)),
      options,
      true,
    );
  }

  static fromCheckpoint(
    manifest: Uint8Array,
    chunks: ChunkSource,
    options: OpenOptions = {},
  ): Deck {
    const { keys, data, lengths } = packChunks(chunks);
    return new Deck(
      call(() => WasmSlides.fromCheckpoint(manifest, keys, data, lengths)),
      options,
      true,
    );
  }

  /** The deck a native file holds. `assetData` gives assets' bytes by asset id; assets still
   * without bytes take the store's (`assets`). */
  static fromJson(
    json: string,
    assetData?: Map<string, Uint8Array> | Record<string, Uint8Array>,
    options: OpenOptions = {},
  ): Deck {
    const entries =
      assetData === undefined
        ? []
        : assetData instanceof Map
          ? [...assetData]
          : Object.entries(assetData);
    const { data, lengths } = packBinaries(entries.map(([, b]) => b));
    const ids = entries.map(([id]) => id);
    return new Deck(
      call(() => WasmSlides.fromJson(json, ids, data, lengths)),
      options,
      true,
    );
  }

  /** The store its asset bytes are kept in. */
  get assetStore(): AssetStore {
    return this.#assets;
  }

  /** Applies a change's slides part (`EngineHandle`): an accepted change's revisions are not
   * checked again (CHANGE-LOG-003). */
  applyPart(ops: Op[], ctx: PartContext): { reverse: Op[] } {
    const context = {
      author: ctx.author,
      at: ctx.time.unixMs,
      ...(ctx.ifRevision && !ctx.accepted && { ifRevision: ctx.ifRevision }),
    } as unknown as Context;
    return { reverse: this.apply(ops, context).reverse };
  }

  /** A full chunked checkpoint (`EngineHandle`): `checkpointFull()`. */
  checkpoint(): CheckpointDelta {
    return this.checkpointFull();
  }

  /** A deck shows links but is no source of them: always `CoreError` `wrongKind`. */
  linkValue(_part: string | undefined, _at: LinkAddress): LinkValue {
    throw new CoreError('wrongKind', 'A deck is not a source of links.');
  }

  /** The deck as a .pptx file: the parts no batch changed as they were opened, byte for byte.
   * `format` `potx` or `ppsx` saves a template or a show (SLIDES-PPTX-005). */
  toPptx(options: { format?: 'pptx' | 'potx' | 'ppsx' } = {}): Uint8Array<ArrayBuffer> {
    const packed = this.#inner.checkpointPacked();
    const assets: [string, Uint8Array][] = [];
    for (const { id } of this.assets()) {
      const bytes = this.assetBytes(id);
      if (bytes) assets.push([id, bytes]);
    }
    return ioSlidesToPptx(packed, assets, options.format);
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

  /** The native file. Assets leave out their bytes, which are kept in `assetStore`; with
   * `assetData: true` the file carries them itself. */
  toJson(options: { assetData?: boolean } = {}): string {
    return this.#inner.toJson(options.assetData ?? false);
  }

  /** The native file with the bytes of every asset it names. */
  toJsonWithAssets(): string {
    return this.toJson({ assetData: true });
  }

  get revision(): number {
    return this.#inner.revision();
  }

  #resolve = (asset: string) => this.#assets.get(asset);

  /** Applies one operation, or an array as one atomic batch. Apply `reverse` to undo it. An
   * `addAsset`'s bytes may name an asset in the store (`{ asset }`) instead of carrying them. */
  apply(input: Op | Op[], context: Context): Applied {
    const { json, data, lengths, binaries } = opsToJsonWithBinaries(input, this.#resolve);
    const applied = read<Applied>(() =>
      this.#inner.apply(json, data, lengths, JSON.stringify(context)),
    );
    if (binaries.length > 0) {
      for (const bytes of binaries) this.#assets.put(bytes);
    }
    this.#mutationRev += 1;
    return applied;
  }

  /** What `apply` would give, changing nothing; throws its refusal. */
  dryRun(input: Op | Op[], context: Context): Applied {
    const { json, data, lengths } = opsToJsonWithBinaries(input, this.#resolve);
    return read(() => this.#inner.dryRun(json, data, lengths, JSON.stringify(context)));
  }

  /** Returns the smallest free `<prefix><n>` (`n >= 1`) not currently taken anywhere in the deck. */
  nextId(prefix: string): string {
    return this.#inner.nextId(prefix);
  }

  /** Clears the persistent run-measurement cache (call when web fonts finish loading). */
  clearMeasureCache(): void {
    this.#inner.clearMeasureCache();
  }

  summary(): Summary {
    if (this.#summaryCache?.rev === this.#mutationRev) return this.#summaryCache.value;
    const value = read<Summary>(() => this.#inner.summary());
    this.#summaryCache = { rev: this.#mutationRev, value };
    return value;
  }

  view(): DeckView {
    return { summary: this.summary(), outline: this.outline() };
  }

  outline(): OutlineSlide[] {
    return read(() => this.#inner.outline());
  }

  /** An object's, a cell's (`<table>:<row>:<column>`) or a notes page's (`<slide>:notes`) text. */
  plainText(target: string): string {
    return call(() => this.#inner.plainText(target));
  }

  /** A compact view of a slide, or of the deck, for an agent's context. */
  describe(slide?: string, options: { fullText?: boolean } = {}): string {
    return call(() => this.#inner.describe(slide, options.fullText ?? false));
  }

  /** The ids a selector matches. */
  select(selector: string): string[] {
    return read(() => this.#inner.select(selector));
  }

  designContext(): DesignContext {
    return read(() => this.#inner.designContext());
  }

  /** The deck's themes, their colours and fonts: `designContext`'s `themes`, read alone. */
  themes(): DesignTheme[] {
    return read(() => this.#inner.themes());
  }

  /** The Shape Styles gallery: the theme's 42 styles in gallery order (SLIDES-THEME-006). */
  shapeStyles(): ShapeStyleView[] {
    return read(() => this.#inner.shapeStyles());
  }

  /** A slide with its own objects, back to front, their boxes in slide px. With `resolved`, a
   * placeholder without a box or geometry of its own gives its layout's or master's. A layout's
   * or master's id gives it as a slide, for Slide Master view (SLIDES-EDIT-013). */
  slide(id: string, options: { resolved?: boolean } = {}): SlideView {
    return read(() => this.#inner.slide(id, options.resolved ?? false));
  }

  /** The layouts of a master, or of every master, in order. */
  layouts(master?: string): LayoutView[] {
    return read(() => this.#inner.layouts(master));
  }

  /** Every asset: its id, content type and SHA-256. */
  assets(): AssetView[] {
    return read(() => this.#inner.assets());
  }

  /** An object's adjust handles, in its own px (its box from 0, 0, before rotation). */
  /** An object's connection sites in its own px: what a connector's end glues to. */
  connectionSites(shape: string): HandleView[] {
    return read(() => this.#inner.connectionSites(shape));
  }

  adjustHandles(shape: string): HandleView[] {
    return read(() => this.#inner.adjustHandles(shape));
  }

  /** The adjust values that bring handle `handle` nearest to `point`, in the object's own px:
   * every adjust value it has, for `changeShape`. */
  adjustAt(shape: string, handle: number, point: { x: number; y: number }): Record<string, number> {
    return read(() => this.#inner.adjustAt(shape, handle, point.x, point.y));
  }

  /** The formatting a range of an object's text shows, worked out: the runs it covers (or
   * with `from` equal to `to` the run typing there takes), its paragraphs and the body. */
  textFormat(target: string, from: number, to: number): TextFormat {
    return read(() => this.#inner.textFormat(target, from, to));
  }

  /** The operations that bring an object's AutoFit up to date with its text and box: apply
   * them with the edit, in its batch's undo step. */
  fitText(shape: string, measurer: Measurer): Op[] {
    return read(() => this.#inner.fitText(shape, measureFn(measurer)));
  }

  /** A body's fields, in order: what copying its text carries (SLIDES-TEXT-009). */
  fields(target: string): TextField[] {
    return read(() => this.#inner.fields(target));
  }

  /** The slides' link fields: where each is, its reference and what it shows (SLIDES-TAB-006). */
  linkFields(): LinkField[] {
    return read(() => this.#inner.linkFields());
  }

  /** The comment threads of a slide, or of the deck. */
  comments(slide?: string): CommentThread[] {
    return read(() => this.#inner.comments(slide));
  }

  /** A slide's display list, its text measured by `measurer`; a layout's or master's id gives
   * it as Slide Master view draws it. */
  displayList(slide: string, measurer: Measurer, options: DisplayOptions = {}): DisplayList {
    return read(() => this.#inner.displayList(slide, JSON.stringify(options), measureFn(measurer)));
  }

  /** A layout's own objects, as a display list. */
  layoutLayer(layout: string, measurer: Measurer, options: DisplayOptions = {}): DisplayList {
    return read(() =>
      this.#inner.layoutLayer(layout, JSON.stringify(options), measureFn(measurer)),
    );
  }

  /** A master's own objects, as a display list. */
  masterLayer(master: string, measurer: Measurer, options: DisplayOptions = {}): DisplayList {
    return read(() =>
      this.#inner.masterLayer(master, JSON.stringify(options), measureFn(measurer)),
    );
  }

  /** A slide's notes page: its size, the slide picture's box, and the page's own drawing
   * (SLIDES-RENDER-006). */
  notesPage(slide: string, measurer: Measurer, options: DisplayOptions = {}): NotesPage {
    return read(() => this.#inner.notesPage(slide, JSON.stringify(options), measureFn(measurer)));
  }

  /** A slide's notes as the notes pane shows them: laid out at `width` px, named
   * `<slide>:notes`; `null` while the slide has no notes body (SLIDES-EDIT-001). */
  notesText(
    slide: string,
    width: number,
    measurer: Measurer,
    options: DisplayOptions = {},
  ): TextItem | null {
    return read(() =>
      this.#inner.notesText(slide, width, JSON.stringify(options), measureFn(measurer)),
    );
  }

  /** The masters, each with its layouts and the slides on them (SLIDES-MODEL-018). */
  masters(): MasterView[] {
    return read(() => this.#inner.masters());
  }

  /** The sections, each with its first slide's index and its slide count. */
  sections(): SectionView[] {
    if (this.#sectionsCache?.rev === this.#mutationRev) return this.#sectionsCache.value;
    const value = read<SectionView[]>(() => this.#inner.sections());
    this.#sectionsCache = { rev: this.#mutationRev, value };
    return value;
  }

  /** What the file had that the deck cannot keep or show (SLIDES-PPTX-006). */
  importReport(): Finding[] {
    return read(() => this.#inner.importReport());
  }

  /** Text that overflows, objects off the slide, missing assets, approximations. */
  issues(measurer: Measurer, slide?: string): Issue[] {
    return read(() => this.#inner.issues(slide, measureFn(measurer)));
  }

  /** An asset's bytes, when the deck has them. */
  assetBytes(asset: string): Uint8Array<ArrayBuffer> | undefined {
    return this.#inner.assetBytes(asset) as Uint8Array<ArrayBuffer> | undefined;
  }

  /** The embedded fonts' faces the deck can be drawn with (SLIDES-MODEL-016). */
  fontFaces(): FontFaceView[] {
    return read(() => this.#inner.fontFaces());
  }

  /** The TrueType or OpenType font an embedded font face's asset holds. */
  fontData(asset: string): Uint8Array | undefined {
    return this.#inner.fontData(asset);
  }

  /** The assets the deck names whose bytes it does not have. */
  missingAssets(): string[] {
    return read(() => this.#inner.missingAssets());
  }

  /** A table's style, options, rows, columns and cells. */
  table(id: string): TableView | null {
    return read(() => this.#inner.table(id));
  }

  /** The built-in table styles in the gallery's order, then the file's own. */
  tableStyles(): TableStyleView[] {
    return read(() => this.#inner.tableStyles());
  }

  /** The Picture Styles gallery's names, in its order (`setPictureStyle`'s 0 to 27). */
  pictureStyles(): string[] {
    return read(() => this.#inner.pictureStyles());
  }

  /** A picture's asset, crop, fit, transparency, corrections and alt text. */
  picture(id: string): PictureView | null {
    return read(() => this.#inner.picture(id));
  }

  /** A chart's spec and data, its colours worked out. */
  chart(id: string): ChartView | null {
    return read(() => this.#inner.chart(id));
  }

  /** What Copy takes for `pasteFrom` in another deck: slides, or objects from one slide, with
   * what they use. Pictures are named by SHA-256: the other deck adds them first. */
  clip(ids: string[]): Clip {
    return read(() => this.#inner.clip(ids));
  }

  free(): void {
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}
