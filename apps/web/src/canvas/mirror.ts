// Client-side reactive mirror of the canvas engine shell (Tier 1 metadata + Tier 2 scoped
// lazy caches). Populated once from `canvas.editorSnapshot()` and updated incrementally via
// `EditorDelta` after every batch — keeping zero WASM crossings during render, pan/zoom,
// hover, and selection, and matching the wire shape needed for a future hosted collab server.
import type {
  Anchor,
  AssetEntry,
  Canvas,
  CatalogEntry,
  CommentCount,
  EditorDelta,
  EditorSnapshot,
  FontFamily,
  FrameEntry,
  Guide,
  LayerEntry,
  LibraryLink,
  LibraryUpdate,
  LinkView,
  PageEntry,
  Prototype,
  Publication,
  PublishEntry,
  Theme,
  ThreadView,
  Token,
  TokenKind,
  TreeEntry,
  UsageRead,
} from '@usual-office/core/canvas';
import { useCallback, useRef, useSyncExternalStore } from 'react';

import type { CanvasSession } from './session.ts';

const EMPTY_FRAMES: readonly FrameEntry[] = Object.freeze([]);
const EMPTY_GUIDES: readonly Guide[] = Object.freeze([]);
const EMPTY_LINKS: readonly LinkView[] = Object.freeze([]);
const EMPTY_LAYERS: readonly LayerEntry[] = Object.freeze([]);
const EMPTY_TREE: readonly TreeEntry[] = Object.freeze([]);
const EMPTY_USAGES: readonly UsageRead[] = Object.freeze([]);
const EMPTY_TOKENS: readonly Token[] = Object.freeze([]);

export type LibraryState = {
  readonly publication: Publication | null;
  readonly libraryLinks: readonly LibraryLink[];
  readonly libraryUpdates: readonly LibraryUpdate[];
};

function groupByPage<T extends { page: string }>(items: readonly T[]): Map<string, readonly T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    let list = map.get(item.page);
    if (!list) {
      list = [];
      map.set(item.page, list);
    }
    list.push(item);
  }
  return map;
}

function groupLinksByFrame(links: readonly LinkView[]): Map<string, readonly LinkView[]> {
  const map = new Map<string, LinkView[]>();
  for (const link of links) {
    const seen = new Set<string>();
    for (const use of link.uses) {
      if (seen.has(use.frame)) continue;
      seen.add(use.frame);
      let list = map.get(use.frame);
      if (!list) {
        list = [];
        map.set(use.frame, list);
      }
      list.push(link);
    }
  }
  return map;
}

function groupTokensByKind(tokens: readonly Token[]): Map<TokenKind, readonly Token[]> {
  const map = new Map<TokenKind, Token[]>();
  for (const token of tokens) {
    let list = map.get(token.kind);
    if (!list) {
      list = [];
      map.set(token.kind, list);
    }
    list.push(token);
  }
  return map;
}

function indexById<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.id, item);
  return map;
}

type Revisioned<T> = { revision: number; value: T };

export class CanvasMirror {
  #canvas: Canvas;
  #listeners = new Set<() => void>();

  // Tier 1 slices: reference-stable unless patched by a delta.
  #revision = 0;
  #pages: readonly PageEntry[] = [];
  #pageById: ReadonlyMap<string, PageEntry> = new Map();
  #frames: readonly FrameEntry[] = [];
  /**
   * An HTML tab's page is drawn at the window's size, not its stored one (HTML-VIEW-001): every
   * frame entry takes this size while it is set. The engine keeps the stored size.
   */
  #display: { width: number; height: number } | undefined;
  #frameById: ReadonlyMap<string, FrameEntry> = new Map();
  #framesByPage: ReadonlyMap<string, readonly FrameEntry[]> = new Map();
  #guides: readonly Guide[] = [];
  #guidesByPage: ReadonlyMap<string, readonly Guide[]> = new Map();
  #assets: readonly AssetEntry[] = [];
  #assetById: ReadonlyMap<string, AssetEntry> = new Map();
  #assetHashes: Readonly<Record<string, string>> = {};
  #fonts: readonly FontFamily[] = [];
  #tokens: readonly Token[] = [];
  #tokensByKind: ReadonlyMap<TokenKind, readonly Token[]> = new Map();
  #themes: readonly Theme[] = [];
  #components: readonly CatalogEntry[] = [];
  #componentById: ReadonlyMap<string, CatalogEntry> = new Map();
  #deletedComponents: readonly CatalogEntry[] = [];
  #libraryState: LibraryState = { publication: null, libraryLinks: [], libraryUpdates: [] };
  #commentCounts: Readonly<Record<string, CommentCount>> = {};
  #links: readonly LinkView[] = [];
  #linksByFrame: ReadonlyMap<string, readonly LinkView[]> = new Map();
  #linksByPage = new Map<string, readonly LinkView[]>();
  #anchors: readonly Anchor[] = [];

  // Tier 2 version clocks + lazy scoped caches.
  #commentsVersion = 0;
  #protoVersion = 0;
  #tokensVersion = 0;
  #componentsVersion = 0;
  #pageCommentsCache = new Map<string, { version: number; value: readonly ThreadView[] }>();
  #allCommentsCache: { version: number; value: readonly ThreadView[] } | undefined;
  #protoCache: { version: number; value: Prototype } | undefined;
  #publishPreviewCache: { version: number; value: readonly PublishEntry[] } | undefined;
  #resolvedTokens = new Map<string, string | null>();
  #frameThemeCache = new Map<string, { key: string; value: string | null }>();
  #frameLayersCache = new Map<string, Revisioned<readonly LayerEntry[]>>();
  #frameLayerMapCache = new Map<
    string,
    Revisioned<ReadonlyMap<string, { layer: LayerEntry; parent: string | null }>>
  >();
  #frameTreeCache = new Map<string, Revisioned<readonly TreeEntry[]>>();
  #frameTreeMapCache = new Map<string, Revisioned<ReadonlyMap<string, TreeEntry>>>();
  #frameInstancesCache = new Map<string, Revisioned<readonly UsageRead[]>>();

  constructor(canvas: Canvas) {
    this.#canvas = canvas;
    this.#loadSnapshot(canvas.editorSnapshot());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #loadSnapshot(snap: EditorSnapshot): void {
    this.#revision = snap.revision;
    this.#pages = snap.pages;
    this.#pageById = indexById(snap.pages);
    const frames = snap.frames.map(this.#sized);
    this.#frames = frames;
    this.#frameById = indexById(frames);
    this.#framesByPage = groupByPage(frames);
    this.#guides = snap.guides;
    this.#guidesByPage = groupByPage(snap.guides);
    this.#assets = snap.assets;
    this.#assetById = indexById(snap.assets);
    this.#assetHashes = snap.assetHashes;
    this.#fonts = snap.fonts;
    this.#tokens = snap.tokens;
    this.#tokensByKind = groupTokensByKind(snap.tokens);
    this.#themes = snap.themes;
    this.#components = snap.components;
    this.#componentById = indexById(snap.components);
    this.#deletedComponents = snap.deletedComponents;
    this.#libraryState = {
      publication: snap.publication ?? null,
      libraryLinks: snap.libraryLinks,
      libraryUpdates: snap.libraryUpdates,
    };
    this.#commentCounts = snap.commentCounts;
    this.#links = snap.links;
    this.#linksByFrame = groupLinksByFrame(snap.links);
    this.#linksByPage.clear();
    this.#anchors = snap.anchors;

    this.#commentsVersion++;
    this.#protoVersion++;
    this.#tokensVersion++;
    this.#componentsVersion++;
    this.#pageCommentsCache.clear();
    this.#allCommentsCache = undefined;
    this.#protoCache = undefined;
    this.#publishPreviewCache = undefined;
    this.#resolvedTokens.clear();
    this.#frameThemeCache.clear();
    this.#frameLayersCache.clear();
    this.#frameLayerMapCache.clear();
    this.#frameTreeCache.clear();
    this.#frameTreeMapCache.clear();
    this.#frameInstancesCache.clear();
  }

  #sized = (entry: FrameEntry): FrameEntry =>
    this.#display && (entry.width !== this.#display.width || entry.height !== this.#display.height)
      ? { ...entry, width: this.#display.width, height: this.#display.height }
      : entry;

  /** Draws every frame at this size (an HTML tab's window, HTML-VIEW-001), or as stored. */
  setDisplaySize(size: { width: number; height: number } | undefined): void {
    const same =
      size === this.#display ||
      (size &&
        this.#display &&
        size.width === this.#display.width &&
        size.height === this.#display.height);
    if (same) return;
    this.#display = size && { width: size.width, height: size.height };
    this.#loadSnapshot(this.#canvas.editorSnapshot());
    this.#notify();
  }

  /** Full resync (used on reload or conflict). */
  syncAll(canvas: Canvas): void {
    this.#canvas = canvas;
    this.#loadSnapshot(canvas.editorSnapshot());
    this.#notify();
  }

  /** Applies an incremental engine delta, preserving references of every untouched slice. */
  applyDelta(delta: EditorDelta): void {
    this.#revision = delta.revision;
    let changed = false;

    if (delta.pages !== undefined) {
      this.#pages = delta.pages;
      this.#pageById = indexById(delta.pages);
      changed = true;
    }

    if (delta.framesAll !== undefined) {
      const frames = delta.framesAll.map(this.#sized);
      this.#frames = frames;
      this.#frameById = indexById(frames);
      this.#framesByPage = groupByPage(frames);
      this.#linksByPage.clear();
      this.#pruneFrameCaches();
      changed = true;
    } else if (delta.framesPatch !== undefined && delta.framesPatch.length > 0) {
      const byId = new Map(this.#frameById);
      const patchedIds = new Map<string, FrameEntry>();
      const touchedPages = new Set<string>();
      for (const raw of delta.framesPatch) {
        const entry = this.#sized(raw);
        const prev = byId.get(entry.id);
        if (prev && prev.page !== entry.page) touchedPages.add(prev.page);
        touchedPages.add(entry.page);
        byId.set(entry.id, entry);
        patchedIds.set(entry.id, entry);
      }
      this.#frameById = byId;
      this.#frames = this.#frames.map((f) => patchedIds.get(f.id) ?? f);
      const byPage = new Map(this.#framesByPage);
      for (const page of touchedPages) {
        const existing = byPage.get(page);
        if (existing) {
          byPage.set(
            page,
            existing.map((f) => patchedIds.get(f.id) ?? f),
          );
        }
      }
      this.#framesByPage = byPage;
      changed = true;
    }

    if (delta.guides !== undefined) {
      this.#guides = delta.guides;
      this.#guidesByPage = groupByPage(delta.guides);
      changed = true;
    }

    if (delta.assets !== undefined) {
      this.#assets = delta.assets;
      this.#assetById = indexById(delta.assets);
      changed = true;
    }
    if (delta.assetHashes !== undefined) {
      this.#assetHashes = delta.assetHashes;
      changed = true;
    }
    if (delta.fonts !== undefined) {
      this.#fonts = delta.fonts;
      changed = true;
    }

    if (delta.tokens !== undefined) {
      this.#tokens = delta.tokens;
      this.#tokensByKind = groupTokensByKind(delta.tokens);
      this.#tokensVersion++;
      this.#componentsVersion++;
      this.#resolvedTokens.clear();
      this.#publishPreviewCache = undefined;
      changed = true;
    }
    if (delta.themes !== undefined) {
      this.#themes = delta.themes;
      if (delta.tokens === undefined) {
        this.#tokensVersion++;
        this.#componentsVersion++;
        this.#resolvedTokens.clear();
        this.#publishPreviewCache = undefined;
      }
      changed = true;
    }

    if (delta.components !== undefined) {
      this.#components = delta.components;
      this.#componentById = indexById(delta.components);
      this.#componentsVersion++;
      this.#publishPreviewCache = undefined;
      // A frame's instances say whether their component was deleted.
      this.#frameInstancesCache.clear();
      changed = true;
    }
    if (delta.deletedComponents !== undefined) {
      this.#deletedComponents = delta.deletedComponents;
      this.#frameInstancesCache.clear();
      changed = true;
    }

    if (
      delta.publicationChanged ||
      delta.libraryLinks !== undefined ||
      delta.libraryUpdates !== undefined
    ) {
      this.#libraryState = {
        publication: delta.publicationChanged
          ? (delta.publication ?? null)
          : this.#libraryState.publication,
        libraryLinks: delta.libraryLinks ?? this.#libraryState.libraryLinks,
        libraryUpdates: delta.libraryUpdates ?? this.#libraryState.libraryUpdates,
      };
      this.#componentsVersion++;
      this.#publishPreviewCache = undefined;
      changed = true;
    }

    if (delta.commentCounts !== undefined) {
      this.#commentCounts = delta.commentCounts;
      changed = true;
    }

    if (delta.links !== undefined) {
      this.#links = delta.links;
      this.#linksByFrame = groupLinksByFrame(delta.links);
      this.#linksByPage.clear();
      changed = true;
    }

    if (delta.anchors !== undefined) {
      this.#anchors = delta.anchors;
      changed = true;
    }

    if (delta.commentsDirty) {
      this.#commentsVersion++;
      this.#pageCommentsCache.clear();
      this.#allCommentsCache = undefined;
      changed = true;
    }

    if (delta.protoDirty) {
      this.#protoVersion++;
      this.#protoCache = undefined;
      changed = true;
    }

    if (changed) this.#notify();
  }

  #pruneFrameCaches(): void {
    const keep = this.#frameById;
    for (const id of this.#frameLayersCache.keys())
      if (!keep.has(id)) this.#frameLayersCache.delete(id);
    for (const id of this.#frameLayerMapCache.keys())
      if (!keep.has(id)) this.#frameLayerMapCache.delete(id);
    for (const id of this.#frameTreeCache.keys())
      if (!keep.has(id)) this.#frameTreeCache.delete(id);
    for (const id of this.#frameTreeMapCache.keys())
      if (!keep.has(id)) this.#frameTreeMapCache.delete(id);
    for (const id of this.#frameInstancesCache.keys())
      if (!keep.has(id)) this.#frameInstancesCache.delete(id);
    for (const id of this.#frameThemeCache.keys())
      if (!keep.has(id)) this.#frameThemeCache.delete(id);
  }

  // Tier 1 reads (zero WASM calls).

  get revision(): number {
    return this.#revision;
  }
  get pages(): readonly PageEntry[] {
    return this.#pages;
  }
  get pageById(): ReadonlyMap<string, PageEntry> {
    return this.#pageById;
  }
  page(id: string): PageEntry | undefined {
    return this.#pageById.get(id);
  }
  get frames(): readonly FrameEntry[] {
    return this.#frames;
  }
  get frameById(): ReadonlyMap<string, FrameEntry> {
    return this.#frameById;
  }
  frame(id: string): FrameEntry | undefined {
    return this.#frameById.get(id);
  }
  framesOnPage(page: string): readonly FrameEntry[] {
    return this.#framesByPage.get(page) ?? EMPTY_FRAMES;
  }
  get guides(): readonly Guide[] {
    return this.#guides;
  }
  guidesOnPage(page: string): readonly Guide[] {
    return this.#guidesByPage.get(page) ?? EMPTY_GUIDES;
  }
  get assets(): readonly AssetEntry[] {
    return this.#assets;
  }
  asset(id: string): AssetEntry | undefined {
    return this.#assetById.get(id);
  }
  get assetHashes(): Readonly<Record<string, string>> {
    return this.#assetHashes;
  }
  get fonts(): readonly FontFamily[] {
    return this.#fonts;
  }
  get tokens(): readonly Token[] {
    return this.#tokens;
  }
  tokensOfKind(kind: TokenKind): readonly Token[] {
    return this.#tokensByKind.get(kind) ?? EMPTY_TOKENS;
  }
  get themes(): readonly Theme[] {
    return this.#themes;
  }
  get components(): readonly CatalogEntry[] {
    return this.#components;
  }
  component(id: string): CatalogEntry | undefined {
    return this.#componentById.get(id);
  }
  get deletedComponents(): readonly CatalogEntry[] {
    return this.#deletedComponents;
  }
  get libraryState(): LibraryState {
    return this.#libraryState;
  }
  get publication(): Publication | null {
    return this.#libraryState.publication;
  }
  get libraryLinks(): readonly LibraryLink[] {
    return this.#libraryState.libraryLinks;
  }
  get libraryUpdates(): readonly LibraryUpdate[] {
    return this.#libraryState.libraryUpdates;
  }
  get commentCounts(): Readonly<Record<string, CommentCount>> {
    return this.#commentCounts;
  }
  get links(): readonly LinkView[] {
    return this.#links;
  }
  linksOnFrame(frame: string): readonly LinkView[] {
    return this.#linksByFrame.get(frame) ?? EMPTY_LINKS;
  }
  linksOnPage(page: string): readonly LinkView[] {
    const cached = this.#linksByPage.get(page);
    if (cached) return cached;
    if (this.#links.length === 0) {
      this.#linksByPage.set(page, EMPTY_LINKS);
      return EMPTY_LINKS;
    }
    // In the engine's order, as `canvas.links()` gives them.
    const onPage = new Set<string>();
    for (const f of this.framesOnPage(page))
      for (const l of this.#linksByFrame.get(f.id) ?? []) onPage.add(l.id);
    const out = onPage.size === 0 ? [] : this.#links.filter((l) => onPage.has(l.id));
    const frozen = out.length === 0 ? EMPTY_LINKS : out;
    this.#linksByPage.set(page, frozen);
    return frozen;
  }
  get anchors(): readonly Anchor[] {
    return this.#anchors;
  }

  // Tier 2 lazy caches (fetched at most once per version / frame revision).

  get commentsVersion(): number {
    return this.#commentsVersion;
  }
  get protoVersion(): number {
    return this.#protoVersion;
  }
  get tokensVersion(): number {
    return this.#tokensVersion;
  }
  get componentsVersion(): number {
    return this.#componentsVersion;
  }

  pageComments(page: string): readonly ThreadView[] {
    const cached = this.#pageCommentsCache.get(page);
    if (cached && cached.version === this.#commentsVersion) return cached.value;
    const value = this.#canvas.comments({ page });
    this.#pageCommentsCache.set(page, { version: this.#commentsVersion, value });
    return value;
  }

  allComments(): readonly ThreadView[] {
    if (this.#allCommentsCache && this.#allCommentsCache.version === this.#commentsVersion) {
      return this.#allCommentsCache.value;
    }
    const value = this.#canvas.comments();
    this.#allCommentsCache = { version: this.#commentsVersion, value };
    return value;
  }

  prototype(): Prototype {
    if (this.#protoCache && this.#protoCache.version === this.#protoVersion) {
      return this.#protoCache.value;
    }
    const value = this.#canvas.prototype();
    this.#protoCache = { version: this.#protoVersion, value };
    return value;
  }

  publishPreview(): readonly PublishEntry[] {
    if (
      this.#publishPreviewCache &&
      this.#publishPreviewCache.version === this.#componentsVersion
    ) {
      return this.#publishPreviewCache.value;
    }
    const value = this.#canvas.publishPreview();
    this.#publishPreviewCache = { version: this.#componentsVersion, value };
    return value;
  }

  resolveToken(name: string, theme?: string): string | null {
    const key = theme ? `${theme}\0${name}` : name;
    if (this.#resolvedTokens.has(key)) return this.#resolvedTokens.get(key) ?? null;
    const value = this.#canvas.resolveToken(name, theme);
    this.#resolvedTokens.set(key, value);
    return value;
  }

  frameTheme(frameId: string): string | null {
    const f = this.#frameById.get(frameId);
    if (!f) return null;
    const key = `${f.revision}:${this.#tokensVersion}`;
    const cached = this.#frameThemeCache.get(frameId);
    if (cached && cached.key === key) return cached.value;
    let value: string | null;
    try {
      value = this.#canvas.frameTheme(frameId);
    } catch {
      value = null;
    }
    this.#frameThemeCache.set(frameId, { key, value });
    return value;
  }

  frameLayers(frameId: string): readonly LayerEntry[] {
    const f = this.#frameById.get(frameId);
    if (!f) return EMPTY_LAYERS;
    const cached = this.#frameLayersCache.get(frameId);
    if (cached && cached.revision === f.revision) return cached.value;
    let value: readonly LayerEntry[];
    try {
      value = this.#canvas.layers(frameId);
    } catch {
      value = EMPTY_LAYERS;
    }
    this.#frameLayersCache.set(frameId, { revision: f.revision, value });
    return value;
  }

  frameLayerMap(
    frameId: string,
  ): ReadonlyMap<string, { layer: LayerEntry; parent: string | null }> {
    const f = this.#frameById.get(frameId);
    if (!f) return new Map();
    const cached = this.#frameLayerMapCache.get(frameId);
    if (cached && cached.revision === f.revision) return cached.value;
    const layers = this.frameLayers(frameId);
    const map = new Map<string, { layer: LayerEntry; parent: string | null }>();
    const walk = (list: readonly LayerEntry[], parent: string | null) => {
      for (const entry of list) {
        map.set(entry.id, { layer: entry, parent });
        if (entry.children.length > 0) walk(entry.children, entry.id);
      }
    };
    walk(layers, null);
    this.#frameLayerMapCache.set(frameId, { revision: f.revision, value: map });
    return map;
  }

  frameTree(frameId: string): readonly TreeEntry[] {
    const f = this.#frameById.get(frameId);
    if (!f) return EMPTY_TREE;
    const cached = this.#frameTreeCache.get(frameId);
    if (cached && cached.revision === f.revision) return cached.value;
    let value: readonly TreeEntry[];
    try {
      value = this.#canvas.elementTree(frameId);
    } catch {
      value = EMPTY_TREE;
    }
    this.#frameTreeCache.set(frameId, { revision: f.revision, value });
    return value;
  }

  frameTreeMap(frameId: string): ReadonlyMap<string, TreeEntry> {
    const f = this.#frameById.get(frameId);
    if (!f) return new Map();
    const cached = this.#frameTreeMapCache.get(frameId);
    if (cached && cached.revision === f.revision) return cached.value;
    const tree = this.frameTree(frameId);
    const map = new Map<string, TreeEntry>();
    for (const entry of tree) map.set(entry.id, entry);
    this.#frameTreeMapCache.set(frameId, { revision: f.revision, value: map });
    return map;
  }

  frameInstances(frameId: string): readonly UsageRead[] {
    const f = this.#frameById.get(frameId);
    if (!f) return EMPTY_USAGES;
    const cached = this.#frameInstancesCache.get(frameId);
    if (cached && cached.revision === f.revision) return cached.value;
    let value: readonly UsageRead[];
    try {
      value = this.#canvas.instances(frameId);
    } catch {
      value = EMPTY_USAGES;
    }
    this.#frameInstancesCache.set(frameId, { revision: f.revision, value });
    return value;
  }

  /** Fast 128-bit hash matching Rust `fast_asset_hash` (for zero-WASM asset deduplication). */
  findAssetByBytes(bytes: Uint8Array, mime: string): string | undefined {
    const hash = fastBytesHash(bytes);
    for (const asset of this.#assets) {
      if (
        asset.mime === mime &&
        asset.size === bytes.byteLength &&
        this.#assetHashes[asset.id] === hash
      ) {
        // Exact byte verification ONLY on hash hit (guarantees 0 false positives).
        const existing = this.#canvas.assetBytes(asset.id);
        if (existing.byteLength === bytes.byteLength && existing.every((b, i) => b === bytes[i])) {
          return asset.id;
        }
      }
    }
    return undefined;
  }
}

/** Matches Rust `canvas_view::fast_asset_hash` bit-for-bit using BigInt 64-bit math. */
export function fastBytesHash(bytes: Uint8Array): string {
  const mask = 0xffff_ffff_ffff_ffffn;
  const len = BigInt(bytes.byteLength);
  let h1 = (0xcbf2_9ce4_8422_2325n ^ len) & mask;
  const lenRot = ((len << 32n) | (len >> 32n)) & mask;
  let h2 = (0x9e37_79b9_7f4a_7c15n ^ lenRot) & mask;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const full = bytes.byteLength - (bytes.byteLength % 8);
  for (let i = 0; i < full; i += 8) {
    const word = view.getBigUint64(i, true);
    h1 = ((h1 ^ word) * 0x100_0000_01b3n) & mask;
    const r = ((h2 << 13n) | (h2 >> 51n)) & mask;
    h2 = ((r ^ word) * 0xbf58_476d_1ce4_e5b9n) & mask;
  }
  const rem = bytes.byteLength - full;
  if (rem > 0) {
    let word = 0n;
    for (let i = 0; i < rem; i++) word |= BigInt(bytes[full + i] ?? 0) << BigInt(i * 8);
    h1 = ((h1 ^ word) * 0x100_0000_01b3n) & mask;
    const r = ((h2 << 13n) | (h2 >> 51n)) & mask;
    h2 = ((r ^ word) * 0xbf58_476d_1ce4_e5b9n) & mask;
  }
  h1 = (h1 ^ (h1 >> 33n)) & mask;
  h2 = (h2 ^ (h2 >> 33n)) & mask;
  return h1.toString(16).padStart(16, '0') + h2.toString(16).padStart(16, '0');
}

// Granular React hooks backed by CanvasMirror (re-render ONLY when the selected slice changes).

export function useCanvasMirror<T>(session: CanvasSession, select: (mirror: CanvasMirror) => T): T {
  const mirror = session.mirror;
  const last = useRef<{ value: T } | undefined>(undefined);
  const get = useCallback(() => {
    const next = select(mirror);
    if (last.current !== undefined && Object.is(last.current.value, next)) {
      return last.current.value;
    }
    last.current = { value: next };
    return next;
  }, [mirror, select]);
  return useSyncExternalStore(mirror.subscribe, get);
}

const selectPages = (m: CanvasMirror) => m.pages;
const selectAllFrames = (m: CanvasMirror) => m.frames;
const selectAssets = (m: CanvasMirror) => m.assets;
const selectFonts = (m: CanvasMirror) => m.fonts;
const selectTokens = (m: CanvasMirror) => m.tokens;
const selectThemes = (m: CanvasMirror) => m.themes;
const selectComponents = (m: CanvasMirror) => m.components;
const selectDeletedComponents = (m: CanvasMirror) => m.deletedComponents;
const selectLibraryState = (m: CanvasMirror) => m.libraryState;
const selectCommentCounts = (m: CanvasMirror) => m.commentCounts;
const selectAllLinks = (m: CanvasMirror) => m.links;
const selectAnchors = (m: CanvasMirror) => m.anchors;
const selectAllComments = (m: CanvasMirror) => m.allComments();
const selectPrototype = (m: CanvasMirror) => m.prototype();
const selectPublishPreview = (m: CanvasMirror) => m.publishPreview();

export const useCanvasPages = (session: CanvasSession): readonly PageEntry[] =>
  useCanvasMirror(session, selectPages);

export function useCanvasPage(session: CanvasSession, pageId: string): PageEntry | undefined {
  return useCanvasMirror(
    session,
    useCallback((m) => m.page(pageId), [pageId]),
  );
}

export function usePageFrames(session: CanvasSession, pageId: string): readonly FrameEntry[] {
  return useCanvasMirror(
    session,
    useCallback((m) => m.framesOnPage(pageId), [pageId]),
  );
}

export const useAllCanvasFrames = (session: CanvasSession): readonly FrameEntry[] =>
  useCanvasMirror(session, selectAllFrames);

export function useCanvasFrame(
  session: CanvasSession,
  frameId: string | undefined,
): FrameEntry | undefined {
  return useCanvasMirror(
    session,
    useCallback((m) => (frameId ? m.frame(frameId) : undefined), [frameId]),
  );
}

export function usePageGuides(session: CanvasSession, pageId: string): readonly Guide[] {
  return useCanvasMirror(
    session,
    useCallback((m) => m.guidesOnPage(pageId), [pageId]),
  );
}

export const useCanvasAssets = (session: CanvasSession): readonly AssetEntry[] =>
  useCanvasMirror(session, selectAssets);

export const useCanvasFonts = (session: CanvasSession): readonly FontFamily[] =>
  useCanvasMirror(session, selectFonts);

export const useCanvasTokens = (session: CanvasSession): readonly Token[] =>
  useCanvasMirror(session, selectTokens);

export function useCanvasTokensByKind(session: CanvasSession, kind: TokenKind): readonly Token[] {
  return useCanvasMirror(
    session,
    useCallback((m) => m.tokensOfKind(kind), [kind]),
  );
}

export const useCanvasThemes = (session: CanvasSession): readonly Theme[] =>
  useCanvasMirror(session, selectThemes);

export const useCanvasComponents = (session: CanvasSession): readonly CatalogEntry[] =>
  useCanvasMirror(session, selectComponents);

export const useCanvasDeletedComponents = (session: CanvasSession): readonly CatalogEntry[] =>
  useCanvasMirror(session, selectDeletedComponents);

export const useCanvasLibraryState = (session: CanvasSession): LibraryState =>
  useCanvasMirror(session, selectLibraryState);

export const useCanvasCommentCounts = (
  session: CanvasSession,
): Readonly<Record<string, CommentCount>> => useCanvasMirror(session, selectCommentCounts);

export function usePageComments(session: CanvasSession, pageId: string): readonly ThreadView[] {
  return useCanvasMirror(
    session,
    useCallback((m) => m.pageComments(pageId), [pageId]),
  );
}

export const useAllCanvasComments = (session: CanvasSession): readonly ThreadView[] =>
  useCanvasMirror(session, selectAllComments);

export const useCanvasLinks = (session: CanvasSession): readonly LinkView[] =>
  useCanvasMirror(session, selectAllLinks);

export function usePageLinks(session: CanvasSession, pageId: string): readonly LinkView[] {
  return useCanvasMirror(
    session,
    useCallback((m) => m.linksOnPage(pageId), [pageId]),
  );
}

export const useCanvasAnchors = (session: CanvasSession): readonly Anchor[] =>
  useCanvasMirror(session, selectAnchors);

export const useCanvasPrototype = (session: CanvasSession): Prototype =>
  useCanvasMirror(session, selectPrototype);

export const usePublishPreview = (session: CanvasSession): readonly PublishEntry[] =>
  useCanvasMirror(session, selectPublishPreview);

export function useFrameLayers(
  session: CanvasSession,
  frameId: string | undefined,
): readonly LayerEntry[] {
  return useCanvasMirror(
    session,
    useCallback((m) => (frameId ? m.frameLayers(frameId) : EMPTY_LAYERS), [frameId]),
  );
}

export function useFrameTheme(session: CanvasSession, frameId: string | undefined): string | null {
  return useCanvasMirror(
    session,
    useCallback((m) => (frameId ? m.frameTheme(frameId) : null), [frameId]),
  );
}
