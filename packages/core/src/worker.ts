// Headless Cloudflare Durable Object / server WASM runtime (`@usual-office/core/worker`).
// Zero Office I/O, zero UI/viewport code, zero thread-local state.

import initWorker, {
  initSync as initWorkerSync,
  WorkerRuntime as WasmWorkerRuntime,
  type WorkerCheckpointDelta as RawWorkerDelta,
} from '../wasm-worker/usual_wasm_worker.js';
import {
  consumeCheckpointDelta,
  packChunks,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
import { call } from './errors.ts';
import { parseJson, toJson } from './json.ts';

export type { CheckpointDelta, ChunkSource } from './checkpoint.ts';
export { CoreError } from './errors.ts';

export type WorkerTargetDelta = CheckpointDelta & { target: string };

export type WorkerAppliedChange = {
  reverseId: string;
  reverseJson: string;
  touched: string[];
};

export type WorkerApplyOptions = {
  accepted?: boolean;
  only?: 'mounted' | string[];
};

let workerLoading: Promise<void> | undefined;

/** Loads the headless worker WASM module via `fetch`. */
export function loadWorker(): Promise<void> {
  workerLoading ??= initWorker().then(() => undefined);
  return workerLoading;
}

/** Loads the headless worker WASM module synchronously (Cloudflare DO, Node, tests). */
export function loadWorkerSync(wasm: BufferSource | WebAssembly.Module): void {
  initWorkerSync({ module: wasm });
  workerLoading = Promise.resolve();
}

function consumeTargetDelta(raw: RawWorkerDelta): WorkerTargetDelta {
  const target = raw.target();
  const delta = consumeCheckpointDelta(raw);
  return { target, ...delta };
}

/** Headless workbook runtime for Cloudflare Durable Objects and server workers. */
export class WorkerRuntime implements Disposable {
  #inner: WasmWorkerRuntime;

  private constructor(inner: WasmWorkerRuntime) {
    this.#inner = inner;
  }

  static create(bookJson: string): WorkerRuntime {
    return new WorkerRuntime(call(() => WasmWorkerRuntime.create(bookJson)));
  }

  static fromBookJson(bookJson: string): WorkerRuntime {
    return new WorkerRuntime(call(() => WasmWorkerRuntime.fromBookJson(bookJson)));
  }

  static fromBookCheckpoint(bytes: Uint8Array): WorkerRuntime {
    return new WorkerRuntime(call(() => WasmWorkerRuntime.fromBookCheckpoint(bytes)));
  }

  bookJson(): string {
    return this.#inner.bookJson();
  }

  bookCheckpoint(): Uint8Array<ArrayBuffer> {
    return this.#inner.bookCheckpoint() as Uint8Array<ArrayBuffer>;
  }

  tabJson(target: string): string {
    return call(() => this.#inner.tabJson(target));
  }

  mountDocCheckpoint(tab: string, manifest: Uint8Array, chunks: ChunkSource): void {
    const { keys, data, lengths } = packChunks(chunks);
    call(() => this.#inner.mountDocCheckpoint(tab, manifest, keys, data, lengths));
  }

  mountDocPacked(tab: string, bytes: Uint8Array): void {
    call(() => this.#inner.mountDocPacked(tab, bytes));
  }

  mountDocJson(tab: string, json: string): void {
    call(() => this.#inner.mountDocJson(tab, json));
  }

  mountNewDoc(tab: string): void {
    this.#inner.mountNewDoc(tab);
  }

  mountSheetsCheckpoint(manifest: Uint8Array, chunks: ChunkSource): void {
    const { keys, data, lengths } = packChunks(chunks);
    call(() => this.#inner.mountSheetsCheckpoint(manifest, keys, data, lengths));
  }

  mountSheetsPacked(bytes: Uint8Array): void {
    call(() => this.#inner.mountSheetsPacked(bytes));
  }

  mountSheetsJson(json: string): void {
    call(() => this.#inner.mountSheetsJson(json));
  }

  mountNewSheets(): void {
    this.#inner.mountNewSheets();
  }

  mountCanvasCheckpoint(tab: string, manifest: Uint8Array, chunks: ChunkSource): void {
    const { keys, data, lengths } = packChunks(chunks);
    call(() => this.#inner.mountCanvasCheckpoint(tab, manifest, keys, data, lengths));
  }

  mountCanvasPacked(tab: string, bytes: Uint8Array): void {
    call(() => this.#inner.mountCanvasPacked(tab, bytes));
  }

  mountCanvasJson(tab: string, json: string): void {
    call(() => this.#inner.mountCanvasJson(tab, json));
  }

  mountNewCanvas(tab: string): void {
    this.#inner.mountNewCanvas(tab);
  }

  mountSlidesCheckpoint(tab: string, manifest: Uint8Array, chunks: ChunkSource): void {
    const { keys, data, lengths } = packChunks(chunks);
    call(() => this.#inner.mountSlidesCheckpoint(tab, manifest, keys, data, lengths));
  }

  mountSlidesPacked(tab: string, bytes: Uint8Array): void {
    call(() => this.#inner.mountSlidesPacked(tab, bytes));
  }

  mountSlidesJson(tab: string, json: string): void {
    call(() => this.#inner.mountSlidesJson(tab, json));
  }

  unmountTab(target: string): boolean {
    return this.#inner.unmountTab(target);
  }

  evictUnlistedTabs(): number {
    return this.#inner.evictUnlistedTabs();
  }

  mountedTabs(): string[] {
    return this.#inner.mountedTabs();
  }

  isMounted(target: string): boolean {
    return this.#inner.isMounted(target);
  }

  applyChangeJson(changeJson: string, options?: WorkerApplyOptions): WorkerAppliedChange {
    const optsJson = options === undefined ? undefined : toJson(options);
    return parseJson<WorkerAppliedChange>(
      call(() => this.#inner.applyChangeJson(changeJson, optsJson)),
    );
  }

  checkpointDirty(target: string): WorkerTargetDelta {
    return consumeTargetDelta(call(() => this.#inner.checkpointDirty(target)));
  }

  checkpointFull(target: string): WorkerTargetDelta {
    return consumeTargetDelta(call(() => this.#inner.checkpointFull(target)));
  }

  checkpointAllDirty(): WorkerTargetDelta[] {
    const batch = this.#inner.checkpointAllDirty();
    try {
      const out: WorkerTargetDelta[] = [];
      const len = batch.len();
      for (let i = 0; i < len; i++) {
        const item = batch.takeAt(i);
        if (item) out.push(consumeTargetDelta(item));
      }
      return out;
    } finally {
      batch.free();
    }
  }

  addAsset(bytes: Uint8Array, format?: string): string {
    return call(() => this.#inner.addAsset(bytes, format));
  }

  assetBytes(id: string): Uint8Array<ArrayBuffer> | undefined {
    return this.#inner.assetBytes(id) as Uint8Array<ArrayBuffer> | undefined;
  }

  referencedAssetIds(): string[] {
    return this.#inner.referencedAssetIds();
  }

  evictUnusedAssets(): number {
    return this.#inner.evictUnusedAssets();
  }

  totalAssetBytes(): number {
    return this.#inner.totalAssetBytes();
  }

  free(): void {
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}
