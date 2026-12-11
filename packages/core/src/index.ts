import {
  Document as WasmDocument,
  type Doc,
  type DocRange,
  type DocStyle,
  type DocTableStyle,
  type LinkValue,
  type Op,
  type DocBlock,
  type Paragraph,
  type ResolvedAnchor,
  type Suggestion,
  type CommentThread,
  type ImageFormat,
  type ViewChanges,
} from '../wasm-docs/usual_wasm_docs.js';
import {
  AssetStore,
  keepAsset,
  lendMissingAssets,
  lendNamedAssets,
  mirrorHeldAssets,
  namedAssets,
} from './assets.ts';
import {
  consumeCheckpointDelta,
  packChunks,
  unpackCheckpoint,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
export { unpackCheckpoint };
import { call, CoreError } from './errors.ts';
import { updateView, type EditorView } from './editorView.ts';
import type { EngineHandle, LinkAddress, OpenOptions, PartContext } from './engine.ts';
import {
  docFromDocx as ioDocFromDocx,
  docToDocx as ioDocToDocx,
  snapshotFromDocx as ioSnapshotFromDocx,
  type DocxLeftOut,
  type DocxRead,
} from './io.ts';
import { parseJson, toJson } from './json.ts';
export { AssetStore, namedAssets };
export { ENGINES, isLoaded, load, type EngineName, type LoadOptions } from './load.ts';
export type { AppliedPart, EngineHandle, LinkAddress, OpenOptions, PartContext } from './engine.ts';
export type { CheckpointDelta, ChunkSource, DocxLeftOut, DocxRead };
export type {
  LinkReference,
  LinkValue,
  LinkState,
  LinkError,
  LinkTarget,
  LinkedBlock,
  Bookmark,
  ResolvedAnchor,
  CaptionLabel,
  ReferenceDisplay,
  BandRevision,
  FormatProperty,
  FormatRevision,
  RevisionCategory,
  TableRevision,
  DrawingAnchor,
  DrawingAxis,
  DrawingShape,
  TextBoxStory,
  PictureBorder,
  PictureWrap,
  SectionOptions,
  SectionStart,
  MarginStory,
  MarginVariant,
  PageNumberFormat,
  CommentThread,
  DocRange,
  Doc,
  DocPage,
  DocMargins,
  Paragraph,
  Run,
  DocPlace,
  DocAfter,
  Border,
  Suggestion,
  NumberingFormat,
  ParagraphAlign,
  BorderLines,
  MarkChanges,
  BorderEdge,
  Comment,
  DocStyle,
  NamedStyle,
  TextScript,
  UnderlineStyle,
  DocColumns,
  DocBody,
  DocPictureSize,
  ParagraphList,
  Marks,
  BorderStyle,
  Change,
  LineRule,
  ListLevel,
  ListNumbering,
  ParagraphBorders,
  TabAlignment,
  TabLeader,
  TabStop,
  ParagraphChanges,
  DocBorder,
  DocCell,
  DocCellChanges,
  DocNote,
  DocPageChanges,
  DocRow,
  DocTable,
  DocTableChanges,
  DocTableStyle,
  SplitCellIds,
  Toc,
  TocEntry,
  TocOptions,
  DocBlock,
  DocBorderStyle,
  DocBorderDisplay,
  DocBorderEffect,
  DocBorderSide,
  DocLineNumbers,
  LineNumberRestart,
  DocObject,
  DocPart,
  ImageFormat,
  NoteKind,
  NoteOptions,
  NoteFormat,
  NoteRestart,
  NotePlacement,
  Op,
  OriginalPicture,
  PictureAppearance,
  TableCondition,
  VerticalAlign,
} from '../wasm-docs/usual_wasm_docs.js';
// Vite folds this branch away in ordinary builds, including the timing wrappers.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
import { instrument, measure } from './boundaryPerf.ts';
if (perf) instrument(WasmDocument);
const createDocument = perf ? measure('new', () => new WasmDocument(), true) : undefined;
const importSnapshot = perf ? measure('snapshotFromDocx', ioSnapshotFromDocx) : ioSnapshotFromDocx;
const importDocx = perf ? measure('docFromDocx', ioDocFromDocx) : ioDocFromDocx;

export { CoreError } from './errors.ts';

/** The paragraph-only editor and scripts skip table and TOC blocks. */
export function bodyParagraphs(blocks: readonly (DocBlock | Paragraph)[]): Paragraph[] {
  return blocks.flatMap((block) => {
    if (!('kind' in block)) return [block];
    if (block.kind !== 'paragraph') return [];
    const { kind: _kind, ...paragraph } = block;
    return [paragraph];
  });
}

/**
 * Packed binary checkpoint snapshot of a document and the bytes of the assets it names:
 * a worker can export `.docx` directly via `@usual-office/core/io` without loading `usual-wasm`.
 */
export type WorkerSnapshot = {
  checkpoint: Uint8Array<ArrayBuffer> | string;
  assets: [asset: string, bytes: Uint8Array][];
};

let cachedDocTableStyles: DocTableStyle[] | undefined;

/** An open document. Apply one operation or a batch, then retain the reverse for undo. */
export class Document implements EngineHandle<Op> {
  readonly kind = 'document';
  #inner: WasmDocument;
  #assets: AssetStore;
  #lentAssets: Set<string>;
  #editor?: EditorView;
  #docRev = 0;
  #stylesCache?:
    | { mode: 'editor'; styles: Doc['styles']; defaults: Doc['styleDefaults']; value: DocStyle[] }
    | { mode: 'rev'; rev: number; value: DocStyle[] };
  private constructor(inner: WasmDocument, options: OpenOptions, syncAssets = false) {
    this.#inner = inner;
    this.#assets = options.assets ?? new AssetStore();
    if (syncAssets) {
      this.#lentAssets = mirrorHeldAssets(inner, this.#assets);
      lendMissingAssets(inner, this.#assets, this.#lentAssets);
    } else {
      this.#lentAssets = new Set();
    }
  }
  static create(options: OpenOptions = {}) {
    return new Document(createDocument ? createDocument() : new WasmDocument(), options);
  }
  /** The document a native file holds; the bytes of the assets it names come from `assets`. */
  static fromJson(json: string, options: OpenOptions = {}) {
    return new Document(
      call(() => WasmDocument.fromJson(json)),
      options,
      true,
    );
  }
  static openEditor(json: string, options: OpenOptions = {}) {
    const model = Document.fromJson(json, options);
    model.editorView();
    return model;
  }
  static fromDoc(doc: Doc, comments?: CommentThread[], options: OpenOptions = {}) {
    return new Document(
      call(() =>
        WasmDocument.fromDoc(toJson(doc), comments === undefined ? undefined : toJson(comments)),
      ),
      options,
      true,
    );
  }
  static fromCheckpointPacked(bytes: Uint8Array, options: OpenOptions = {}) {
    return new Document(
      call(() => WasmDocument.fromCheckpointPacked(bytes)),
      options,
      true,
    );
  }
  static fromCheckpoint(manifest: Uint8Array, chunks: ChunkSource, options: OpenOptions = {}) {
    const { keys, data, lengths } = packChunks(chunks);
    return new Document(
      call(() => WasmDocument.fromCheckpoint(manifest, keys, data, lengths)),
      options,
      true,
    );
  }
  /** The store its asset bytes are kept in. */
  get assetStore(): AssetStore {
    return this.#assets;
  }
  /** Applies a change's document part (`EngineHandle`): the operations carry their own
   * authors and times, so the context is not needed. */
  applyPart(ops: Op[], _ctx: PartContext): { reverse: Op[] } {
    return { reverse: this.apply(ops) };
  }
  apply(input: Op | Op[]): Op[] {
    const ops = Array.isArray(input) ? input : [input];
    const opsJson = toJson(ops);
    lendNamedAssets(this.#inner, opsJson, this.#assets, this.#lentAssets);
    if (!this.#editor) {
      const reverse = parseJson<Op[]>(call(() => this.#inner.apply(opsJson)));
      this.#docRev += 1;
      return reverse;
    }
    const changes = parseJson<ViewChanges>(call(() => this.#inner.applyChanges(opsJson)));
    this.#editor = updateView(this.#editor, changes);
    this.#docRev += 1;
    return changes.reverse;
  }
  /** A shared, read-only projection of the current document for editor consumers. */
  editorView(): EditorView {
    return (this.#editor ??= parseJson<EditorView>(call(() => this.#inner.editorView())));
  }
  /** Starts tracking the editor view after replaying changes. */
  openEditorView(_checkpoint?: string): EditorView {
    return this.editorView();
  }
  view(): Doc {
    return parseJson<Doc>(call(() => this.#inner.view()));
  }
  suggestEdits(ops: Op[], mark: Suggestion): Op[] {
    return parseJson<Op[]>(call(() => this.#inner.suggestEdits(toJson(ops), toJson(mark))));
  }
  /**
   * The value a data link to an anchor gives (LINK-VALUE-001): `linkValue(anchor)`, or as every
   * engine handle takes it, `linkValue(part, { anchor })`. A document has no addresses of its
   * own: a range is `missingAddress`.
   */
  linkValue(anchor: string): LinkValue;
  linkValue(part: string | undefined, at: LinkAddress): LinkValue;
  linkValue(first: string | undefined, at?: LinkAddress): LinkValue {
    let anchor: string;
    if (at === undefined) anchor = first ?? '';
    else if ('anchor' in at) anchor = at.anchor;
    else throw new CoreError('missingAddress', 'A document has no addresses, only anchors.');
    return parseJson<LinkValue>(call(() => this.#inner.linkValue(anchor)));
  }
  resolveAnchor(id: string): ResolvedAnchor | null {
    return parseJson<ResolvedAnchor | null>(call(() => this.#inner.resolveAnchor(id)));
  }
  rangeAfter(range: DocRange, ops: Op[]): DocRange {
    return parseJson<DocRange>(call(() => this.#inner.rangeAfter(toJson(range), toJson(ops))));
  }
  docx(title = 'Document'): Uint8Array<ArrayBuffer> {
    const packed = this.#inner.checkpointPacked();
    const assets: [string, Uint8Array][] = [];
    for (const id of this.assetIds()) {
      const bytes = this.#assets.get(id) ?? this.#inner.assetBytes(id);
      if (bytes) assets.push([id, bytes]);
    }
    return ioDocToDocx(packed, assets, title);
  }
  checkpointPacked(): Uint8Array<ArrayBuffer> {
    return this.#inner.checkpointPacked() as Uint8Array<ArrayBuffer>;
  }
  checkpointFull(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointFull());
  }
  /** A full chunked checkpoint (`EngineHandle`): `checkpointFull()`. */
  checkpoint(): CheckpointDelta {
    return this.checkpointFull();
  }
  checkpointDirty(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointDirty());
  }
  comments(): CommentThread[] {
    return parseJson<CommentThread[]>(call(() => this.#inner.comments()));
  }
  docStyles(): DocStyle[] {
    if (this.#editor) {
      const styles = this.#editor.doc.styles;
      const defaults = this.#editor.doc.styleDefaults;
      if (
        this.#stylesCache?.mode === 'editor' &&
        this.#stylesCache.styles === styles &&
        this.#stylesCache.defaults === defaults
      ) {
        return this.#stylesCache.value;
      }
      const value = parseJson<DocStyle[]>(call(() => this.#inner.docStyles()));
      this.#stylesCache = { mode: 'editor', styles, defaults, value };
      return value;
    }
    if (this.#stylesCache?.mode === 'rev' && this.#stylesCache.rev === this.#docRev) {
      return this.#stylesCache.value;
    }
    const value = parseJson<DocStyle[]>(call(() => this.#inner.docStyles()));
    this.#stylesCache = { mode: 'rev', rev: this.#docRev, value };
    return value;
  }
  docTableStyles(): DocTableStyle[] {
    return (cachedDocTableStyles ??= parseJson<DocTableStyle[]>(
      call(() => this.#inner.docTableStyles()),
    ));
  }
  /** The file, naming its pictures' assets; their bytes are kept beside it (CHANGE-ASSET-001). */
  toJson() {
    return this.#inner.toJson();
  }
  /** The file with the bytes of the assets it names, for a copy with nowhere else to find them. */
  toJsonWithAssets() {
    return this.#inner.toJson(true);
  }
  /** Keeps a picture's bytes for this document and in its store; returns their asset ID. With
   * a format, the bytes must be an image of it, up to 4 MB (CHANGE-ASSET-001). */
  addAsset(bytes: Uint8Array, format?: ImageFormat): string {
    const id = call(() => this.#inner.addAsset(bytes, format));
    keepAsset(this.#assets, id, bytes);
    this.#lentAssets.add(id);
    return id;
  }
  /** The asset IDs its content names: its pictures', their originals' and embedded parts'. */
  assetIds(): string[] {
    return this.#inner.assetIds();
  }
  /** Capture the exact click-time state as a packed binary checkpoint for an export worker. */
  workerSnapshot(): {
    checkpoint: Uint8Array<ArrayBuffer>;
    assets: [asset: string, bytes: Uint8Array][];
  } {
    const checkpoint = this.checkpointPacked();
    const assets: [string, Uint8Array][] = [];
    for (const id of this.assetIds()) {
      const bytes = this.#assets.get(id) ?? this.#inner.assetBytes(id);
      if (bytes) assets.push([id, bytes]);
    }
    return { checkpoint, assets };
  }
  free() {
    this.#inner.free();
  }
  [Symbol.dispose]() {
    this.free();
  }
}
/** A `.docx` file's document as a native file; the pictures' bytes go to `assets`. */
export function snapshotFromDocx(
  bytes: Uint8Array,
  assets?: AssetStore,
): { content: string; leftOut: DocxLeftOut } {
  return importSnapshot(bytes, assets);
}
/** A `.docx` file's document model; the pictures' bytes go to `assets`. */
export function docFromDocx(bytes: Uint8Array, assets?: AssetStore): DocxRead {
  return importDocx(bytes, assets);
}
