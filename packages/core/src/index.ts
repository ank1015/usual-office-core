import initDocs, {
  initSync as initDocsSync,
  Document as WasmDocument,
  hashAsset as wasmDocsHashAsset,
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
  addAsset,
  assetBytes,
  clearPageAssets,
  evictPageAssets,
  lendMissingAssets,
  lendNamedAssets,
  mirrorHeldAssets,
  namedAssets,
  pageAssets,
  putPageAsset,
  registerAssetHasher,
} from './assets.ts';
import { isBookLoaded, loadBook, loadBookSync } from './book.ts';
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
  snapshotFromDocx as ioSnapshotFromDocx,
  type DocxLeftOut,
  type DocxRead,
} from './io.ts';
import { parseJson, toJson } from './json.ts';
export {
  addAsset,
  assetBytes,
  clearPageAssets,
  evictPageAssets,
  isBookLoaded,
  isIoLoaded,
  loadBook,
  loadBookSync,
  loadIo,
  loadIoSync,
  namedAssets,
  pageAssets,
};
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
} from '../wasm-docs/usual_wasm_docs.js';
// Vite folds this branch away in ordinary builds, including the timing wrappers.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
import { instrument, measure } from './boundaryPerf.ts';
if (perf) instrument(WasmDocument);
const createDocument = perf ? measure('new', () => new WasmDocument(), true) : undefined;
const importSnapshot = perf ? measure('snapshotFromDocx', ioSnapshotFromDocx) : ioSnapshotFromDocx;
const importDocx = perf ? measure('docFromDocx', ioDocFromDocx) : ioDocFromDocx;

let docsLoading: Promise<void> | undefined;
let docsLoaded = false;

/** Lazily fetches and instantiates `usual_wasm_docs_bg.wasm` once (for document tabs). */
export function loadDocs(): Promise<void> {
  if (docsLoaded) return Promise.resolve();
  docsLoading ??= initDocs().then(() => {
    docsLoaded = true;
    registerAssetHasher(wasmDocsHashAsset);
  });
  return docsLoading;
}

/** Synchronously instantiates `usual_wasm_docs_bg.wasm` (used in Node/Vitest and custom hosts). */
export function loadDocsSync(wasm: BufferSource | WebAssembly.Module): void {
  initDocsSync({ module: wasm });
  docsLoaded = true;
  docsLoading = Promise.resolve();
  registerAssetHasher(wasmDocsHashAsset);
}

/** Returns whether the lazy document engine WASM module has been loaded. */
export function isDocsLoaded(): boolean {
  return docsLoaded;
}

/**
 * Loads the lightweight book-structure WASM module (`usual_wasm_book_bg.wasm`).
 * Individual content engines are loaded lazily via `loadDocs()`, `loadSheets()`, `loadCanvas()`,
 * and `loadSlides()`, or all together via `loadAllEngines()`.
 */
export function loadCore(): Promise<void> {
  return loadBook();
}

/** Loads the book-structure module and all four content-engine WASM modules in parallel. */
export async function loadAllEngines(): Promise<void> {
  const [sheets, canvas, slides] = await Promise.all([
    import('./sheets.ts'),
    import('./canvas.ts'),
    import('./slides.ts'),
  ]);
  await Promise.all([
    loadBook(),
    loadDocs(),
    sheets.loadSheets(),
    canvas.loadCanvas(),
    slides.loadSlides(),
  ]);
}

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
export class Document implements Disposable {
  #inner: WasmDocument;
  #lentAssets: Set<string>;
  #editor?: EditorView;
  #docRev = 0;
  #stylesCache?:
    | { mode: 'editor'; styles: Doc['styles']; defaults: Doc['styleDefaults']; value: DocStyle[] }
    | { mode: 'rev'; rev: number; value: DocStyle[] };
  private constructor(inner: WasmDocument, syncAssets = false) {
    this.#inner = inner;
    if (syncAssets) {
      this.#lentAssets = mirrorHeldAssets(inner);
      lendMissingAssets(inner, this.#lentAssets);
    } else {
      this.#lentAssets = new Set();
    }
  }
  static create() {
    return new Document(createDocument ? createDocument() : new WasmDocument());
  }
  static fromJson(json: string) {
    return new Document(
      call(() => WasmDocument.fromJson(json)),
      true,
    );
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
      true,
    );
  }
  static fromCheckpointPacked(bytes: Uint8Array) {
    return new Document(
      call(() => WasmDocument.fromCheckpointPacked(bytes)),
      true,
    );
  }
  static fromCheckpoint(manifest: Uint8Array, chunks: ChunkSource) {
    const { keys, data, lengths } = packChunks(chunks);
    return new Document(
      call(() => WasmDocument.fromCheckpoint(manifest, keys, data, lengths)),
      true,
    );
  }
  apply(input: Op | Op[]): Op[] {
    const ops = Array.isArray(input) ? input : [input];
    const opsJson = toJson(ops);
    lendNamedAssets(this.#inner, opsJson, this.#lentAssets);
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
      const bytes = assetBytes(id) ?? this.#inner.assetBytes(id);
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
    const id = call(() => this.#inner.addAsset(bytes, format));
    putPageAsset(id, bytes);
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
      const bytes = assetBytes(id) ?? this.#inner.assetBytes(id);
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
