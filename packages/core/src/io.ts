// Lazy Office I/O loader (.docx, .xlsx, .pptx) backed by `usual-wasm-io`.
// Normal browser startup never downloads or compiles `usual_wasm_io_bg.wasm`.

import initIo, {
  initSync as initIoSync,
  docFromDocx as wasmDocFromDocx,
  snapshotFromDocx as wasmSnapshotFromDocx,
  docToDocx as wasmDocToDocx,
  readXlsx as wasmReadXlsx,
  workbookToXlsx as wasmWorkbookToXlsx,
  appendXlsx as wasmAppendXlsx,
  fromPptx as wasmFromPptx,
  slidesToPptx as wasmSlidesToPptx,
  type ImportedOffice,
} from '../wasm-io/usual_wasm_io.js';
import type { CommentThread, Doc } from '../wasm-docs/usual_wasm_docs.js';
import { putPageAsset } from './assets.ts';
import { packEntries, unpackEntries } from './checkpoint.ts';
import { call, CoreError } from './errors.ts';
import { parseJson } from './json.ts';
export { CoreError };

/** What a `.docx` file held that could not be represented directly. */
export interface DocxLeftOut {
  pictures: number;
  tables: number;
  textBoxes: number;
  notes: number;
  comments: number;
  headersAndFooters: number;
  links: number;
  trackedChanges: number;
  breaks: number;
  styles: number;
}

/** Result of reading a `.docx` file into a document model + comments + left-out summary. */
export interface DocxRead {
  doc: Doc;
  comments: CommentThread[];
  leftOut: DocxLeftOut;
}

const encoder = new TextEncoder();

let ioLoading: Promise<void> | undefined;
let ioLoaded = false;
let assetSink: ((bytes: Uint8Array) => void) | undefined;

/** Registers a sink (used by `@usual-office/core` on the main thread) so legacy import helpers
 * mirror extracted assets into `usual-wasm`'s page store without `io.ts` importing `usual-wasm`. */
export function registerIoAssetSink(sink: (bytes: Uint8Array) => void): void {
  assetSink = sink;
}

/** Lazily fetches and instantiates `usual_wasm_io_bg.wasm` once (for Office import/export). */
export function loadIo(): Promise<void> {
  if (ioLoaded) return Promise.resolve();
  ioLoading ??= initIo().then(() => {
    ioLoaded = true;
  });
  return ioLoading;
}

/** Synchronously instantiates `usual_wasm_io_bg.wasm` (used in Node/Vitest and custom hosts). */
export function loadIoSync(wasm: BufferSource | WebAssembly.Module): void {
  initIoSync({ module: wasm });
  ioLoaded = true;
  ioLoading = Promise.resolve();
}

/** Returns whether the lazy Office I/O WASM module has been loaded. */
export function isIoLoaded(): boolean {
  return ioLoaded;
}

function ensureIoLoaded(): void {
  if (!ioLoaded) {
    throw new CoreError(
      'invalid_state',
      'Office I/O WASM module is not loaded; call await loadIo() before importing or exporting Office files',
    );
  }
}

function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === 'string' ? encoder.encode(input) : input;
}

/** Consumes `ImportedOffice` and returns `{ json, assets }` directly without touching `usual-wasm`. */
function consumeImportedOfficeWithAssets(imported: ImportedOffice): {
  json: string;
  assets: Record<string, Uint8Array<ArrayBuffer>>;
} {
  try {
    const json = imported.takeJson();
    const ids = imported.takeAssetIds();
    const data = imported.takeAssetData();
    const lengths = imported.takeAssetLengths();
    const assets: Record<string, Uint8Array<ArrayBuffer>> = {};
    if (ids.length > 0) {
      for (const [id, bytes] of unpackEntries(ids, data, lengths)) {
        assets[id] = bytes;
      }
    }
    return { json, assets };
  } finally {
    imported.free();
  }
}

/** Registers assets extracted by `usual-wasm-io` into the shared JS page asset registry. */
function consumeImportedOffice(imported: ImportedOffice): string {
  const { json, assets } = consumeImportedOfficeWithAssets(imported);
  for (const [id, bytes] of Object.entries(assets)) {
    putPageAsset(id, bytes);
    assetSink?.(bytes);
  }
  return json;
}

export function docFromDocx(bytes: Uint8Array): DocxRead {
  ensureIoLoaded();
  const imported = call(() => wasmDocFromDocx(bytes));
  return parseJson<DocxRead>(consumeImportedOffice(imported));
}

/** Standalone `.docx` import returning extracted assets directly (zero `usual-wasm` dependency). */
export function importDocxWithAssets(
  bytes: Uint8Array,
): DocxRead & { assets: Record<string, Uint8Array<ArrayBuffer>> } {
  ensureIoLoaded();
  const { json, assets } = consumeImportedOfficeWithAssets(call(() => wasmDocFromDocx(bytes)));
  return { ...parseJson<DocxRead>(json), assets };
}

export function snapshotFromDocx(bytes: Uint8Array): { content: string; leftOut: DocxLeftOut } {
  ensureIoLoaded();
  const imported = call(() => wasmSnapshotFromDocx(bytes));
  return parseJson<{ content: string; leftOut: DocxLeftOut }>(consumeImportedOffice(imported));
}

/** Standalone `.docx` snapshot import returning extracted assets directly (zero `usual-wasm` dependency). */
export function importDocxSnapshotWithAssets(bytes: Uint8Array): {
  content: string;
  leftOut: DocxLeftOut;
  assets: Record<string, Uint8Array<ArrayBuffer>>;
} {
  ensureIoLoaded();
  const { json, assets } = consumeImportedOfficeWithAssets(call(() => wasmSnapshotFromDocx(bytes)));
  return { ...parseJson<{ content: string; leftOut: DocxLeftOut }>(json), assets };
}

export function docToDocx(
  checkpointOrJson: Uint8Array | string,
  assets: readonly (readonly [string, Uint8Array])[] = [],
  title = 'Document',
): Uint8Array<ArrayBuffer> {
  ensureIoLoaded();
  const { keys, data, lengths } = packEntries(assets);
  return call(() =>
    wasmDocToDocx(toBytes(checkpointOrJson), keys, data, lengths, title),
  ) as Uint8Array<ArrayBuffer>;
}

export function readXlsx(bytes: Uint8Array, prefix = ''): { content: string; leftOut: string[] } {
  ensureIoLoaded();
  const imported = call(() => wasmReadXlsx(bytes, prefix));
  const [content, leftOut] = parseJson<[string, string[]]>(consumeImportedOffice(imported));
  return { content, leftOut };
}

/** Standalone `.xlsx` import returning extracted assets directly (zero `usual-wasm` dependency). */
export function importXlsxWithAssets(
  bytes: Uint8Array,
  prefix = '',
): { content: string; leftOut: string[]; assets: Record<string, Uint8Array<ArrayBuffer>> } {
  ensureIoLoaded();
  const { json, assets } = consumeImportedOfficeWithAssets(call(() => wasmReadXlsx(bytes, prefix)));
  const [content, leftOut] = parseJson<[string, string[]]>(json);
  return { content, leftOut, assets };
}

export function workbookToXlsx(
  checkpointOrJson: Uint8Array | string,
  assets: readonly (readonly [string, Uint8Array])[] = [],
): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
  ensureIoLoaded();
  const { keys, data, lengths } = packEntries(assets);
  const exported = call(() => wasmWorkbookToXlsx(toBytes(checkpointOrJson), keys, data, lengths));
  try {
    const bytes = exported.takeBytes() as Uint8Array<ArrayBuffer>;
    const leftOut = parseJson<string[]>(exported.omittedJson());
    return { bytes, leftOut };
  } finally {
    exported.free();
  }
}

export function appendXlsx(
  existingCheckpointOrJson: Uint8Array | string,
  sourceCheckpointOrJson: Uint8Array | string,
  names: string[],
): string {
  ensureIoLoaded();
  return call(() =>
    wasmAppendXlsx(toBytes(existingCheckpointOrJson), toBytes(sourceCheckpointOrJson), names),
  );
}

export function fromPptxRaw(bytes: Uint8Array): {
  checkpoint: Uint8Array<ArrayBuffer>;
  assetIds: string[];
  assetData: Uint8Array<ArrayBuffer>;
  assetLengths: Uint32Array<ArrayBuffer>;
} {
  ensureIoLoaded();
  const imported = call(() => wasmFromPptx(bytes));
  try {
    return {
      checkpoint: imported.takeCheckpoint() as Uint8Array<ArrayBuffer>,
      assetIds: imported.takeAssetIds(),
      assetData: imported.takeAssetData() as Uint8Array<ArrayBuffer>,
      assetLengths: imported.takeAssetLengths() as Uint32Array<ArrayBuffer>,
    };
  } finally {
    imported.free();
  }
}

/** Standalone `.pptx` import returning packed checkpoint + assets record directly. */
export function importPptxWithAssets(bytes: Uint8Array): {
  checkpoint: Uint8Array<ArrayBuffer>;
  assets: Record<string, Uint8Array<ArrayBuffer>>;
} {
  const { checkpoint, assetIds, assetData, assetLengths } = fromPptxRaw(bytes);
  const assets: Record<string, Uint8Array<ArrayBuffer>> = {};
  if (assetIds.length > 0) {
    for (const [id, payload] of unpackEntries(assetIds, assetData, assetLengths)) {
      assets[id] = payload;
    }
  }
  return { checkpoint, assets };
}

export function slidesToPptx(
  checkpointOrJson: Uint8Array | string,
  assets: readonly (readonly [string, Uint8Array])[] = [],
  format?: 'pptx' | 'potx' | 'ppsx',
): Uint8Array<ArrayBuffer> {
  ensureIoLoaded();
  const { keys, data, lengths } = packEntries(assets);
  return call(() =>
    wasmSlidesToPptx(toBytes(checkpointOrJson), keys, data, lengths, format),
  ) as Uint8Array<ArrayBuffer>;
}
