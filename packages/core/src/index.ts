import init, {
  initSync,
  Document as WasmDocument,
  addAsset as wasmAddAsset,
  assetBytes as wasmAssetBytes,
  evictPageAssets as wasmEvictPageAssets,
  clearPageAssets as wasmClearPageAssets,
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
} from '../wasm/usual_wasm.js';
import {
  consumeCheckpointDelta,
  packChunks,
  unpackCheckpoint,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
export { unpackCheckpoint };
import { call } from './errors.ts';
import { updateView, type EditorView } from './editorView.ts';
import {
  docFromDocx as ioDocFromDocx,
  docToDocx as ioDocToDocx,
  isIoLoaded,
  loadIo,
  loadIoSync,
  registerIoAssetSink,
  snapshotFromDocx as ioSnapshotFromDocx,
  type DocxLeftOut,
  type DocxRead,
} from './io.ts';
import { parseJson, toJson } from './json.ts';
registerIoAssetSink((bytes) => wasmAddAsset(bytes, undefined));
export { isIoLoaded, loadIo, loadIoSync };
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
  VerticalAlign,
} from '../wasm/usual_wasm.js';
// Vite folds this branch away in ordinary builds, including the timing wrappers.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
import { instrument, measure } from './boundaryPerf.ts';
if (perf) instrument(WasmDocument);
const createDocument = perf ? measure('new', () => new WasmDocument(), true) : undefined;
const importSnapshot = perf ? measure('snapshotFromDocx', ioSnapshotFromDocx) : ioSnapshotFromDocx;
const importDocx = perf ? measure('docFromDocx', ioDocFromDocx) : ioDocFromDocx;
let loading: Promise<void> | undefined;

/**
 * Loads the engine, in a browser: from the `.wasm` file beside this module, once. Everything
 * else here needs it to have finished.
 */
export function loadCore(): Promise<void> {
  loading ??= init().then(() => undefined);
  return loading;
}

/**
 * Loads the engine at once, from its bytes (Node, where there is nothing to fetch) or its
 * compiled module (an embedding environment that provides a compiled module).
 */
export function loadCoreSync(wasm: BufferSource | WebAssembly.Module): void {
  initSync({ module: wasm });
  loading = Promise.resolve();
}

export { CoreError } from './errors.ts';
export { Workbook } from './sheets.ts';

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
 * Keeps a picture's bytes for this page and returns their asset ID (CHANGE-ASSET-001): the
 * lowercase hex SHA-256 of the bytes. An operation that inserts a picture names only the asset,
 * so its bytes are added first. With a format, the bytes must be an image of it, up to 4 MB.
 */
export function addAsset(bytes: Uint8Array, format?: ImageFormat): string {
  return call(() => wasmAddAsset(bytes, format));
}

/** The bytes of an asset this page was given, if it was. */
export function assetBytes(asset: string): Uint8Array<ArrayBuffer> | undefined {
  return wasmAssetBytes(asset) as Uint8Array<ArrayBuffer> | undefined;
}

/** Evicts all page-cached assets whose IDs are not in `keepIds`. Returns the number evicted. */
export function evictPageAssets(keepIds: readonly string[]): number {
  return wasmEvictPageAssets([...keepIds]);
}

/** Clears all page-cached assets. Returns the number cleared. */
export function clearPageAssets(): number {
  return wasmClearPageAssets();
}

// Also in JSON written as a string within it, as an operation may carry a whole file.
const NAMED_ASSET = /\\?"asset\\?":\\?"([0-9a-f]{64})/g;

/** The asset IDs a document's or workbook's JSON (or operations) names, each once. */
export function namedAssets(json: string): string[] {
  if (!json.includes('asset')) return [];
  const ids = new Set<string>();
  for (const m of json.matchAll(NAMED_ASSET)) ids.add(m[1] as string);
  return [...ids];
}

/** The assets the JSON names whose bytes this page has, for a copy elsewhere (a worker). */
export function pageAssets(json: string): [asset: string, bytes: Uint8Array][] {
  return namedAssets(json).flatMap((id) => {
    const bytes = assetBytes(id);
    return bytes ? [[id, bytes] as [string, Uint8Array]] : [];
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
export class Document implements Disposable {
  #inner: WasmDocument;
  #editor?: EditorView;
  #docRev = 0;
  #stylesCache?:
    | { mode: 'editor'; styles: Doc['styles']; defaults: Doc['styleDefaults']; value: DocStyle[] }
    | { mode: 'rev'; rev: number; value: DocStyle[] };
  private constructor(inner: WasmDocument) {
    this.#inner = inner;
  }
  static create() {
    return new Document(createDocument ? createDocument() : new WasmDocument());
  }
  static fromJson(json: string) {
    return new Document(call(() => WasmDocument.fromJson(json)));
  }
  static openEditor(json: string) {
    const model = Document.fromJson(json);
    model.editorView();
    return model;
  }
  static fromDoc(doc: Doc, comments?: CommentThread[]) {
    return new Document(
      call(() =>
        WasmDocument.fromDoc(toJson(doc), comments === undefined ? undefined : toJson(comments)),
      ),
    );
  }
  static fromCheckpointPacked(bytes: Uint8Array) {
    return new Document(call(() => WasmDocument.fromCheckpointPacked(bytes)));
  }
  static fromCheckpoint(manifest: Uint8Array, chunks: ChunkSource) {
    const { keys, data, lengths } = packChunks(chunks);
    return new Document(call(() => WasmDocument.fromCheckpoint(manifest, keys, data, lengths)));
  }
  apply(input: Op | Op[]): Op[] {
    const ops = Array.isArray(input) ? input : [input];
    const opsJson = toJson(ops);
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
  linkValue(id: string): LinkValue {
    return parseJson<LinkValue>(call(() => this.#inner.linkValue(id)));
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
      const bytes = assetBytes(id);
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
  /** Keeps a picture's bytes for this document and the page; see `addAsset`. */
  addAsset(bytes: Uint8Array, format?: ImageFormat): string {
    return call(() => this.#inner.addAsset(bytes, format));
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
      const bytes = assetBytes(id);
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
export function snapshotFromDocx(bytes: Uint8Array): { content: string; leftOut: DocxLeftOut } {
  return importSnapshot(bytes);
}
export function docFromDocx(bytes: Uint8Array): DocxRead {
  return importDocx(bytes);
}
