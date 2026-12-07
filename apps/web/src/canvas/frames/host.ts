// The frame host (CANVAS-STAGE-006, CANVAS-EDIT-001…004): one bus per frame, the render form
// each iframe loads and is sent after every change, the runtime's port taken from `uo:ready`, and
// the runtime's commits applied through the session. See README.md.
import type { Applied, Op, Rendered } from '@usual-office/core/canvas';

import { googleFaces, onGoogleFaces } from '../design/googleFaces.ts';
import type { CanvasSession } from '../session.ts';
import { FrameBus, type FrameMessage } from './bus.ts';
import { frameRuntime, onFrameRuntime } from './runtime.ts';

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
 * An iframe in the DOM: its window, the HTML it holds, whether its one `uo:ready` came, and how
 * many times it loaded. A design script shares the window with the runtime and can replace the
 * document (a navigation, `document.open()`), so the window alone says nothing about who posts.
 */
/**
 * How long a frame's port is kept after its iframe goes, for the runtime's last commit (the text
 * typed last), sent as its document goes and followed by `uo:unload`.
 */
const DRAIN_MS = 1000;

type Mounted = {
  window: WindowProxy | null;
  html: string;
  readied: boolean;
  loads: number;
  navigated: boolean;
};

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
  /** Data URLs of assets by id, made once: frames in opaque origins can load them. */
  #assetUrls = new Map<string, string>();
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
    this.#stop.push(
      () => window.removeEventListener('message', onMessage),
      session.onApplied((event) => {
        this.#local = event.source === 'edit' && event.undo !== false;
        try {
          this.#applied(event.applied);
        } finally {
          this.#local = true;
        }
      }),
      session.addSettler(() => this.settle()),
      session.onDispose(() => this.dispose()),
      // A new runtime script needs a fresh load: frames remount (FrameView keys on it).
      onFrameRuntime(() => undefined),
      // A Google family a frame names has loaded: its faces go into the render form.
      onGoogleFaces(() => {
        for (const frame of this.mounted()) this.refresh(frame);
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

  /** The render form an iframe loads: the frame's HTML, the runtime, asset URLs. */
  render(frame: string): Rendered {
    const canvas = this.session.canvas;
    const assetUrls: Record<string, string> = {};
    try {
      for (const ref of canvas.frameAssets(frame).refs) {
        if (ref.missing || assetUrls[ref.asset] !== undefined) continue;
        const url = this.#assetUrl(ref.asset);
        if (url) assetUrls[ref.asset] = url;
      }
      // The font block the engine composes names the faces of the canvas families the frame
      // uses (CANVAS-MODEL-017); they are not among the source's own references.
      const used = new Set(
        canvas
          .fontFamilies({ frame })
          .filter((f) => f.canvasFont)
          .map((f) => f.family.toLowerCase()),
      );
      for (const family of canvas.fonts())
        if (used.has(family.family.toLowerCase()))
          for (const face of family.faces) {
            const url = assetUrls[face.asset] ?? this.#assetUrl(face.asset);
            if (url) assetUrls[face.asset] = url;
          }
    } catch {
      /* A frame that is gone has no assets. */
    }
    const fontFaces = googleFaces(canvas, frame);
    return canvas.renderFrame(frame, {
      runtime: frameRuntime(),
      assetUrls,
      ...(fontFaces !== undefined && { fontFaces }),
    });
  }

  #assetUrl(asset: string): string | undefined {
    const known = this.#assetUrls.get(asset);
    if (known) return known;
    const canvas = this.session.canvas;
    const entry = canvas.assets().find((a) => a.id === asset);
    if (!entry) return undefined;
    const bytes = canvas.assetBytes(asset);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const url = `data:${entry.mime};base64,${btoa(binary)}`;
    this.#assetUrls.set(asset, url);
    return url;
  }

  /** Called by `FrameView` when its iframe is in the DOM, with the HTML it loads. */
  attach(frame: string, window: WindowProxy | null, html: string): void {
    this.bus(frame).disconnect(DRAIN_MS);
    this.#mounted.set(frame, { window, html, readied: false, loads: 0, navigated: false });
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
    const mounted = this.#mounted.get(frame);
    if (!mounted || mounted.navigated) return;
    mounted.navigated = true;
    mounted.readied = true;
    this.#buses.get(frame)?.disconnect(DRAIN_MS);
    this.#remounts.get(frame)?.();
  }

  /** Called by `FrameView` when its iframe leaves the DOM. */
  detach(frame: string, window: WindowProxy | null): void {
    const mounted = this.#mounted.get(frame);
    if (mounted && mounted.window !== window) return;
    this.#mounted.delete(frame);
    this.#buses.get(frame)?.disconnect(DRAIN_MS);
  }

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
    let rendered: Rendered;
    try {
      rendered = this.render(frame);
    } catch {
      port.close();
      return;
    }
    let standalone = false;
    try {
      standalone = this.session.canvas.frame(frame).standalone === true;
    } catch {
      /* A frame that is gone is not standalone. */
    }
    // The runtime writes its operations and join keys for this frame (runtime/protocol.ts).
    bus.connect(port, {
      type: 'uo:port',
      frame,
      standalone,
      unmarked: rendered.unmarked,
      basis: bus.basis,
    });
    if (this.#view.outline || this.#view.cursor !== null)
      bus.send({ type: 'uo:view', ...this.#view });
    // The canvas changed between the load and the runtime's start.
    if (rendered.html !== mounted.html) this.#send(frame, rendered);
  }

  #send(frame: string, rendered: Rendered): void {
    const mounted = this.#mounted.get(frame);
    if (!mounted) return;
    const bus = this.bus(frame);
    // Before the runtime is ready, `#connect` sends what changed since the load.
    if (!bus.ready) return;
    mounted.html = rendered.html;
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
    if (!this.#mounted.has(frame)) return;
    let rendered: Rendered;
    try {
      rendered = this.render(frame);
    } catch {
      return;
    }
    if (rendered.html !== this.#mounted.get(frame)?.html) this.#send(frame, rendered);
  }

  #applied(applied: Applied | undefined): void {
    for (const change of applied?.changes ?? []) {
      if (change.kind === 'asset.changed' || change.kind === 'asset.deleted')
        if (change.id) this.#assetUrls.delete(change.id);
      if (change.kind === 'frame.deleted' && change.frame) this.#drop(change.frame);
    }
    // A reload: the buses of frames the new canvas does not have go.
    if (!applied) {
      const frames = new Set(this.session.canvas.frames().map((f) => f.id));
      for (const frame of this.#buses.keys()) if (!frames.has(frame)) this.#drop(frame);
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
    const before = this.#mounted.get(frame)?.html;
    // An applied batch sends the new render itself (`#applied`), with the new basis.
    if (valid && this.session.apply(ops, { join }) && this.#mounted.get(frame)?.html !== before)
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
      if (mounted) mounted.html = rendered.html;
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
    for (const stop of this.#stop) stop();
    for (const bus of this.#buses.values()) bus.disconnect();
    this.#buses.clear();
    this.#mounted.clear();
    this.#remounts.clear();
    hosts.delete(this.session);
  }
}
