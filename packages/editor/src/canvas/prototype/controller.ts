// The player's state and what it does (CANVAS-PROTO-012 to -019), kept outside React: the
// history stack, the overlays, the navigation under way, and the screens' channels. `Player`
// draws its state; screens' messages, keys and the browser's history come here.

import type { CanvasSession } from '../session.ts';
import { exportSource } from '../io/context.ts';
import { renderWithData } from '../io/frameImage.ts';
import type { Interaction, Overlay, Transition } from './interactions.ts';
import {
  type Place,
  type Rect,
  type Scaling,
  type ScreenLayout,
  type StageBox,
  checkInteraction,
  checkRect,
  historyState,
  historyStep,
  overlayPlacement,
  readHistory,
  readScaling,
  saveScaling,
  screenBox,
  screenLayout,
  transitionFrames,
} from './playerRules.ts';
import { PROTO_RUNTIME } from './protoRuntime.ts';
import { openLink } from '../../host.tsx';
import { eventElement } from '../../shadow.ts';

/** One screen: a visit of a frame. Going back mounts a fresh document, as a reload would. */
export type Entry = {
  key: number;
  frame: string;
  transition: Transition;
  duration: number;
  depth: number;
  overlay?: Overlay;
  /** An anchored overlay's top-left, in the base screen's design px. */
  anchor?: { x: number; y: number };
};

/** A navigation under way: both screens are mounted until it ends. */
export type Move = {
  from: Entry;
  to: Entry;
  transition: Transition;
  duration: number;
  back: boolean;
  ready: boolean;
};

export type PlayerState = {
  stack: Entry[];
  overlays: Entry[];
  move: Move | null;
  scaling: Scaling;
  viewport: { w: number; h: number } | null;
  scroll: { x: number; y: number };
  /** Comment mode over the screens (CANVAS-COMMENT-011). */
  commenting: boolean;
  /** Each screen's own scroll, by its key, as its runtime reports it. */
  screenScroll: ReadonlyMap<number, { x: number; y: number }>;
};

/** A click in comment mode: where on the screen's frame, in its design px, and what is there. */
export type CommentClick = {
  entry: Entry;
  x: number;
  y: number;
  hit: { element: string; rect: Rect } | null;
};

const MAX_HISTORY = 50;
const OVERLAY_FIT = 0.94;
const EASING = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

// Shared by every editor on the page: it only makes each key unique.
let keys = 0;
const nextKey = () => ++keys;

/** A screen's channel: the port its runtime adopted, and requests over it. */
class ScreenLink {
  readonly port: MessagePort;
  readonly frame: HTMLIFrameElement;
  shown: string | undefined;
  /** The newest render asked for: an older one that arrives later is dropped. */
  renders = 0;
  #pending = new Map<number, (result: unknown) => void>();
  #next = 1;

  constructor(port: MessagePort, frame: HTMLIFrameElement) {
    this.port = port;
    this.frame = frame;
  }

  send(message: Record<string, unknown>) {
    this.port.postMessage(message, []);
  }

  request(type: string, fields: Record<string, unknown> = {}, timeout = 2000): Promise<unknown> {
    const reqId = this.#next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(reqId);
        resolve(null);
      }, timeout);
      this.#pending.set(reqId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      this.send({ type, reqId, ...fields });
    });
  }

  /** A reply to a request; false when the message is not one. */
  settle(message: Record<string, unknown>): boolean {
    const reqId = message['reqId'];
    if (typeof reqId !== 'number' || !String(message['type']).endsWith('-result')) return false;
    this.#pending.get(reqId)?.(message['result']);
    this.#pending.delete(reqId);
    return true;
  }
}

/** A frame's render form with the player's runtime and its pictures as data URLs. */
export const renderScreen = async (session: CanvasSession, frame: string) =>
  (await renderWithData(exportSource(session), frame, PROTO_RUNTIME)).html;

export function frameInfo(session: CanvasSession, frame: string) {
  try {
    const entry = session.canvas.frame(frame);
    return { width: entry.width, height: entry.height, name: entry.name };
  } catch {
    return undefined;
  }
}

export class PlayerController {
  readonly session: CanvasSession;
  readonly start: string;
  readonly windowed: boolean;
  onClose: (() => void) | undefined;
  #state: PlayerState;
  #listeners = new Set<() => void>();
  #frames = new Map<number, HTMLIFrameElement>();
  #links = new Map<number, ScreenLink>();
  #wrappers = new Map<number, HTMLDivElement>();
  #running: Animation[] = [];
  #pressRevert: { kind: 'overlay' | 'navigate'; key: number } | null = null;

  constructor(
    session: CanvasSession,
    start: string,
    options: { windowed?: boolean | undefined; onClose?: (() => void) | undefined } = {},
  ) {
    this.session = session;
    this.start = start;
    this.windowed = options.windowed ?? false;
    this.onClose = options.onClose;
    this.#state = {
      stack: [this.#entry(start, 0)],
      overlays: [],
      move: null,
      scaling: readScaling(),
      viewport: null,
      scroll: { x: 0, y: 0 },
      commenting: false,
      screenScroll: new Map(),
    };
  }

  // --- The store -----------------------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getState = () => this.#state;

  #set(next: Partial<PlayerState>) {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
    // Screens no longer shown close their ports.
    const shown = new Set(this.#entries().map((e) => e.key));
    for (const [key, link] of this.#links) {
      if (shown.has(key)) continue;
      link.port.close();
      this.#links.delete(key);
    }
    this.#syncLive();
  }

  #entry(frame: string, depth: number, transition: Transition = 'instant', duration = 0): Entry {
    return { key: nextKey(), frame, transition, duration, depth };
  }

  // --- Reads ---------------------------------------------------------------------------------

  get top(): Entry {
    return this.#state.stack.at(-1) as Entry;
  }

  /** The screen that plays: the top overlay, else the arriving or shown screen. */
  get topScreen(): Entry {
    const { overlays, move } = this.#state;
    return overlays.at(-1) ?? move?.to ?? this.top;
  }

  #exists = (frame: string) => frameInfo(this.session, frame) !== undefined;

  layoutOf(frame: string, state = this.#state): ScreenLayout {
    const size = frameInfo(this.session, frame) ?? { width: 1, height: 1 };
    return screenLayout(size, state.viewport ?? { w: 1, h: 1 }, state.scaling);
  }

  /** The base screen's layout and its box on the stage (scrolled). */
  base(state = this.#state): { layout: ScreenLayout; onStage: StageBox; box: StageBox } {
    const entry = state.move?.to ?? (state.stack.at(-1) as Entry);
    const layout = this.layoutOf(entry.frame, state);
    const box = screenBox(layout, state.viewport ?? { w: 1, h: 1 }, state.scaling);
    return {
      layout,
      box,
      onStage: { ...box, left: box.left - state.scroll.x, top: box.top - state.scroll.y },
    };
  }

  overlayLayout(entry: Entry, state = this.#state) {
    const stage = state.viewport ?? { w: 1, h: 1 };
    const size = frameInfo(this.session, entry.frame) ?? { width: 1, height: 1 };
    const position = entry.overlay?.position ?? 'center';
    const base = this.base(state);
    const scale =
      position === 'center'
        ? Math.min(
            base.layout.scale,
            (OVERLAY_FIT * stage.w) / size.width,
            (OVERLAY_FIT * stage.h) / size.height,
          )
        : base.layout.scale;
    const drawn = { width: size.width * scale, height: size.height * scale };
    const at = overlayPlacement(
      position,
      base.onStage,
      base.layout.scale,
      drawn,
      stage,
      entry.anchor,
    );
    return { layout: { width: size.width, height: size.height, scale }, at };
  }

  // --- The view ------------------------------------------------------------------------------

  setViewport(viewport: { w: number; h: number }) {
    const old = this.#state.viewport;
    if (old && old.w === viewport.w && old.h === viewport.h) return;
    this.#set({ viewport });
  }

  setScroll(scroll: { x: number; y: number }) {
    this.#set({ scroll });
  }

  setScaling(scaling: Scaling) {
    saveScaling(scaling);
    this.#set({ scaling });
  }

  /**
   * The tab's edits re-lay the screens and are sent to them (CANVAS-PROTO-013): only the screens
   * on show are rendered (one shown again renders as it mounts), and a render overtaken by a
   * newer one is dropped.
   */
  edited() {
    this.#set({});
    for (const [key, link] of this.#links) {
      if (this.#frames.get(key) !== link.frame) continue;
      const entry = this.#entries().find((e) => e.key === key);
      if (!entry || !this.#exists(entry.frame)) continue;
      const render = ++link.renders;
      void renderScreen(this.session, entry.frame).then(
        (html) => {
          if (render !== link.renders || html === link.shown) return;
          link.shown = html;
          link.send({ type: 'uo:render', html });
        },
        () => undefined,
      );
    }
  }

  #entries(): Entry[] {
    const { stack, overlays, move } = this.#state;
    return [...stack, ...overlays, ...(move ? [move.from, move.to] : [])];
  }

  // --- Screens -------------------------------------------------------------------------------

  /** The render form each iframe took its port for. */
  #readied = new WeakMap<HTMLIFrameElement, string>();

  /** A screen's iframe (React calls it again with every render, so it never closes ports). */
  setFrame(key: number, frame: HTMLIFrameElement | null) {
    if (frame) this.#frames.set(key, frame);
    else this.#frames.delete(key);
  }

  setWrapper(key: number, el: HTMLDivElement | null) {
    if (el) this.#wrappers.set(key, el);
    else this.#wrappers.delete(key);
  }

  /** A runtime's `uo:ready`, with its port: one per load of the render form. */
  onWindowMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown } | null;
    if (data?.type !== 'uo:ready') return;
    for (const [key, frame] of this.#frames) {
      if (event.source !== frame.contentWindow || this.#links.has(key)) continue;
      // One per load of the render form: the runtime posts it first, and a later one is from a
      // document a design script put in the same window (CANVAS-EDIT-002).
      const port = event.ports[0];
      if (!port || this.#readied.get(frame) === frame.srcdoc) return;
      this.#readied.set(frame, frame.srcdoc);
      const link = new ScreenLink(port, frame);
      link.shown = frame.srcdoc;
      this.#links.set(key, link);
      port.addEventListener('message', (message) => {
        const m = (message.data ?? {}) as Record<string, unknown>;
        if (!link.settle(m)) this.#onMessage(key, m);
      });
      port.start();
      port.postMessage({ type: 'uo:port', unmarked: [], basis: 0 }, []);
      link.send({ type: 'uo:proto', on: key === this.topScreen.key });
      if (this.#state.commenting) link.send({ type: 'uo:proto-comment', on: true });
      return;
    }
  };

  /** Only the top screen plays: a covered one stops its timers, restarting them uncovered. */
  #syncLive() {
    const live = this.topScreen.key;
    for (const [key, link] of this.#links) link.send({ type: 'uo:proto', on: key === live });
  }

  loaded(key: number) {
    const move = this.#state.move;
    if (move && move.to.key === key && !move.ready) this.#set({ move: { ...move, ready: true } });
    if (key === this.topScreen.key) this.focusTop();
  }

  focusTop() {
    this.focusScreen(this.topScreen.key);
  }

  focusScreen(key: number) {
    this.#frames.get(key)?.focus();
  }

  setOnClose(onClose: (() => void) | undefined) {
    this.onClose = onClose;
  }

  /** A slow screen holds a navigation for 2 s at most. */
  readyAnyway(key: number) {
    const move = this.#state.move;
    if (move && move.to.key === key && !move.ready) this.#set({ move: { ...move, ready: true } });
  }

  /** Plays the navigation once its arriving screen is ready. */
  play(move: Move) {
    const frames = transitionFrames(move.transition, move.back);
    const timing = { duration: move.duration, easing: EASING, fill: 'both' as const };
    const incoming = this.#wrappers.get(move.to.key);
    const outgoing = this.#wrappers.get(move.from.key);
    const animations = [
      frames.incoming.length && incoming ? incoming.animate(frames.incoming, timing) : null,
      frames.outgoing.length && outgoing ? outgoing.animate(frames.outgoing, timing) : null,
    ].filter((a): a is Animation => a !== null);
    this.#running = animations;
    void Promise.all(animations.map((a) => a.finished)).then(
      () => {
        if (this.#state.move !== move) return;
        this.#running = [];
        this.#set({ move: null });
      },
      () => undefined,
    );
  }

  /** Ends the navigation under way at once. */
  #finishMove() {
    for (const animation of this.#running) animation.cancel();
    this.#running = [];
  }

  #moveTo(from: Entry, to: Entry, transition: Transition, duration: number, back: boolean) {
    this.#finishMove();
    return transition === 'instant' ? null : { from, to, transition, duration, back, ready: false };
  }

  // --- Moves ---------------------------------------------------------------------------------

  navigate(frame: string, transition: Transition = 'instant', duration = 0) {
    if (!this.#exists(frame)) return;
    const from = this.top;
    const to = this.#entry(frame, from.depth + 1, transition, duration);
    const move = this.#moveTo(from, to, transition, duration, false);
    if (this.windowed) history.pushState(historyState({ frame, depth: to.depth }), '');
    this.#set({ stack: [...this.#state.stack, to].slice(-MAX_HISTORY), overlays: [], move });
  }

  /** One screen back, its arriving transition reversed; nothing with nothing behind. */
  back() {
    const { stack } = this.#state;
    if (stack.length < 2) return;
    const from = stack.at(-1) as Entry;
    const below = stack.at(-2) as Entry;
    const to = { ...below, key: nextKey() };
    const move = this.#moveTo(from, to, from.transition, from.duration, true);
    this.#set({ stack: [...stack.slice(0, -2), to], overlays: [], move });
  }

  jumpTo(place: Place) {
    if (!this.#exists(place.frame)) return;
    this.#finishMove();
    this.#set({ stack: [this.#entry(place.frame, place.depth)], overlays: [], move: null });
  }

  restart() {
    this.#finishMove();
    if (this.windowed) history.pushState(historyState({ frame: this.start, depth: 0 }), '');
    this.#set({ stack: [this.#entry(this.start, 0)], overlays: [], move: null });
  }

  /** The player's Back: the top overlay closes, else one screen back. */
  playerBack() {
    if (this.#state.overlays.length) this.closeOverlay();
    else if (this.windowed && this.#state.stack.length > 1) history.back();
    else this.back();
  }

  closeOverlay() {
    if (!this.#state.overlays.length) return;
    this.#set({ overlays: this.#state.overlays.slice(0, -1) });
  }

  #openOverlay(interaction: Interaction, rect: Rect, sender: number, swap: boolean) {
    const target = interaction.target ?? '';
    if (!this.#exists(target) || !interaction.overlay) return undefined;
    const settings = interaction.overlay;
    const entry: Entry = {
      ...this.#entry(target, this.top.depth, interaction.transition, interaction.duration),
      overlay: settings,
    };
    if (settings.position === 'anchor') {
      // The trigger's top-left, mapped through the screen that sent it into base design px.
      let { x, y } = rect;
      const from = this.#state.overlays.find((o) => o.key === sender);
      if (from) {
        const base = this.base();
        const placed = this.overlayLayout(from);
        x = (placed.at.left + rect.x * placed.layout.scale - base.onStage.left) / base.layout.scale;
        y = (placed.at.top + rect.y * placed.layout.scale - base.onStage.top) / base.layout.scale;
      }
      entry.anchor = { x: x + settings.offset.x, y: y + settings.offset.y };
    }
    const overlays = this.#state.overlays;
    this.#set({ overlays: swap ? [...overlays.slice(0, -1), entry] : [...overlays, entry] });
    return entry.key;
  }

  #act(sender: number, interaction: Interaction, rect: Rect, press: boolean) {
    switch (interaction.action) {
      case 'navigate':
        this.navigate(interaction.target ?? '', interaction.transition, interaction.duration);
        if (press) this.#pressRevert = { kind: 'navigate', key: this.top.key };
        return;
      case 'back':
        if (this.windowed && this.#state.stack.length > 1) history.back();
        else this.back();
        return;
      case 'overlay':
      case 'swap-overlay': {
        const swap = interaction.action === 'swap-overlay';
        const key = this.#openOverlay(interaction, rect, sender, swap);
        if (press && key !== undefined) this.#pressRevert = { kind: 'overlay', key };
        return;
      }
      case 'close-overlay':
        this.closeOverlay();
        return;
      case 'url':
        if (interaction.target) openLink(this.session.host, interaction.target);
        return;
      case 'scroll-to':
        return;
    }
  }

  /** Escape (CANVAS-PROTO-017), after the screen's own scripts let it through. */
  async escape() {
    if (this.#state.overlays.length) {
      this.closeOverlay();
      return;
    }
    const link = this.#links.get(this.topScreen.key);
    const result = (await link?.request('uo:proto-key', { key: 'Escape' })) as {
      handled?: boolean;
    } | null;
    if (result?.handled) return;
    this.onClose?.();
  }

  #release() {
    const revert = this.#pressRevert;
    this.#pressRevert = null;
    if (!revert) return;
    if (revert.kind === 'overlay' && this.#state.overlays.at(-1)?.key === revert.key)
      this.closeOverlay();
    if (revert.kind === 'navigate' && this.top.key === revert.key) this.back();
  }

  #onMessage(key: number, message: Record<string, unknown>) {
    const type = message['type'];
    if (type === 'uo:proto-release') {
      this.#release();
      return;
    }
    if (type === 'uo:proto-scroll') {
      const { x, y } = message;
      if (typeof x !== 'number' || typeof y !== 'number') return;
      const screenScroll = new Map(this.#state.screenScroll);
      screenScroll.set(key, { x, y });
      this.#set({ screenScroll });
      return;
    }
    // Only the top screen is live: what a covered one sends is dropped.
    if (key !== this.topScreen.key) return;
    if (type === 'uo:proto-action') {
      const interaction = checkInteraction(message['interaction']);
      const rect = checkRect(message['rect']);
      if (interaction && rect) this.#act(key, interaction, rect, message['press'] === true);
    } else if (type === 'uo:proto-comment-click') {
      const { x, y } = message;
      const entry = this.#entries().find((e) => e.key === key);
      if (!entry || typeof x !== 'number' || typeof y !== 'number') return;
      const hit = message['hit'] as { element?: unknown; rect?: unknown } | null;
      const rect = hit ? checkRect(hit.rect) : undefined;
      const element = hit && typeof hit.element === 'string' ? hit.element : undefined;
      const click: CommentClick = {
        entry,
        x,
        y,
        hit: rect && element !== undefined ? { element, rect } : null,
      };
      for (const listener of this.#commentListeners) listener(click);
    } else if (type === 'uo:proto-escape') void this.escape();
    else if (type === 'uo:proto-side') {
      if (message['direction'] === 'back') {
        if (this.#state.overlays.length || !this.windowed) this.playerBack();
        else history.back();
      } else if (this.windowed) history.forward();
    }
  }

  // --- Comments (CANVAS-COMMENT-011) -------------------------------------------------------

  #commentListeners = new Set<(click: CommentClick) => void>();

  /** Turns comment mode over the screens on or off: interactions stop firing while on. */
  setCommenting(on: boolean) {
    if (on === this.#state.commenting) return;
    this.#set({ commenting: on });
    for (const link of this.#links.values()) link.send({ type: 'uo:proto-comment', on });
  }

  /** Calls `listener` with each click in comment mode; returns the function that stops it. */
  onCommentClick(listener: (click: CommentClick) => void): () => void {
    this.#commentListeners.add(listener);
    return () => this.#commentListeners.delete(listener);
  }

  /** The elements' boxes in a screen's frame px, `null` for one not drawn. */
  async locate(key: number, elements: string[]): Promise<Map<string, Rect | null>> {
    const link = this.#links.get(key);
    const out = new Map<string, Rect | null>();
    if (!link || elements.length === 0) return out;
    const located = (await link.request('uo:proto-locate', { elements })) as
      { id: string; rect: unknown }[] | null;
    for (const item of located ?? []) out.set(item.id, checkRect(item.rect) ?? null);
    return out;
  }

  /** The entries on screen now: the history's top (both, mid-move) and the overlays. */
  shownEntries(): Entry[] {
    const { stack, overlays, move } = this.#state;
    return [...(move ? [move.from, move.to] : [stack.at(-1) as Entry]), ...overlays];
  }

  /** Flashes the top screen's hotspots (CANVAS-PROTO-018). */
  flash() {
    this.#links.get(this.topScreen.key)?.send({ type: 'uo:proto-hotspots' });
  }

  // --- The window ----------------------------------------------------------------------------

  /** Keys, the side buttons and the browser's history while the player is open. */
  attach(): () => void {
    // No key reaches the editor; Escape on the player's own controls skips the screen.
    const onKey = (event: KeyboardEvent) => {
      // The comment layer's fields take their own keys (CANVAS-COMMENT-011), and so do the
      // toolbar's pickers (which keep them from the editor), but for Escape on a closed one.
      const target = eventElement(event);
      if (target?.closest('.cm-player')) return;
      if (
        target?.closest('.proto-picker') &&
        (event.key !== 'Escape' || target.closest('.proto-menu'))
      )
        return;
      event.stopImmediatePropagation();
      if (event.key !== 'Escape') return;
      event.preventDefault();
      void this.escape();
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button !== 3) return;
      event.preventDefault();
      this.playerBack();
    };
    const onPop = (event: PopStateEvent) => {
      const place = readHistory(event.state);
      if (!place) return;
      const step = historyStep(
        this.#state.stack.map((e) => ({ frame: e.frame, depth: e.depth })),
        place,
      );
      if (step === 'back') this.back();
      else if (step === 'jump') this.jumpTo(place);
    };
    const stopEdits = this.session.onApplied(() => this.edited());
    addEventListener('keydown', onKey, true);
    addEventListener('mouseup', onMouse, true);
    addEventListener('message', this.onWindowMessage);
    if (this.windowed) {
      history.replaceState(historyState({ frame: this.start, depth: 0 }), '');
      addEventListener('popstate', onPop);
    }
    return () => {
      stopEdits();
      removeEventListener('keydown', onKey, true);
      removeEventListener('mouseup', onMouse, true);
      removeEventListener('message', this.onWindowMessage);
      removeEventListener('popstate', onPop);
      this.#finishMove();
      for (const link of this.#links.values()) link.port.close();
      this.#links.clear();
    };
  }
}
