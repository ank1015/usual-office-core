// The headless workbook runtime for servers and workers (`@usual-office/core/server`): a
// Cloudflare Durable Object, a Node process. Zero Office I/O, zero UI code, zero thread-local
// state. It holds any engines a bundle was built with (`usual_bundle::bundle!`); the built-in
// bundle (`usual-wasm-server`) has the four, and a custom bundle's module is passed in the same
// way (`WorkbookRuntime.fromBookJson(json, myBundle)`).

import initServer, {
  initSync as initServerSync,
  WorkbookRuntime as BuiltInRuntime,
} from '../wasm-server/usual_wasm_server.js';
import {
  packChunks,
  unpackCheckpoint,
  unpackCheckpointBatch,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
import { call } from './errors.ts';
import { parseJson, toJson } from './json.ts';

export type { CheckpointDelta, ChunkSource } from './checkpoint.ts';
export { unpackCheckpoint, unpackCheckpointBatch } from './checkpoint.ts';
export { CoreError } from './errors.ts';

export type TargetDelta = CheckpointDelta & { target: string };

export type AppliedChange = {
  reverseId: string;
  /** Reverse `Change` object (embedded directly, omitted when `noReverse: true`). */
  reverse?: Record<string, unknown>;
  touched: string[];
};

export type AppliedBatch = {
  applied: number;
  touched: string[];
};

export type ApplyOptions = {
  accepted?: boolean;
  only?: 'mounted' | string[];
  noReverse?: boolean;
};

/** A kind of engine a runtime can mount. */
export type EngineInfo = {
  /** The kind of its change parts, as `document`. */
  kind: string;
  /** `one`: an engine per tab; `shared`: one engine backs every tab of its kinds (the sheets). */
  span: 'one' | 'shared';
  /** The kinds of book tab it backs. */
  tabKinds: string[];
  /** Whether it reads and writes its native JSON here. */
  json: boolean;
};

/** An address in a tab another tab links to. */
export type LinkAddress = { anchor: string } | { range: string };

/** What a link reads: the value, or why there is none. */
export type LinkResult =
  | { value: Record<string, unknown> }
  | { error: 'missingFile' | 'missingAddress' | 'noAccess' | 'wrongKind' | 'cycle' };

/** The wasm class a bundle exports (`usual_bundle::bundle!`). */
export interface BundleRuntime {
  engines(): string;
  bookJson(): string;
  bookCheckpoint(): Uint8Array;
  tabJson(target: string): string;
  mountNew(kind: string, tab?: string | null): void;
  mountJson(kind: string, tab: string | null | undefined, json: string): void;
  mountPacked(kind: string, tab: string | null | undefined, bytes: Uint8Array): void;
  mountCheckpoint(
    kind: string,
    tab: string | null | undefined,
    manifest: Uint8Array,
    keys: string[],
    data: Uint8Array,
    lengths: Uint32Array,
  ): void;
  unmountTab(target: string): boolean;
  evictUnlistedTabs(): number;
  mountedTabs(): string[];
  isMounted(target: string): boolean;
  linkValue(tab: string, addressJson: string): string;
  applyChangeJson(changeJson: string, optionsJson?: string | null): string;
  applyChangesBatchJson(changesJson: string, optionsJson?: string | null): string;
  checkpointDirtyPacked(target: string): Uint8Array;
  checkpointFullPacked(target: string): Uint8Array;
  checkpointAllDirtyPacked(): Uint8Array;
  addAsset(bytes: Uint8Array, format?: string | null): string;
  assetBytes(id: string): Uint8Array | undefined;
  referencedAssetIds(): string[];
  evictUnusedAssets(): number;
  totalAssetBytes(): number;
  free(): void;
}

/** A bundle's module, once loaded: its `WorkbookRuntime` class. */
export interface Bundle {
  WorkbookRuntime: {
    fromBookJson(bookJson: string): BundleRuntime;
    fromBookCheckpoint(bytes: Uint8Array): BundleRuntime;
  };
}

/** The built-in bundle: the four engines. Load it first with `loadServer`/`loadServerSync`. */
export const builtInBundle: Bundle = { WorkbookRuntime: BuiltInRuntime };

let serverLoading: Promise<void> | undefined;

/** Loads the built-in server module via `fetch`. */
export function loadServer(): Promise<void> {
  serverLoading ??= initServer().then(() => undefined);
  return serverLoading;
}

/** Loads the built-in server module synchronously (Cloudflare DO, Node, tests). */
export function loadServerSync(wasm: BufferSource | WebAssembly.Module): void {
  initServerSync({ module: wasm });
  serverLoading = Promise.resolve();
}

/** A workbook as a server or worker holds it: its structure, the engines mounted so far (by
 * target: a tab's ID, or a shared engine's kind as `sheets`), and their assets. */
export class WorkbookRuntime implements Disposable {
  #inner: BundleRuntime;

  private constructor(inner: BundleRuntime) {
    this.#inner = inner;
  }

  /** A runtime for a workbook, from its structure's JSON, with a bundle's engines. */
  static fromBookJson(bookJson: string, bundle: Bundle = builtInBundle): WorkbookRuntime {
    return new WorkbookRuntime(call(() => bundle.WorkbookRuntime.fromBookJson(bookJson)));
  }

  /** A runtime for a workbook, from its structure's checkpoint, with a bundle's engines. */
  static fromBookCheckpoint(bytes: Uint8Array, bundle: Bundle = builtInBundle): WorkbookRuntime {
    return new WorkbookRuntime(call(() => bundle.WorkbookRuntime.fromBookCheckpoint(bytes)));
  }

  /** The kinds of engine it can mount. */
  engines(): EngineInfo[] {
    return parseJson<EngineInfo[]>(this.#inner.engines());
  }

  bookJson(): string {
    return this.#inner.bookJson();
  }

  bookCheckpoint(): Uint8Array<ArrayBuffer> {
    return this.#inner.bookCheckpoint() as Uint8Array<ArrayBuffer>;
  }

  /** The native JSON of `book` or a mounted engine. */
  tabJson(target: string): string {
    return call(() => this.#inner.tabJson(target));
  }

  /** Mounts a new, empty engine of a kind at a tab (no tab for a shared engine, as `sheets`). */
  mountNew(kind: string, tab?: string): void {
    call(() => this.#inner.mountNew(kind, tab));
  }

  /** Mounts an engine from its native JSON file. */
  mountJson(kind: string, tab: string | undefined, json: string): void {
    call(() => this.#inner.mountJson(kind, tab, json));
  }

  /** Mounts an engine from a packed checkpoint. */
  mountPacked(kind: string, tab: string | undefined, bytes: Uint8Array): void {
    call(() => this.#inner.mountPacked(kind, tab, bytes));
  }

  /** Mounts an engine from a manifest and its chunks. */
  mountCheckpoint(
    kind: string,
    tab: string | undefined,
    manifest: Uint8Array,
    chunks: ChunkSource,
  ): void {
    const { keys, data, lengths } = packChunks(chunks);
    call(() => this.#inner.mountCheckpoint(kind, tab, manifest, keys, data, lengths));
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

  /** The value at an address in a tab, from that tab's engine. */
  linkValue(tab: string, at: LinkAddress): LinkResult {
    return parseJson<LinkResult>(call(() => this.#inner.linkValue(tab, toJson(at))));
  }

  applyChangeJson(changeJson: string, options?: ApplyOptions): AppliedChange {
    const optsJson = options === undefined ? undefined : toJson(options);
    return parseJson<AppliedChange>(call(() => this.#inner.applyChangeJson(changeJson, optsJson)));
  }

  /** Replays a JSON array of accepted changes in 1 WASM crossing (with `noReverse: true`). */
  applyChangesBatchJson(changesJson: string, options?: ApplyOptions): AppliedBatch {
    const optsJson = options === undefined ? undefined : toJson(options);
    return parseJson<AppliedBatch>(
      call(() => this.#inner.applyChangesBatchJson(changesJson, optsJson)),
    );
  }

  checkpointDirtyPacked(target: string): Uint8Array<ArrayBuffer> {
    return call(() => this.#inner.checkpointDirtyPacked(target)) as Uint8Array<ArrayBuffer>;
  }

  checkpointFullPacked(target: string): Uint8Array<ArrayBuffer> {
    return call(() => this.#inner.checkpointFullPacked(target)) as Uint8Array<ArrayBuffer>;
  }

  checkpointAllDirtyPacked(): Uint8Array<ArrayBuffer> {
    return this.#inner.checkpointAllDirtyPacked() as Uint8Array<ArrayBuffer>;
  }

  checkpointDirty(target: string): TargetDelta {
    return { target, ...unpackCheckpoint(this.checkpointDirtyPacked(target)) };
  }

  checkpointFull(target: string): TargetDelta {
    return { target, ...unpackCheckpoint(this.checkpointFullPacked(target)) };
  }

  checkpointAllDirty(): TargetDelta[] {
    return unpackCheckpointBatch(this.checkpointAllDirtyPacked());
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
