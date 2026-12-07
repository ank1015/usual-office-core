// The frame host (CANVAS-STAGE-006, CANVAS-EDIT-001…004): one bus per frame, the render form
// each iframe loads and is sent after every change, the port handed over on `uo:ready`, and
// the runtime's commits applied through the session. See README.md.
import type { Applied, Op, Rendered } from '@usual-office/core/canvas';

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

type Mounted = { window: WindowProxy | null; html: string };

const hosts = new WeakMap<CanvasSession, FrameHost>();

/** The session's frame host (made on first use). */
export function frameHost(session: CanvasSession): FrameHost {
  let host = hosts.get(session);
  if (!host) hosts.set(session, (host = new FrameHost(session)));
  return host;
}

export class FrameHost {
  readonly session: CanvasSession;
  #buses = new Map<string, FrameBus>();
  #mounted = new Map<string, Mounted>();
  /** Data URLs of assets by id, made once: frames in opaque origins can load them. */
  #assetUrls = new Map<string, string>();
  #stop: (() => void)[] = [];

  constructor(session: CanvasSession) {
    this.session = session;
    const onMessage = (event: MessageEvent<unknown>) => this.#windowMessage(event);
    window.addEventListener('message', onMessage);
    this.#stop.push(
      () => window.removeEventListener('message', onMessage),
      session.onApplied(({ applied }) => this.#applied(applied)),
      session.addSettler(() => this.settle()),
      session.onDispose(() => this.dispose()),
      // A new runtime script needs a fresh load: frames remount (FrameView keys on it).
      onFrameRuntime(() => undefined),
    );
  }

  /** The bus of a frame (made on first use; connected while the frame is mounted). */
  bus(frame: string): FrameBus {
    let bus = this.#buses.get(frame);
    if (!bus) {
      this.#buses.set(frame, (bus = new FrameBus(frame)));
      bus.on('uo:commit', (message) => this.#commit(frame, message));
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
    } catch {
      /* A frame that is gone has no assets. */
    }
    return canvas.renderFrame(frame, { runtime: frameRuntime(), assetUrls });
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
    this.bus(frame).disconnect();
    this.#mounted.set(frame, { window, html });
  }

  /** Called by `FrameView` when its iframe leaves the DOM. */
  detach(frame: string, window: WindowProxy | null): void {
    const mounted = this.#mounted.get(frame);
    if (mounted && mounted.window !== window) return;
    this.#mounted.delete(frame);
    this.#buses.get(frame)?.disconnect();
  }

  #windowMessage(event: MessageEvent<unknown>): void {
    const data = event.data as FrameMessage | null;
    if (!data || typeof data !== 'object' || data.type !== 'uo:ready') return;
    for (const [frame, mounted] of this.#mounted) {
      if (mounted.window === null || event.source !== mounted.window) continue;
      this.#connect(frame, mounted);
      return;
    }
  }

  #connect(frame: string, mounted: Mounted): void {
    const bus = this.bus(frame);
    // One port per load: the runtime adopts the first, and a design script can post `uo:ready`.
    if (bus.ready) return;
    let rendered: Rendered;
    try {
      rendered = this.render(frame);
    } catch {
      return;
    }
    const channel = new MessageChannel();
    let standalone = false;
    try {
      standalone = this.session.canvas.frame(frame).standalone === true;
    } catch {
      /* A frame that is gone is not standalone. */
    }
    // The runtime writes its operations and join keys for this frame (runtime/protocol.ts).
    mounted.window?.postMessage(
      { type: 'uo:port', frame, standalone, unmarked: rendered.unmarked, basis: bus.basis },
      '*',
      [channel.port2],
    );
    bus.connect(channel.port1);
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
    try {
      const rendered = this.render(frame);
      const mounted = this.#mounted.get(frame);
      if (mounted) mounted.html = rendered.html;
      bus.send({
        type: 'uo:render',
        html: rendered.html,
        unmarked: rendered.unmarked,
        basis: bus.basis,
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

  /** Sends a message to every connected frame (`uo:view`, for example). */
  broadcast(message: FrameMessage): void {
    for (const frame of this.mounted()) this.#buses.get(frame)?.send(message);
  }

  dispose(): void {
    for (const stop of this.#stop) stop();
    for (const bus of this.#buses.values()) bus.disconnect();
    this.#buses.clear();
    this.#mounted.clear();
    hosts.delete(this.session);
  }
}
