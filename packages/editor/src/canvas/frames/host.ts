// The frame host (CANVAS-STAGE-006, CANVAS-EDIT-001…004): one bus per frame, the render form
// each iframe loads and is sent after every change, the runtime's port taken from `uo:ready`, and
// the runtime's commits applied through the session. See README.md.
import type { Applied, AssetEntry, Op, RenderBundle, Rendered } from '@usual-office/core/canvas';

import { googleFacesForFamilies, onGoogleFaces } from '../design/googleFaces.ts';
import type { PatchOp } from '../runtime/protocol.ts';
import type { AppliedEvent, CanvasSession } from '../session.ts';
import { FrameBus, type FrameMessage } from './bus.ts';
import { frameRuntime, isStubRuntime, onFrameRuntime } from './runtime.ts';

/** Tiny 34-byte runtime placeholder sent through WASM and `uo:render` updates (instead of 196 KB). */
const RUNTIME_PLACEHOLDER = '<script data-uo-runtime></script>';

/** The operations a runtime commit may carry (CANVAS-EDIT-004). */
const COMMITTABLE = new Set([
  'setStyle',
  'setAttribute',
  'setClass',
  'setText',
  'replaceChildren',
  'replaceElement',
]);

/** Change kinds that change no frame's render form (CANVAS-STAGE-006): nothing is re-rendered. */
const NO_RENDER = new Set([
  'frame.meta',
  'frame.order',
  'frame.approval',
  'version.saved',
  'version.dropped',
  'guide.created',
  'guide.changed',
  'guide.deleted',
  'page.created',
  'page.changed',
  'page.moved',
  'page.deleted',
  'interaction.created',
  'interaction.changed',
  'interaction.deleted',
  'flow.changed',
  'comment.created',
  'comment.changed',
  'comment.resolved',
  'comment.reopened',
  'comment.deleted',
  'anchor.created',
  'anchor.changed',
  'anchor.deleted',
  'library.published',
]);

/** Kinds whose render effect is on the assets' frames: those that name the asset. */
const ASSET = new Set(['asset.created', 'asset.changed', 'asset.deleted']);

/**
 * Kinds that may change any frame (tokens, themes, fonts, the canvas's own settings): every
 * mounted frame is rendered again, and sent the new form only when it differs.
 */
const ANY_FRAME = new Set([
  'canvas.changed',
  'token.created',
  'token.changed',
  'token.renamed',
  'token.deleted',
  'theme.changed',
  'font.created',
  'font.changed',
  'font.deleted',
  'library.pulled',
]);

/**
 * Attributes whose changes may rewrite asset URLs, alter playback state, change frame theme/locks,
 * or need style normalization — always sent through full `uo:render`.
 */
const UNSAFE_PATCH_ATTRS = new Set([
  'style',
  'src',
  'srcset',
  'href',
  'xlink:href',
  'poster',
  'data',
  'action',
  'formaction',
  'muted',
  'autoplay',
]);

const ASSET_OR_URL_VALUE = /(?:url\s*\(|asset:|__UO_A_)/i;
const ASSET_REF_VALUE = /(?:asset:|__UO_A_)/i;

/**
 * Decides whether an applied edit batch can be sent over `uo:patch` as a targeted single-element
 * DOM mutation instead of calling `renderFrameBundle` + full `DOMParser` morph.
 * Returns `null` for structural, multi-element, multi-frame, non-local (undo/redo/reload/link),
 * component, token, font, asset, or attribute-edge edits so those fall back cleanly to `uo:render`.
 */
export function extractFastPatch(event: AppliedEvent): { frame: string; ops: PatchOp[] } | null {
  if (event.source !== 'edit' || event.undo === false) return null;
  const applied = event.applied;
  if (!applied || applied.changes.length === 0) return null;

  let targetFrame: string | undefined;
  for (const change of applied.changes) {
    if (NO_RENDER.has(change.kind)) continue;
    if (change.kind !== 'frame.html' || !change.frame) return null;
    if (targetFrame !== undefined && targetFrame !== change.frame) return null;
    targetFrame = change.frame;
  }
  if (targetFrame === undefined) return null;

  const batches = event.batches;
  if (!batches || batches.length === 0) return null;

  let targetElement: string | undefined;
  const patchOps: PatchOp[] = [];
  for (const batch of batches) {
    for (const op of batch) {
      if (op.type === 'setStyle') {
        if (op.frame !== targetFrame || typeof op.element !== 'string') return null;
        if (targetElement !== undefined && targetElement !== op.element) return null;
        targetElement = op.element;
        const styles = op.styles;
        if (typeof styles !== 'object' || styles === null || Array.isArray(styles)) return null;
        const entries = Object.entries(styles as Record<string, unknown>);
        if (entries.length === 0) return null;
        const important = Array.isArray(op.important)
          ? new Set(op.important.filter((p): p is string => typeof p === 'string'))
          : undefined;
        for (const [property, value] of entries) {
          if (value !== null && typeof value !== 'string') return null;
          const lower = property.toLowerCase();
          if (lower === 'font' || lower === 'font-family') return null;
          if (typeof value === 'string' && ASSET_OR_URL_VALUE.test(value)) return null;
          patchOps.push({
            kind: 'setStyle',
            element: op.element,
            property,
            value,
            ...(important?.has(property) && { important: true }),
          });
        }
      } else if (op.type === 'setAttribute') {
        if (
          op.frame !== targetFrame ||
          typeof op.element !== 'string' ||
          typeof op.name !== 'string'
        ) {
          return null;
        }
        if (op.value !== undefined && op.value !== null && typeof op.value !== 'string') {
          return null;
        }
        if (targetElement !== undefined && targetElement !== op.element) return null;
        targetElement = op.element;
        const lower = op.name.toLowerCase();
        if (lower.startsWith('data-uo-') || UNSAFE_PATCH_ATTRS.has(lower)) return null;
        if (typeof op.value === 'string' && ASSET_REF_VALUE.test(op.value)) return null;
        patchOps.push({
          kind: 'setAttribute',
          element: op.element,
          name: op.name,
          value: op.value ?? null,
        });
      } else if (op.type === 'setText') {
        if (
          op.frame !== targetFrame ||
          typeof op.element !== 'string' ||
          typeof op.index !== 'number' ||
          typeof op.text !== 'string'
        ) {
          return null;
        }
        if (targetElement !== undefined && targetElement !== op.element) return null;
        targetElement = op.element;
        if (!Number.isInteger(op.index) || op.index < 0) return null;
        patchOps.push({
          kind: 'setText',
          element: op.element,
          index: op.index,
          text: op.text,
        });
      } else {
        return null;
      }
    }
  }
  return patchOps.length > 0 ? { frame: targetFrame, ops: patchOps } : null;
}

/**
 * How long a frame's port is kept after its iframe goes, for the runtime's last commit (the text
 * typed last), sent as its document goes and followed by `uo:unload`.
 */
const DRAIN_MS = 1000;

export type MountedRender = {
  /** Full HTML loaded into `iframe.srcDoc` (with runtime script + inline data URLs + gfonts). */
  srcDoc: string;
  /** Compact bare HTML with asset sentinels + 34-byte runtime placeholder (used for change diffing). */
  bareHtml: string;
  unmarked: Rendered['unmarked'];
  revision: number;
  renderEpoch: number;
  gfontsVersion: number;
  gfontsCss: string;
  nonCanvasFamilies: readonly string[];
  assetIds: readonly string[];
  /** The assets `srcDoc` holds as `data:` URLs; the others it names by sentinel. */
  inlined: ReadonlySet<string>;
};

/**
 * The largest asset a frame's first load inlines as a `data:` URL. Larger ones, and every video,
 * come over the port once the runtime starts (iframe-local Blob URLs): a 20 MB video inlined
 * makes a 27 MB `srcDoc` that the main thread encodes and the frame then parses.
 */
const INLINE_MAX = 2 * 1024 * 1024;

type Mounted = {
  window: WindowProxy | null;
  /** Compact bare HTML last sent via `uo:render`, or `null` after a targeted `uo:patch`. */
  html: string | null;
  /** Incremented on every `uo:render` or `uo:patch` delivery so `#commit` detects echoed work. */
  deliverySeq: number;
  initial: MountedRender | undefined;
  readied: boolean;
  loads: number;
  navigated: boolean;
  /** A render changed while the iframe loaded (before `uo:ready`): sent when it connects. */
  stale: boolean;
  /** Assets already delivered via `uo:asset` to this iframe's runtime. */
  sentAssets: Set<string>;
  /** The assets its loaded document inlines (`MountedRender.inlined`). */
  inlined: ReadonlySet<string>;
  /** Last Google/app `@font-face` CSS delivered to this iframe. */
  sentGfonts: string;
  /** Non-canvas font families referenced by the frame's CSS. */
  nonCanvasFamilies: readonly string[];
  /** Asset ids referenced by this frame (source + canvas fonts). */
  assetIds: readonly string[];
};

// By session: each editor's canvas tab has its own.
const hosts = new WeakMap<CanvasSession, FrameHost>();

/** Dev only: each session's host across Vite HMR runs of this module, so the host a new run makes
 *  disposes the one before (whose listeners would otherwise answer every batch and ready twice). */
const HOT = Symbol.for('uo.canvas.frameHosts');
const hotHosts: WeakMap<CanvasSession, FrameHost> | undefined = import.meta.hot
  ? (((globalThis as Record<symbol, unknown>)[HOT] ??= new WeakMap()) as WeakMap<
      CanvasSession,
      FrameHost
    >)
  : undefined;

/** The session's frame host (made on first use). */
export function frameHost(session: CanvasSession): FrameHost {
  let host = hosts.get(session);
  if (!host) {
    hosts.set(session, (host = new FrameHost(session)));
    if (hotHosts) {
      const before = hotHosts.get(session);
      if (before && before !== host) before.dispose();
      hotHosts.set(session, host);
    }
  }
  return host;
}

export class FrameHost {
  readonly session: CanvasSession;
  #buses = new Map<string, FrameBus>();
  #mounted = new Map<string, Mounted>();
  /**
   * Per-host sentinel prefix so `renderFrameBundle` never touches multi-MB base64 strings. A
   * sentinel is an empty `data:` URL: one the frame shows before its asset's URL comes (a
   * video's) loads nothing and is not asked of the server.
   */
  #sentinelPrefix = `data:,__UO_A_${Math.random().toString(36).slice(2, 10)}_`;
  /** Cached sentinel map keyed on `mirror.assets` identity. */
  #sentinelCache: { assets: readonly AssetEntry[]; map: Record<string, string> } | undefined;
  /**
   * Raw asset bytes and mime by id, read from the engine at most once per asset. An asset's bytes
   * never change under its id (a rename changes its name only), so these stay until it goes.
   */
  #assetBytes = new Map<string, { mime: string; bytes: Uint8Array }>();
  /** Data URLs of assets by id, made lazily for the assets a first load inlines. */
  #assetUrls = new Map<string, string>();
  /** Incremented whenever a global render-affecting change happens (tokens, fonts, reload, etc.). */
  #renderEpoch = 0;
  /** Incremented whenever a Google/app font finishes loading. */
  #gfontsVersion = 0;
  #remounts = new Map<string, () => void>();
  /** What every frame is told with `uo:view` (CANVAS-EDIT-001): outline view, the tool's cursor. */
  #view: { outline: boolean; cursor: string | null } = { outline: false, cursor: null };
  /**
   * Whether the batch being sent was made here: not undo, redo, a reload or a link's update,
   * whose renders end text editing in an element they change (CANVAS-EDIT-027).
   */
  #local = true;
  #stop: (() => void)[] = [];

  constructor(session: CanvasSession) {
    this.session = session;
    const onMessage = (event: MessageEvent<unknown>) => this.#windowMessage(event);
    window.addEventListener('message', onMessage);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') this.#pruneParked();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    this.#stop.push(
      () => window.removeEventListener('message', onMessage),
      () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
      },
      session.onApplied((event) => {
        this.#local = event.source === 'edit' && event.undo !== false;
        try {
          this.#applied(event);
        } finally {
          this.#local = true;
        }
      }),
      session.onAssetFilled((asset) => this.#filled(asset)),
      session.addSettler(() => this.settle()),
      session.onDispose(() => this.dispose()),
      // A new runtime script needs a fresh load: frames remount (FrameView keys on it).
      onFrameRuntime(() => undefined),
      // A Google family a frame names has loaded: refresh ONLY mounted frames using non-canvas fonts.
      onGoogleFaces(() => {
        this.#gfontsVersion += 1;
        for (const [frame, mounted] of this.#mounted) {
          if (mounted.nonCanvasFamilies.length > 0) this.#refreshFonts(frame, mounted);
        }
      }),
    );
  }

  /** The bus of a frame (made on first use; connected while the frame is mounted). */
  bus(frame: string): FrameBus {
    let bus = this.#buses.get(frame);
    if (!bus) {
      this.#buses.set(frame, (bus = new FrameBus(frame)));
      bus.on('uo:commit', (message) => this.#commit(frame, message));
      bus.on('uo:unload', () => this.#navigated(frame));
    }
    return bus;
  }

  /** The frames mounted now (the shown page's visible frames). */
  mounted(): string[] {
    return [...this.#mounted.keys()];
  }

  #sentinel(assetId: string): string {
    return `${this.#sentinelPrefix}${assetId}__`;
  }

  #sentinelMap(): Record<string, string> | undefined {
    const assets = this.session.mirror.assets;
    if (assets.length === 0) return undefined;
    if (this.#sentinelCache?.assets === assets) return this.#sentinelCache.map;
    const map: Record<string, string> = {};
    for (const a of assets) map[a.id] = this.#sentinel(a.id);
    this.#sentinelCache = { assets, map };
    return map;
  }

  #assetData(assetId: string): { mime: string; bytes: Uint8Array } | undefined {
    const known = this.#assetBytes.get(assetId);
    if (known) return known;
    const entry = this.session.mirror.asset(assetId);
    // A video opened loading has no bytes yet: they are sent once it is filled in.
    if (!entry || this.session.mirror.loadingAssets.has(assetId)) return undefined;
    const bytes = this.session.canvas.assetBytes(assetId);
    const data = { mime: entry.mime, bytes };
    this.#assetBytes.set(assetId, data);
    return data;
  }

  /** Renders one frame via 1 single `renderFrameBundle` WASM call with tiny asset/runtime sentinels. */
  #bundle(frame: string): {
    bundle: RenderBundle;
    assetIds: string[];
    nonCanvasFamilies: string[];
    gfontsCss: string;
  } {
    const sentinelMap = this.#sentinelMap();
    const bundle = this.session.canvas.renderFrameBundle(frame, {
      runtime: RUNTIME_PLACEHOLDER,
      ...(sentinelMap !== undefined && { assetUrls: sentinelMap }),
    });
    const assetIds = [...bundle.assets];
    const usedCanvasFonts = new Set<string>();
    const nonCanvasFamilies: string[] = [];
    for (const f of bundle.fontFamilies) {
      if (f.canvasFont) usedCanvasFonts.add(f.family.toLowerCase());
      else nonCanvasFamilies.push(f.family);
    }
    if (usedCanvasFonts.size > 0) {
      for (const family of this.session.mirror.fonts) {
        if (usedCanvasFonts.has(family.family.toLowerCase())) {
          for (const face of family.faces) {
            if (!assetIds.includes(face.asset)) assetIds.push(face.asset);
          }
        }
      }
    }
    const gfontsCss = googleFacesForFamilies(nonCanvasFamilies) ?? '';
    return { bundle, assetIds, nonCanvasFamilies, gfontsCss };
  }

  /**
   * Builds the initial `srcDoc` for a newly mounted iframe (zero base64/runtime/gfonts cross WASM).
   * Stored on `attach` so `#connect` skips re-rendering when nothing changed while loading.
   */
  renderInitial(frame: string): MountedRender {
    const { bundle, assetIds, nonCanvasFamilies, gfontsCss } = this.#bundle(frame);
    // The assets first, in one pass over the bare HTML (small: no data yet, no runtime).
    const inlined = new Set<string>();
    const wanted = new Set(assetIds);
    const prefix = this.#sentinelPrefix;
    // Longest first, so an id that begins another never takes its sentinel.
    const order = [...wanted].toSorted((a, b) => b.length - a.length);
    let html = bundle.html;
    if (wanted.size > 0 && html.includes(prefix)) {
      const ids = order.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const pattern = new RegExp(`${prefix}(${ids.join('|')})__`, 'g');
      html = html.replace(pattern, (whole, id: string) => {
        const entry = this.session.mirror.asset(id);
        if (!entry || entry.mime.startsWith('video/') || entry.size > INLINE_MAX) return whole;
        const url = this.#assetUrl(id);
        if (!url) return whole;
        inlined.add(id);
        return url;
      });
    }
    let srcDoc = html.replace(RUNTIME_PLACEHOLDER, () => frameRuntime());
    if (gfontsCss) {
      const styleTag = `<style data-uo-gfonts>${gfontsCss.replaceAll('</style', '<\\/style')}</style>`;
      const rtEnd = srcDoc.indexOf('</script>');
      if (rtEnd !== -1) {
        srcDoc = srcDoc.slice(0, rtEnd + 9) + styleTag + srcDoc.slice(rtEnd + 9);
      } else {
        srcDoc = styleTag + srcDoc;
      }
    }
    return {
      srcDoc,
      bareHtml: bundle.html,
      unmarked: bundle.unmarked,
      revision: bundle.revision,
      renderEpoch: this.#renderEpoch,
      gfontsVersion: this.#gfontsVersion,
      gfontsCss,
      nonCanvasFamilies,
      assetIds,
      inlined,
    };
  }

  /** The compact render form sent over `uo:render` (and used by tests spying on `render`). */
  render(frame: string): Rendered {
    const { bundle, assetIds, nonCanvasFamilies, gfontsCss } = this.#bundle(frame);
    const mounted = this.#mounted.get(frame);
    if (mounted) {
      mounted.assetIds = assetIds;
      mounted.nonCanvasFamilies = nonCanvasFamilies;
      this.#pendingGfonts.set(frame, gfontsCss);
    }
    return {
      html: bundle.html,
      unmarked: bundle.unmarked,
      missingAssets: bundle.missingAssets,
    };
  }

  #pendingGfonts = new Map<string, string>();

  #assetUrl(asset: string): string | undefined {
    const known = this.#assetUrls.get(asset);
    if (known) return known;
    const data = this.#assetData(asset);
    if (!data) return undefined;
    const { bytes, mime } = data;
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const url = `data:${mime};base64,${btoa(binary)}`;
    this.#assetUrls.set(asset, url);
    return url;
  }

  #syncPortAssets(frame: string, mounted: Mounted, bus: FrameBus): void {
    for (const id of mounted.assetIds) {
      if (mounted.sentAssets.has(id)) continue;
      const sentinel = this.#sentinel(id);
      const url = mounted.inlined.has(id) ? this.#assetUrls.get(id) : undefined;
      if (url !== undefined) {
        mounted.sentAssets.add(id);
        bus.send({ type: 'uo:asset', id, sentinel, mime: '', url });
        continue;
      }
      const data = this.#assetData(id);
      if (!data) continue;
      mounted.sentAssets.add(id);
      bus.send({ type: 'uo:asset', id, sentinel, mime: data.mime, bytes: data.bytes });
    }
    const gfonts = this.#pendingGfonts.get(frame);
    if (gfonts !== undefined && gfonts !== mounted.sentGfonts) {
      mounted.sentGfonts = gfonts;
      bus.send({ type: 'uo:gfonts', css: gfonts });
    }
  }

  #refreshFonts(frame: string, mounted: Mounted): void {
    const bus = this.#buses.get(frame);
    if (!bus?.ready) return;
    const css = googleFacesForFamilies(mounted.nonCanvasFamilies) ?? '';
    if (css === mounted.sentGfonts) return;
    mounted.sentGfonts = css;
    bus.send({ type: 'uo:gfonts', css });
  }

  /** Called by `FrameView` when its iframe is in the DOM, with the HTML or initial render it loads. */
  attach(frame: string, window: WindowProxy | null, htmlOrInitial: string | MountedRender): void {
    // Shown again after being hidden (a canvas tab kept while another shows): the same iframe,
    // still connected. What changed meanwhile is sent now.
    const parked = this.#parked.get(frame);
    if (parked) {
      this.#parked.delete(frame);
      if (window !== null && !window.closed && parked.window === window && !parked.navigated) {
        this.#mounted.set(frame, parked);
        const bus = this.#buses.get(frame);
        if (bus?.ready && (this.#view.outline || this.#view.cursor !== null))
          bus.send({ type: 'uo:view', ...this.#view });
        this.refresh(frame);
        return;
      }
      this.#buses.get(frame)?.disconnect(DRAIN_MS);
    }
    this.bus(frame).disconnect(DRAIN_MS);
    const initial = typeof htmlOrInitial === 'string' ? undefined : htmlOrInitial;
    this.#mounted.set(frame, {
      window,
      html: typeof htmlOrInitial === 'string' ? htmlOrInitial : htmlOrInitial.bareHtml,
      deliverySeq: 0,
      initial,
      readied: false,
      loads: 0,
      navigated: false,
      stale: false,
      sentAssets: new Set(),
      inlined: initial?.inlined ?? new Set(),
      sentGfonts: initial?.gfontsCss ?? '',
      nonCanvasFamilies: initial?.nonCanvasFamilies ?? [],
      assetIds: initial?.assetIds ?? [],
    });
  }

  /**
   * Called by `FrameView` on each `load` of its iframe. The first is the render form's; any later
   * one is a new document in the same window (a navigation, a reload, `document.open()`).
   */
  loaded(frame: string, window: WindowProxy | null): void {
    const mounted = this.#mounted.get(frame);
    if (!mounted || mounted.window !== window) return;
    mounted.loads += 1;
    if (mounted.loads > 1) this.#navigated(frame);
  }

  /** Calls `remount` when the frame's iframe must load again from the render form. */
  onNavigated(frame: string, remount: () => void): () => void {
    this.#remounts.set(frame, remount);
    return () => {
      if (this.#remounts.get(frame) === remount) this.#remounts.delete(frame);
    };
  }

  /**
   * The frame's document was replaced: its connection is dropped, no later `uo:ready` from the
   * window is taken, and the frame loads again from the engine's render (CANVAS-EDIT-002).
   */
  #navigated(frame: string): void {
    const parked = this.#parked.get(frame);
    if (parked) {
      this.#parked.delete(frame);
      parked.navigated = true;
      parked.readied = true;
      this.#buses.get(frame)?.disconnect(DRAIN_MS);
      return;
    }
    const mounted = this.#mounted.get(frame);
    if (!mounted || mounted.navigated) return;
    mounted.navigated = true;
    mounted.readied = true;
    this.#buses.get(frame)?.disconnect(DRAIN_MS);
    this.#remounts.get(frame)?.();
  }

  /**
   * Called by `FrameView` when its iframe leaves the DOM, or is hidden with it (React's Activity
   * runs the same cleanup then). Which one is known once the commit is done: an iframe that is
   * still there keeps its document, so its connection is parked for `attach`; one that went
   * drains as before (its last commit comes with `uo:unload`).
   */
  detach(frame: string, window: WindowProxy | null): void {
    const mounted = this.#mounted.get(frame);
    if (mounted && mounted.window !== window) return;
    this.#mounted.delete(frame);
    const bus = this.#buses.get(frame);
    if (!mounted || window === null || !bus?.ready || mounted.navigated) {
      bus?.disconnect(DRAIN_MS);
      return;
    }
    this.#parked.set(frame, mounted);
    // Once the commit is done: an iframe that went drains immediately, while one hidden by React
    // `<Activity>` stays parked with zero timers until `attach`, `uo:unload`, `unpark`, `#drop`,
    // `visibilitychange` pruning, or `dispose`.
    queueMicrotask(() => {
      const parked = this.#parked.get(frame);
      if (parked !== mounted || !window.closed) return;
      this.#parked.delete(frame);
      if (this.#buses.get(frame) === bus && !this.#mounted.has(frame)) bus.disconnect(DRAIN_MS);
    });
  }

  /** Releases a parked hidden frame explicitly (disconnecting its port if still parked). */
  unpark(frame: string): void {
    const parked = this.#parked.get(frame);
    if (!parked) return;
    this.#parked.delete(frame);
    if (!this.#mounted.has(frame)) this.#buses.get(frame)?.disconnect(DRAIN_MS);
  }

  /** Drops any parked entries whose iframe window closed without firing `uo:unload`. */
  #pruneParked(): void {
    for (const [frame, parked] of this.#parked) {
      if (!parked.window || parked.window.closed) {
        this.#parked.delete(frame);
        if (!this.#mounted.has(frame)) this.#buses.get(frame)?.disconnect(DRAIN_MS);
      }
    }
  }

  /** Frames hidden with their iframes, still connected (see `detach`). */
  #parked = new Map<string, Mounted>();

  #windowMessage(event: MessageEvent<unknown>): void {
    const data = event.data as FrameMessage | null;
    if (!data || typeof data !== 'object' || data.type !== 'uo:ready') return;
    for (const [frame, mounted] of this.#mounted) {
      if (mounted.window === null || event.source !== mounted.window) continue;
      // One per load: the runtime posts it first, before any design script runs, with its port.
      const port = event.ports[0];
      if (mounted.readied || !port) return;
      mounted.readied = true;
      this.#connect(frame, mounted, port);
      return;
    }
  }

  #connect(frame: string, mounted: Mounted, port: MessagePort): void {
    const bus = this.bus(frame);
    const entry = this.session.mirror.frame(frame);
    if (!entry) {
      port.close();
      return;
    }
    const standalone = entry.standalone === true;
    const initial = mounted.initial;
    const stillFresh =
      initial !== undefined &&
      !mounted.stale &&
      initial.revision === entry.revision &&
      initial.renderEpoch === this.#renderEpoch;
    let rendered: Rendered | undefined;
    if (!stillFresh) {
      try {
        rendered = this.render(frame);
      } catch {
        port.close();
        return;
      }
    }
    const unmarked = rendered ? rendered.unmarked : (initial?.unmarked ?? []);
    // The runtime writes its operations and join keys for this frame (runtime/protocol.ts).
    bus.connect(port, {
      type: 'uo:port',
      frame,
      standalone,
      unmarked,
      basis: bus.basis,
    });
    if (this.#view.outline || this.#view.cursor !== null)
      bus.send({ type: 'uo:view', ...this.#view });
    // Every asset's URL at once: those the load named by sentinel (videos, large pictures) are
    // put in place now, and later renders resolve to the same URLs.
    this.#syncPortAssets(frame, mounted, bus);
    if (rendered && rendered.html !== mounted.html) {
      // The canvas changed between the load and the runtime's start.
      this.#send(frame, rendered);
    } else if (
      initial &&
      initial.gfontsVersion !== this.#gfontsVersion &&
      mounted.nonCanvasFamilies.length > 0
    ) {
      this.#refreshFonts(frame, mounted);
    }
  }

  #send(frame: string, rendered: Rendered): void {
    const mounted = this.#mounted.get(frame);
    if (!mounted) return;
    const bus = this.bus(frame);
    // Before the runtime is ready, `#connect` sends what changed since the load.
    if (!bus.ready) {
      mounted.stale = true;
      return;
    }
    this.#syncPortAssets(frame, mounted, bus);
    mounted.html = rendered.html;
    mounted.deliverySeq += 1;
    bus.send({
      type: 'uo:render',
      html: rendered.html,
      unmarked: rendered.unmarked,
      basis: bus.basis,
      ...(this.#local && { local: true }),
    });
  }

  /** Sends the frame its render form again when it changed. */
  refresh(frame: string): void {
    const mounted = this.#mounted.get(frame);
    if (!mounted) return;
    let rendered: Rendered;
    try {
      rendered = this.render(frame);
    } catch {
      return;
    }
    if (rendered.html !== mounted.html) {
      this.#send(frame, rendered);
    } else {
      // Even when bare HTML didn't change, an updated asset or Google font may need delivery.
      const bus = this.#buses.get(frame);
      if (bus?.ready) this.#syncPortAssets(frame, mounted, bus);
    }
  }

  /** A loading asset got its bytes: the frames that show it are sent them. */
  #filled(asset: string): void {
    const canvas = this.session.canvas;
    for (const frame of this.mounted()) {
      const mounted = this.#mounted.get(frame);
      const bus = this.#buses.get(frame);
      if (!mounted || !bus?.ready) continue;
      try {
        if (!canvas.frameAssets(frame).refs.some((r) => r.asset === asset)) continue;
      } catch {
        continue;
      }
      this.#syncPortAssets(frame, mounted, bus);
    }
  }

  #applied(event: AppliedEvent): void {
    const applied = event.applied;
    let globalRenderChange = !applied;
    for (const change of applied?.changes ?? []) {
      // A removed asset's bytes are let go; one that comes back (undo) has the same bytes.
      if (change.kind === 'asset.deleted' && change.id) {
        this.#assetUrls.delete(change.id);
        this.#assetBytes.delete(change.id);
      }
      if (ANY_FRAME.has(change.kind)) globalRenderChange = true;
      if (change.kind === 'frame.deleted' && change.frame) this.#drop(change.frame);
    }
    if (globalRenderChange) this.#renderEpoch += 1;
    // A reload: drop buses of frames the new canvas does not have. Assets keep their bytes
    // under their ids, so what is cached of them stays.
    if (!applied) {
      const frames = this.session.mirror.frameById;
      for (const frame of this.#buses.keys()) if (!frames.has(frame)) this.#drop(frame);
    }
    // Fast-path targeted DOM patch for single-element localized edits (skips WASM renderFrameBundle
    // and iframe DOMParser morph, falling back cleanly if the runtime cannot patch in place).
    if (!isStubRuntime()) {
      const fast = extractFastPatch(event);
      if (fast) {
        const mounted = this.#mounted.get(fast.frame);
        const bus = this.#buses.get(fast.frame);
        if (mounted && bus?.ready) {
          mounted.html = null;
          mounted.deliverySeq += 1;
          void bus.request('uo:patch', { basis: bus.basis, ops: fast.ops }).then((res) => {
            if (res && !res.applied && this.#mounted.get(fast.frame) === mounted) {
              this.refresh(fast.frame);
            }
          });
          return;
        }
      }
    }
    for (const frame of this.#touched(applied)) this.refresh(frame);
  }

  /** The mounted frames whose render form a batch may have changed (all, for a reload). */
  #touched(applied: Applied | undefined): Iterable<string> {
    const mounted = this.mounted();
    if (!applied) return mounted;
    const frames = new Set<string>();
    const canvas = this.session.canvas;
    for (const change of applied.changes) {
      if (NO_RENDER.has(change.kind)) continue;
      if (ANY_FRAME.has(change.kind)) return mounted;
      if (ASSET.has(change.kind) && change.id) {
        const asset = change.id;
        for (const frame of mounted) {
          try {
            if (canvas.frameAssets(frame).refs.some((r) => r.asset === asset)) frames.add(frame);
          } catch {
            /* A frame that is gone has no assets. */
          }
        }
      } else if (change.kind.startsWith('component.') && change.id) {
        // A component's main and every instance of it.
        if (change.frame) frames.add(change.frame);
        try {
          for (const use of canvas.componentUsages(change.id)) frames.add(use.frame);
        } catch {
          return mounted;
        }
      } else if (change.frame) frames.add(change.frame);
      else return mounted;
    }
    return frames;
  }

  /** A runtime's commit (CANVAS-EDIT-004): applied as one batch, then the render echoed. */
  #commit(frame: string, message: FrameMessage): void {
    const bus = this.bus(frame);
    const basis = typeof message['basis'] === 'number' ? message['basis'] : bus.basis;
    const ops = Array.isArray(message['ops']) ? (message['ops'] as Op[]) : [];
    const valid =
      ops.length > 0 &&
      ops.every(
        (op) =>
          typeof op === 'object' &&
          op !== null &&
          COMMITTABLE.has(op.type) &&
          (op as { frame?: unknown }).frame === frame,
      );
    const join = typeof message['join'] === 'string' ? message['join'] : undefined;
    bus.basis = basis + 1;
    const beforeSeq = this.#mounted.get(frame)?.deliverySeq;
    // An applied batch sends the new render (or targeted `uo:patch`) itself (`#applied`), with the new basis.
    if (
      valid &&
      this.session.apply(ops, { join }) &&
      this.#mounted.get(frame)?.deliverySeq !== beforeSeq
    )
      return;
    // Refused, or nothing to render: the runtime gets the stored state back.
    this.restore(frame);
  }

  /**
   * Sends the frame its stored render form even when it did not change, so live changes that
   * were not stored (a refused batch the runtime made) are undone (CANVAS-EDIT-004).
   */
  restore(frame: string): void {
    const bus = this.#buses.get(frame);
    if (!bus?.ready) return;
    try {
      const rendered = this.render(frame);
      const mounted = this.#mounted.get(frame);
      if (mounted) {
        this.#syncPortAssets(frame, mounted, bus);
        mounted.html = rendered.html;
      }
      bus.send({
        type: 'uo:render',
        html: rendered.html,
        unmarked: rendered.unmarked,
        basis: bus.basis,
        restore: true,
      });
    } catch {
      /* The frame is gone. */
    }
  }

  /** A removed frame's bus goes; one that comes back (undo) gets a new one. */
  #drop(frame: string): void {
    this.#parked.delete(frame);
    this.#buses.get(frame)?.disconnect();
    this.#buses.delete(frame);
  }

  /** Buses kept now (tests). */
  get buses(): number {
    return this.#buses.size;
  }

  /** Sends `uo:settle` to every connected frame and waits for the replies (CANVAS-EDIT-045). */
  async settle(): Promise<void> {
    await Promise.all(
      this.mounted()
        .map((f) => this.#buses.get(f))
        .filter((b): b is FrameBus => b?.ready === true)
        .map((b) => b.request('uo:settle')),
    );
  }

  /** Resolves once every frame that went has given its last messages (the text typed last). */
  async drained(): Promise<void> {
    await Promise.all([...this.#buses.values()].map((b) => b.drained()));
  }

  /** Sets outline view and the tool cursor in every frame, now and as each connects. */
  setView(view: { outline: boolean; cursor: string | null }): void {
    if (view.outline === this.#view.outline && view.cursor === this.#view.cursor) return;
    this.#view = { ...view };
    this.broadcast({ type: 'uo:view', ...view });
  }

  /** Sends a message to every connected frame (`uo:view`, for example). */
  broadcast(message: FrameMessage): void {
    for (const frame of this.mounted()) this.#buses.get(frame)?.send(message);
  }

  dispose(): void {
    this.#parked.clear();
    for (const stop of this.#stop) stop();
    for (const bus of this.#buses.values()) bus.disconnect();
    this.#buses.clear();
    this.#mounted.clear();
    this.#remounts.clear();
    hosts.delete(this.session);
  }
}
