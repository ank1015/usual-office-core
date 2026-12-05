import init, {
  initSync,
  Document as WasmDocument,
  docFromDocx as wasmDocFromDocx,
  snapshotFromDocx as wasmSnapshotFromDocx,
  type Doc,
  type DocRange,
  type Op,
  type DocBlock,
  type Paragraph,
  type Suggestion,
  type CommentThread,
  type DocxRead,
} from '../wasm/usual_wasm.js';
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
  DocxRead,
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
  DocxLeftOut,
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
const perf = import.meta.env?.['VITE_BOUNDARY_PERF'] === '1';
import { instrument, measure } from './boundaryPerf.ts';
if (perf) instrument(WasmDocument);
const createDocument = perf
  ? measure('new', () => new WasmDocument(), true)
  : () => new WasmDocument();
const importSnapshot = perf
  ? measure('snapshotFromDocx', wasmSnapshotFromDocx)
  : wasmSnapshotFromDocx;
const importDocx = perf ? measure('docFromDocx', wasmDocFromDocx) : wasmDocFromDocx;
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

/**
 * Why the engine refused something. `code` is the kind, which stays the same between
 * versions (such as `invalid_doc`); the message is for people.
 */
export class CoreError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CoreError';
    this.code = code;
  }
}

/** The engine's errors, which start with their code in brackets, as `CoreError`s. */
function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const match = /^\[([a-zA-Z_]+)\] (.*)$/s.exec(message);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      throw new CoreError(match[1], match[2]);
    }
    throw new CoreError('unknown', message);
  }
}

/** The paragraph-only editor and scripts skip table and TOC blocks. */
export function bodyParagraphs(blocks: readonly (DocBlock | Paragraph)[]): Paragraph[] {
  return blocks.flatMap((block) => {
    if (!('kind' in block)) return [block];
    if (block.kind !== 'paragraph') return [];
    const { kind: _kind, ...paragraph } = block;
    return [paragraph];
  });
}

/** An open document. Apply one operation or a batch, then retain the reverse for undo. */
export class Document implements Disposable {
  #inner: WasmDocument;
  private constructor(inner: WasmDocument) {
    this.#inner = inner;
  }
  static create() {
    return new Document(createDocument());
  }
  static fromJson(json: string) {
    return new Document(call(() => WasmDocument.fromJson(json)));
  }
  static fromDoc(doc: Doc, comments?: CommentThread[]) {
    return new Document(call(() => WasmDocument.fromDoc(doc, comments)));
  }
  apply(input: Op | Op[]): Op[] {
    return call(() => this.#inner.apply(Array.isArray(input) ? input : [input]));
  }
  view() {
    return call(() => this.#inner.view());
  }
  suggestEdits(ops: Op[], mark: Suggestion) {
    return call(() => this.#inner.suggestEdits(ops, mark));
  }
  linkValue(id: string) {
    return call(() => this.#inner.linkValue(id));
  }
  resolveAnchor(id: string) {
    return call(() => this.#inner.resolveAnchor(id));
  }
  rangeAfter(range: DocRange, ops: Op[]) {
    return call(() => this.#inner.rangeAfter(range, ops));
  }
  docx(title = 'Document'): Uint8Array<ArrayBuffer> {
    return call(() => this.#inner.docx(title) as Uint8Array<ArrayBuffer>);
  }
  comments() {
    return call(() => this.#inner.comments());
  }
  docStyles() {
    return call(() => this.#inner.docStyles());
  }
  docTableStyles() {
    return call(() => this.#inner.docTableStyles());
  }
  toJson() {
    return this.#inner.toJson();
  }
  free() {
    this.#inner.free();
  }
  [Symbol.dispose]() {
    this.free();
  }
}
export function snapshotFromDocx(bytes: Uint8Array) {
  return call(() => importSnapshot(bytes));
}
export function docFromDocx(bytes: Uint8Array): DocxRead {
  return call(() => importDocx(bytes));
}
