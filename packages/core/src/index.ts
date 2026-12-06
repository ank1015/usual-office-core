import init, {
  initSync,
  Document as WasmDocument,
  docFromDocx as wasmDocFromDocx,
  snapshotFromDocx as wasmSnapshotFromDocx,
  type Doc,
  type DocRange,
  type DocStyle,
  type DocTableStyle,
  type DocxLeftOut,
  type LinkValue,
  type Op,
  type DocBlock,
  type Paragraph,
  type ResolvedAnchor,
  type Suggestion,
  type CommentThread,
  type DocxRead,
  type ViewChanges,
} from '../wasm/usual_wasm.js';
import { call } from './errors.ts';
import { updateView, type EditorView } from './editorView.ts';
import { parseJson, toJson } from './json.ts';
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
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
import { instrument, measure } from './boundaryPerf.ts';
if (perf) instrument(WasmDocument);
const createDocument = perf ? measure('new', () => new WasmDocument(), true) : undefined;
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

/** Native contents at the last checkpoint and the operations since, in apply order. */
export type WorkerSnapshot = { content: string; pending: Op[] };

/** An open document. Apply one operation or a batch, then retain the reverse for undo. */
export class Document implements Disposable {
  #inner: WasmDocument;
  #editor?: EditorView;
  #checkpoint?: { content: string; pendingJson: string[] };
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
    model.#checkpoint = { content: json, pendingJson: [] };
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
  apply(input: Op | Op[]): Op[] {
    const ops = Array.isArray(input) ? input : [input];
    const opsJson = toJson(ops);
    if (!this.#editor) return parseJson<Op[]>(call(() => this.#inner.apply(opsJson)));
    const changes = parseJson<ViewChanges>(call(() => this.#inner.applyChanges(opsJson)));
    this.#editor = updateView(this.#editor, changes);
    if (this.#checkpoint && changes.reverse.length) {
      // Immutable JSON string avoids structuredClone on every keystroke while insulating from mutation.
      this.#checkpoint.pendingJson.push(opsJson);
    }
    return changes.reverse;
  }
  /** A shared, read-only projection of the current document for editor consumers. */
  editorView(): EditorView {
    return (this.#editor ??= parseJson<EditorView>(call(() => this.#inner.editorView())));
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
    return call(() => this.#inner.docx(title) as Uint8Array<ArrayBuffer>);
  }
  comments(): CommentThread[] {
    return parseJson<CommentThread[]>(call(() => this.#inner.comments()));
  }
  docStyles(): DocStyle[] {
    return parseJson<DocStyle[]>(call(() => this.#inner.docStyles()));
  }
  docTableStyles(): DocTableStyle[] {
    return parseJson<DocTableStyle[]>(call(() => this.#inner.docTableStyles()));
  }
  toJson() {
    const content = this.#inner.toJson();
    if (this.#checkpoint) this.#checkpoint = { content, pendingJson: [] };
    return content;
  }
  /** Capture the exact click-time state for an export worker. */
  workerSnapshot(): WorkerSnapshot {
    return this.#checkpoint
      ? {
          content: this.#checkpoint.content,
          pending: this.#checkpoint.pendingJson.flatMap((chunk) => parseJson<Op[]>(chunk)),
        }
      : { content: this.toJson(), pending: [] };
  }
  free() {
    this.#inner.free();
  }
  [Symbol.dispose]() {
    this.free();
  }
}
export function snapshotFromDocx(bytes: Uint8Array): { content: string; leftOut: DocxLeftOut } {
  return parseJson<{ content: string; leftOut: DocxLeftOut }>(call(() => importSnapshot(bytes)));
}
export function docFromDocx(bytes: Uint8Array): DocxRead {
  return parseJson<DocxRead>(call(() => importDocx(bytes)));
}
