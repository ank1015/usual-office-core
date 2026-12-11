// Element editing on the stage (CANVAS-EDIT-008, -009, -022 … -024, -026): one controller per
// open canvas. It takes presses inside the selected frame from the stage, asks the frame's
// runtime what lies under them, keeps the picked elements' boxes for the overlay, runs drags
// and grips as style gestures, and starts and ends text editing.
import type { ElementOp, FrameEntry, Op } from '@usual-office/core/canvas';

import { actions, type ActionContext } from '../actions.ts';
import { frameHost, type FrameHost } from '../frames/host.ts';
import type {
  Drop,
  Events,
  FrameOp,
  GeometryEdit,
  HitInfo,
  Located,
  Rect,
  Reply,
  StyleTarget,
} from '../runtime/protocol.ts';
import type { ApplyOptions, CanvasSession, Picked } from '../session.ts';
import type { Point } from '../stage/camera.ts';
import { stageOf, type StageController } from '../stage/controller.ts';
import { frameAt } from '../stage/frames.ts';
import { designAt, follow, moveFrames } from '../stage/gestures.ts';
import { boxOf, meets, onFrame } from '../stage/geometry.ts';
import { pageViewOf } from '../page/pageView.ts';
import { bodyOf, isLocked, layersOf } from './model.ts';
import { followLink } from './follow.ts';
import { guideTargets, snapAxis } from './snap.ts';
import { CONTAINER_TAGS, dropRows, rowsOntoPage } from './transfer.ts';
import { eventTarget } from '../../shadow.ts';

const nothing = (): void => undefined;

/** A press followed until it is a click or a drag. */
type Follow = {
  stop(): void;
  onClick(run: () => void): void;
  /** `released` is the pointerup when the press was let go before its hit was answered. */
  onDrag(run: (from: PointerEvent, e: PointerEvent, released?: PointerEvent) => void): void;
};

/** The double-click interval (CANVAS-EDIT-008). */
export const DOUBLE_MS = 500;
/** How far a press travels before it is a drag, in screen px (CANVAS-EDIT-022, -024). */
const DRAG_PX = 3;
/** How long a press waits for a frame that is not connected yet to answer its hit. */
const LOADING_MS = 5000;

export type Editing = { frame: string; element: string };
export type Grip = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** What the overlay draws, frame-local in design px. */
export type EditState = {
  boxes: ReadonlyMap<string, Located>;
  hover: { frame: string; rect: Rect } | null;
  drop: { frame: string; container: Rect; line: Rect | null } | null;
  /** The size badge of a grip drag. */
  badge: { frame: string; rect: Rect; text: string } | null;
  editing: Editing | null;
  text: Events['uo:text-state'] | null;
  /** The crop or path editor open on the primary. */
  tool: { kind: 'crop' | 'path'; frame: string; element: string } | null;
};

/** Change kinds that cannot alter any element's laid-out geometry inside a frame. */
const NO_LAYOUT_CHANGE = new Set([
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

// By session: each editor's canvas tab has its own.
const controllers = new WeakMap<CanvasSession, EditController>();

/**
 * Dev only: each session's controller across Vite HMR runs of this module, so the one a new run
 * makes detaches the one before (which stays wired otherwise, and acts twice on keys, wheels and
 * links). Vite calls `dispose` only for an accepting module, which this one is not.
 */
const HOT = Symbol.for('uo.canvas.editControllers');
const hotControllers: WeakMap<CanvasSession, EditController> | undefined = import.meta.hot
  ? (((globalThis as Record<symbol, unknown>)[HOT] ??= new WeakMap()) as WeakMap<
      CanvasSession,
      EditController
    >)
  : undefined;
/** Dev only: the sessions this run made controllers for, for `dispose`. */
const liveSessions = new Set<CanvasSession>();
import.meta.hot?.dispose(() => {
  for (const session of liveSessions) controllers.get(session)?.detach();
});

export function editOf(session: CanvasSession): EditController {
  let controller = controllers.get(session);
  if (!controller) {
    controllers.set(session, (controller = new EditController(session)));
    if (hotControllers) {
      hotControllers.get(session)?.detach();
      hotControllers.set(session, controller);
      liveSessions.add(session);
      session.onDispose(() => liveSessions.delete(session));
    }
  }
  return controller;
}

/** A design point on the page in a frame's own pixels (the frame turned back). */
export function toLocal(frame: FrameEntry, p: Point): Point {
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const r = (-(frame.rotation || 0) * Math.PI) / 180;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return {
    x: dx * Math.cos(r) - dy * Math.sin(r) + frame.width / 2,
    y: dx * Math.sin(r) + dy * Math.cos(r) + frame.height / 2,
  };
}

/** A point in a frame's own pixels as a design point on the page (the frame turned). */
export function fromLocal(frame: FrameEntry, p: Point): Point {
  const r = ((frame.rotation || 0) * Math.PI) / 180;
  const dx = p.x - frame.width / 2;
  const dy = p.y - frame.height / 2;
  return {
    x: frame.x + frame.width / 2 + dx * Math.cos(r) - dy * Math.sin(r),
    y: frame.y + frame.height / 2 + dx * Math.sin(r) + dy * Math.cos(r),
  };
}

/**
 * What some key presses type (CANVAS-EDIT-026): single printable characters, and Backspace as
 * U+0008. Chords with ⌘ or Ctrl, composition, Enter and other named keys type nothing.
 */
export function typedText(events: readonly KeyboardEvent[]): string {
  let text = '';
  for (const e of events) {
    if (e.type !== 'keydown' || e.isComposing || e.metaKey || e.ctrlKey) continue;
    if (e.key === 'Backspace') text += '\u0008';
    else if ([...e.key].length === 1) text += e.key;
  }
  return text;
}

/** The outermost of some ids, given each one's ancestors. */
export function outermostIds(
  ids: readonly string[],
  ancestors: (id: string) => string[],
): string[] {
  const set = new Set(ids);
  return ids.filter((id) => !ancestors(id).some((a) => set.has(a)));
}

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

// Shared by every editor on the page: it only makes each gesture's ID unique.
let gestures = 1;
/** A fresh style gesture id. */
export function nextGesture(): number {
  gestures += 1;
  return gestures;
}

/**
 * Rebases a frame op onto the created elements of a batch (the n-th for each id in `map`): its
 * `element` and its `elements` (a drop's `moveElements`).
 */
export function onNew(op: FrameOp, map: ReadonlyMap<string, number>): FrameOp {
  const ref = (id: unknown) => {
    const n = typeof id === 'string' ? map.get(id) : undefined;
    return n === undefined ? id : { new: n };
  };
  let out: Record<string, unknown> = { ...op };
  if ('element' in op && typeof op.element === 'string') out = { ...out, element: ref(op.element) };
  if ('elements' in op && Array.isArray(op.elements))
    out = { ...out, elements: (op.elements as unknown[]).map(ref) };
  return out as FrameOp;
}

export class EditController {
  readonly session: CanvasSession;
  readonly host: FrameHost;
  readonly stage: StageController;
  #state: EditState = {
    boxes: new Map(),
    hover: null,
    drop: null,
    badge: null,
    editing: null,
    text: null,
    tool: null,
  };
  #listeners = new Set<() => void>();
  /** Buses already wired: by object, as the host makes a new one for a frame that comes back. */
  #wired = new WeakSet<object>();
  #lastPress: { at: number; x: number; y: number; frame: string } | null = null;
  /** Settles once the press being answered has picked: the next one reads that pick. */
  #pressing: Promise<void> = Promise.resolve();
  /** Keys held while presses are answered (`#holdKeys`). */
  #held: {
    count: number;
    drop: boolean;
    events: KeyboardEvent[];
    /** Where each of `events` was pressed, inside any shadow root (`eventTarget`). */
    targets: WeakMap<KeyboardEvent, EventTarget | null>;
    /** How many of `events` have gone to the text editor (`#editTyped`). */
    taken: number;
    stop: () => void;
  } | null = null;
  #locating = 0;
  #layout = new Set<() => void>();
  #scrub: { end: (commit: boolean) => Promise<void>; kind: 'style' | 'geometry' } | null = null;
  /** What `detach` undoes: subscriptions to the session and the frames' buses. */
  #unwire: (() => void)[] = [];
  #detached = false;

  constructor(session: CanvasSession) {
    this.session = session;
    this.host = frameHost(session);
    this.stage = stageOf(session);
    this.stage.framePress = (press) => this.#press(press.frame, press.point, press.event);
    this.stage.pickedBox = () => this.pickedBox();
    let picked = session.view.picked;
    let page = session.view.page;
    const unsubscribe = session.subscribe(() => {
      const view = session.view;
      if (view.picked !== picked || view.page !== page) {
        const before = picked;
        picked = view.picked;
        page = view.page;
        this.#pickChanged(before);
      }
    });
    // Undo and redo end text editing first, so the reverted text is not typed back over.
    const unsettle = session.addSettler(() => this.endText());
    const unapplied = session.onApplied((event) => {
      const pickedFrame = this.session.view.picked?.frame;
      if (pickedFrame) this.#prune();
      if (!pickedFrame && this.#layout.size === 0) return;
      const changes = event.applied?.changes;
      if (changes && changes.length > 0 && changes.every((c) => NO_LAYOUT_CHANGE.has(c.kind)))
        return;
      requestAnimationFrame(() => {
        if (this.session.view.picked) void this.locate();
        this.#laidOut();
      });
    });
    this.#unwire.push(unsubscribe, unsettle, unapplied);
  }

  /**
   * Lets go of the session and the frames' buses (dev: a newer controller for the session took
   * over after Vite HMR). The stage's hooks are left: the newer controller set its own.
   */
  detach(): void {
    if (this.#detached) return;
    this.#detached = true;
    for (const unwire of this.#unwire.splice(0)) unwire();
    this.#held?.stop();
    this.#held = null;
  }

  // State for the overlay.

  get state(): EditState {
    return this.#state;
  }

  set(change: Partial<EditState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
    // The stage's size badge and rulers show the picked elements' box.
    if (change.boxes) this.stage.pickedMoved();
    if ('hover' in change) this.#syncInside();
  }

  /** spec: an element's hover outline stands in for its frame's (CANVAS-STAGE-010). */
  #syncInside(): void {
    const inside = this.#state.hover?.frame;
    if (this.stage.overlay.inside !== inside) this.stage.setOverlay({ inside });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getState = (): EditState => this.#state;

  // Frames.

  frame(id: string): FrameEntry | undefined {
    return this.session.mirror.frame(id);
  }

  /**
   * Stores a batch the runtime made from what it already changed live. Refused, the frame gets
   * its stored render back, so the live document does not keep what was not stored.
   */
  applyLive(frame: string, ops: Op[], options: ApplyOptions = {}) {
    if (ops.length === 0) return undefined;
    const applied = this.session.apply(ops, options);
    if (!applied) this.host.restore(frame);
    return applied;
  }

  /** The frame's bus, with the runtime's events wired to the editor once. */
  bus(frame: string) {
    const bus = this.host.bus(frame);
    if (!this.#wired.has(bus) && !this.#detached) {
      this.#wired.add(bus);
      this.#unwire.push(
        bus.on('uo:key', (m) => this.#key(frame, m)),
        bus.on('uo:esc', () => {
          // Escape in an HTML tab's page while interacting with it goes back to Edit
          // (HTML-VIEW-002).
          // Presented, it leaves Present (HTML-VIEW-004).
          if (this.session.page && pageViewOf(this.session).state.presenting)
            pageViewOf(this.session).endPresent();
          else if (this.session.view.tool === 'interact') this.session.setTool('select');
          else if (!this.#state.editing) actions.run('edit.selectNone', this.#cx('key'));
        }),
        bus.on('uo:edit-ended', (m) => this.#ended(frame, m)),
        bus.on('uo:wheel', (m) => this.#wheel(frame, m)),
        bus.on('uo:follow', (m) => void followLink(this.session, frame, m.href)),
        bus.on('uo:text-state', (m) => {
          this.#textState(frame, m);
          this.#laidOut();
        }),
        bus.on('uo:frame-updated', () => {
          if (this.session.view.picked?.frame !== frame) return;
          void this.locate();
          this.#laidOut();
        }),
      );
    }
    return bus;
  }

  /** Wires every mounted frame's events (keys and Escape relayed from inside them). */
  wireMounted(): void {
    for (const frame of this.host.mounted()) this.bus(frame);
  }

  #cx(source: ActionContext['source'], event?: KeyboardEvent): ActionContext {
    return { session: this.session, source, event };
  }

  /** A key relayed from inside a frame (CANVAS-EDIT-007, -044) runs the registry's command. */
  #key(frame: string, m: Events['uo:key']): void {
    if (m.up) return;
    // An HTML tab's page has the keys while the person interacts with it (HTML-VIEW-002).
    if (this.session.view.tool === 'interact') return;
    // spec: a key acts on the pick the press before it made (CANVAS-EDIT-008).
    void this.#pressing.then(() => this.#runKey(frame, m));
  }

  #runKey(frame: string, m: Events['uo:key']): void {
    const event = new KeyboardEvent('keydown', {
      key: m.key,
      code: m.code,
      shiftKey: m.modifiers.shift,
      altKey: m.modifiers.alt,
      ctrlKey: m.modifiers.ctrl,
      metaKey: m.modifiers.meta,
      repeat: m.repeat === true,
    });
    const editing = this.#state.editing?.frame === frame;
    const cx = this.#cx('key', event);
    const action = actions.match(event, { inStage: !editing, inField: editing }, undefined, cx);
    if (!action) return;
    if (m.repeat && !action.id.includes('nudge')) return;
    actions.run(action, cx);
  }

  /**
   * A wheel relayed from inside a frame (CANVAS-EDIT-007): the stage's own wheel (zoom about the
   * point, or pan), as if it had come at that point of the stage.
   */
  #wheel(frame: string, m: Events['uo:wheel']): void {
    const entry = this.frame(frame);
    const element = this.stage.element;
    if (!entry || !element) return;
    const camera = this.session.view.camera;
    const at = fromLocal(entry, { x: m.x, y: m.y });
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaX: m.dx,
        deltaY: m.dy,
        deltaMode: 0,
        clientX: rect.left + camera.x + at.x * camera.zoom,
        clientY: rect.top + camera.y + at.y * camera.zoom,
        ctrlKey: m.modifiers.ctrl,
        metaKey: m.modifiers.meta,
        shiftKey: m.modifiers.shift,
        altKey: m.modifiers.alt,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  // Picking (CANVAS-EDIT-008).

  get picked(): Picked | null {
    return this.session.view.picked;
  }

  /** The primary: the last picked. */
  get primary(): string | undefined {
    return this.picked?.elements.at(-1);
  }

  pick(frame: string, elements: readonly string[]): void {
    if (elements.length === 0) this.session.pick(null);
    else this.session.pick({ frame, elements });
  }

  #pickChanged(before: Picked | null): void {
    const now = this.session.view.picked;
    const editing = this.#state.editing;
    if (editing && (!now || now.frame !== editing.frame || !now.elements.includes(editing.element)))
      void this.endText();
    const tool = this.#state.tool;
    if (tool && (!now || now.frame !== tool.frame || now.elements.at(-1) !== tool.element))
      this.set({ tool: null });
    if (!now) {
      this.set({ boxes: new Map(), hover: null });
      return;
    }
    if (before?.frame !== now.frame) this.set({ boxes: new Map() });
    void this.locate();
  }

  /** Drops picks of elements a batch removed; with none left the frame stays selected. */
  #prune(): void {
    const picked = this.picked;
    if (!picked) return;
    if (!this.session.mirror.frame(picked.frame)) {
      this.session.pick(null);
      return;
    }
    const treeMap = this.session.mirror.frameTreeMap(picked.frame);
    const alive = picked.elements.filter((id) => treeMap.has(id));
    if (alive.length !== picked.elements.length) this.pick(picked.frame, alive);
  }

  /** Applies located boxes from `uo:locate` or `uo:drag-step`. */
  #applyLocated(located: readonly Located[]): void {
    const boxes = new Map<string, Located>();
    for (const l of located) if (l.rect) boxes.set(l.id, l);
    this.set({ boxes });
  }

  /** Reads the picked elements' boxes from the frame. */
  async locate(): Promise<void> {
    const picked = this.picked;
    if (!picked) return;
    const n = ++this.#locating;
    const located = await this.bus(picked.frame).request('uo:locate', {
      elements: [...picked.elements],
    });
    if (n !== this.#locating || !located) return;
    this.#applyLocated(located);
  }

  /** The picked elements' box on the page, for Zoom to Selection. */
  pickedBox(): Rect | undefined {
    const picked = this.picked;
    const frame = picked && this.frame(picked.frame);
    if (!frame) return undefined;
    let box: Rect | undefined;
    for (const l of this.#state.boxes.values()) {
      if (!l.rect) continue;
      const r = { ...l.rect, x: l.rect.x + frame.x, y: l.rect.y + frame.y };
      if (!box) box = r;
      else {
        const x = Math.min(box.x, r.x);
        const y = Math.min(box.y, r.y);
        box = {
          x,
          y,
          width: Math.max(box.x + box.width, r.x + r.width) - x,
          height: Math.max(box.y + box.height, r.y + r.height) - y,
        };
      }
    }
    return box;
  }

  /** The element tree's ancestors of an element, nearest first. */
  ancestors(frame: string, id: string): string[] {
    try {
      // The engine lists them from `html` down (CANVAS-EL-033).
      return this.session.canvas
        .ancestors(frame, id)
        .map((a) => a.id)
        .toReversed();
    } catch {
      return [];
    }
  }

  /** Hovering a frame a press would pick in outlines the element under the pointer. */
  async hoverAt(frame: FrameEntry | undefined, p: Point): Promise<void> {
    if (!frame || !this.#reaches(frame, false) || this.#state.editing) {
      if (this.#state.hover) this.set({ hover: null });
      return;
    }
    const local = toLocal(frame, p);
    const hit = await this.bus(frame.id).request('uo:hit', {
      ...local,
      mode: 'hover',
      picked: this.#pickedIn(frame.id),
      light: true,
    });
    const picked = this.#pickedIn(frame.id);
    const hover = hit && !picked.includes(hit.id) ? { frame: frame.id, rect: hit.rect } : null;
    const was = this.#state.hover;
    if (
      hover?.rect.x !== was?.rect.x ||
      hover?.rect.y !== was?.rect.y ||
      hover?.rect.width !== was?.rect.width ||
      hover?.frame !== was?.frame
    )
      this.set({ hover });
    // A gesture's overlay reset drops `inside`: it comes back on the next move.
    else this.#syncInside();
  }

  /** Whether presses on a frame are the editor's: it is the one selected, or holds the pick. */
  #owns(frame: string): boolean {
    const view = this.session.view;
    return (
      view.picked?.frame === frame || (view.selection.length === 1 && view.selection[0] === frame)
    );
  }

  /**
   * Whether a press on a frame picks inside it (CANVAS-STAGE-010): the one selected frame, the
   * pick's frame, or any other framed design, as Figma's top-level frames. The stage keeps ⇧ on
   * frames while nothing is picked, a press on one of several selected frames (they move
   * together), and standalone frames.
   */
  #reaches(frame: FrameEntry, shift: boolean): boolean {
    if (this.#owns(frame.id)) return true;
    const view = this.session.view;
    if (frame.standalone) return false;
    // spec: ⇧+click in another frame starts a new pick there (CANVAS-EDIT-008).
    if (shift) return view.picked !== null;
    return !(view.selection.length > 1 && view.selection.includes(frame.id));
  }

  /** The picked elements, when they are in this frame. */
  #pickedIn(frame: string): string[] {
    const picked = this.picked;
    return picked?.frame === frame ? [...picked.elements] : [];
  }

  #press(frame: FrameEntry, point: Point, event: PointerEvent): boolean {
    if (this.session.view.tool !== 'select') return false;
    const local = toLocal(frame, point);
    const last = this.#lastPress;
    const double =
      last !== null &&
      last.frame === frame.id &&
      event.timeStamp - last.at < DOUBLE_MS &&
      Math.hypot(last.x - local.x, last.y - local.y) < 4;
    if (!this.#reaches(frame, event.shiftKey)) {
      // The stage selects the frame; a second press on it soon after is still a double-click.
      this.#lastPress =
        double || event.shiftKey || event.button !== 0
          ? null
          : { at: event.timeStamp, ...local, frame: frame.id };
      return false;
    }
    if (event.button !== 0) return true;
    event.preventDefault();
    this.stage.element?.focus({ preventScroll: true });
    this.#lastPress = double ? null : { at: event.timeStamp, ...local, frame: frame.id };
    // Keys wait for the pick this press makes, and after a double-click for the text editing it
    // may start (CANVAS-EDIT-008, -026).
    const release = this.#holdKeys();
    // The pointer is followed from the press; the hit waits for the press before it, so a
    // quick Shift+click adds to the pick the first click made.
    const drag = this.#follow(event);
    const before = this.#pressing;
    let landed: () => void = nothing;
    this.#pressing = new Promise<void>((resolve) => {
      landed = resolve;
    });
    void before
      .then(() => this.#pressAt(frame, local, event, double, drag, landed, release))
      .catch(() => undefined)
      .finally(() => {
        landed();
        release(false);
      });
    return true;
  }

  /**
   * Holds the keys pressed outside fields until every press that holds them is answered, then
   * replays them where they were pressed, or drops the key presses (`release(true)`: text
   * editing took the keyboard). Returns this press's release.
   */
  #holdKeys(): (drop: boolean) => void {
    let held = this.#held;
    if (!held) {
      const events: KeyboardEvent[] = [];
      const targets = new WeakMap<KeyboardEvent, EventTarget | null>();
      const hold = (e: KeyboardEvent) => {
        if (!e.isTrusted || e.isComposing) return;
        const target = eventTarget(e);
        if (
          target instanceof HTMLElement &&
          (target.isContentEditable || target.matches('input, textarea, select'))
        )
          return;
        if (target instanceof Element && target.closest('dialog, :popover-open')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        events.push(e);
        targets.set(e, target);
      };
      window.addEventListener('keydown', hold, true);
      window.addEventListener('keyup', hold, true);
      held = this.#held = {
        count: 0,
        drop: false,
        events,
        targets,
        taken: 0,
        stop: () => {
          window.removeEventListener('keydown', hold, true);
          window.removeEventListener('keyup', hold, true);
        },
      };
    }
    const hold = held;
    hold.count += 1;
    let done = false;
    return (drop) => {
      if (done) return;
      done = true;
      if (drop) hold.drop = true;
      hold.count -= 1;
      if (hold.count > 0) return;
      hold.stop();
      if (this.#held === hold) this.#held = null;
      // Dropped keys still go up, so no key is left held (Space, Z, ⌥).
      for (const e of hold.events) {
        if (hold.drop && e.type !== 'keyup') continue;
        const pressed = hold.targets.get(e) ?? e.target;
        const target = pressed instanceof Node && pressed.isConnected ? pressed : window;
        target.dispatchEvent(
          new KeyboardEvent(e.type, {
            key: e.key,
            code: e.code,
            location: e.location,
            repeat: e.repeat,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      }
    };
  }

  async #pressAt(
    frame: FrameEntry,
    local: Point,
    event: PointerEvent,
    double: boolean,
    drag: Follow,
    landed: () => void,
    release: (drop: boolean) => void,
  ) {
    const picked = this.#pickedIn(frame.id);
    // Cmd+click on a link follows it (CANVAS-EDIT-006).
    if ((IS_MAC ? event.metaKey : event.ctrlKey) && !event.shiftKey && !double) {
      const over = await this.bus(frame.id).request('uo:hit', {
        ...local,
        mode: 'hover',
        picked,
        light: true,
      });
      if (over?.href && followLink(this.session, frame.id, over.href)) {
        drag.stop();
        return;
      }
    }
    // A frame still loading (just after a reload) is waited for longer than a reply.
    const bus = this.bus(frame.id);
    const hit = await bus.request(
      'uo:hit',
      { ...local, mode: 'click', picked, ...(double && { enter: true }) },
      bus.ready ? undefined : LOADING_MS,
    );
    if (!hit) {
      const view = this.session.view;
      const before = { selection: [...view.selection], picked: view.picked };
      // The frame itself is the current pick: its empty part moves it.
      const chosen =
        view.picked === null && view.selection.length === 1 && view.selection[0] === frame.id;
      if (event.shiftKey) {
        // spec: ⇧ from a frame's empty part is a marquee that adds to the pick
        // (CANVAS-STAGE-011).
        if (double || picked.length === 0) drag.stop();
        else
          drag.onDrag((from, e, released) =>
            this.#marquee(frame, from, e, picked, before, released),
          );
        return;
      }
      if (chosen) {
        // spec: dragging a selected frame moves it (CANVAS-STAGE-013), from its empty parts too.
        if (double || this.session.viewing) drag.stop();
        else
          drag.onDrag((from, _e, released) => {
            if (!released) moveFrames(this.stage, from, frame);
          });
        return;
      }
      // spec: a click on a frame's empty part selects the frame, and a drag from there is a
      // marquee over its layers (CANVAS-STAGE-010, -011).
      this.session.select([frame.id]);
      if (double) drag.stop();
      else drag.onDrag((from, e, released) => this.#marquee(frame, from, e, [], before, released));
      return;
    }
    if (double) {
      drag.stop();
      this.pick(frame.id, [hit.id]);
      landed();
      // Keys typed before the text editor has the keyboard are not shortcuts: they are typed
      // into the text (CANVAS-EDIT-026).
      const editing = await this.doubleClick(frame, hit, local);
      if (editing) this.#typeRest();
      release(editing);
      return;
    }
    // spec: the pick lands at the press, so a drag can follow at once; a second press within
    // the double-click interval then applies the double-click rule (CANVAS-EDIT-008, -009).
    let next: string[];
    if (event.shiftKey) {
      next = picked.includes(hit.id) ? picked.filter((id) => id !== hit.id) : [...picked, hit.id];
    } else if (picked.includes(hit.id)) {
      next = picked;
      drag.onClick(() => this.pick(frame.id, [hit.id]));
    } else next = [hit.id];
    this.pick(frame.id, next);
    landed();
    if (!event.shiftKey && next.length > 0 && !this.session.viewing)
      drag.onDrag((from, e, released) => this.#drag(frame, next, from, e, hit, released));
    else drag.stop();
  }

  /** Follows a press: a click when it travels less than 3 screen px, else a drag. */
  #follow(press: PointerEvent): Follow {
    let click: (() => void) | undefined;
    let dragging: ((from: PointerEvent, e: PointerEvent) => void) | undefined;
    let moved: PointerEvent | undefined;
    let done = false;
    let released: PointerEvent | undefined;
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < DRAG_PX) return;
      moved = e;
      if (dragging) {
        stop();
        dragging(press, e);
      }
    };
    const up = (e: PointerEvent) => {
      stop();
      released = e;
      if (!moved) click?.();
    };
    const stop = () => {
      done = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return {
      stop,
      onClick: (run: () => void) => {
        click = run;
        // Released before the hit was answered: the click has happened.
        if (released && !moved) run();
      },
      onDrag: (run: (from: PointerEvent, e: PointerEvent, released?: PointerEvent) => void) => {
        dragging = run;
        if (moved && !done) {
          stop();
          run(press, moved);
        } else if (moved && released) run(press, moved, released);
      },
    };
  }

  /**
   * Double-click (CANVAS-EDIT-009): enter a group, edit a path, crop, or edit text. Resolves
   * whether text editing started.
   */
  async doubleClick(frame: FrameEntry, hit: HitInfo, local?: Point): Promise<boolean> {
    const bus = this.bus(frame.id);
    let drawing: string | undefined;
    try {
      drawing = this.session.canvas
        .element(frame.id, hit.id)
        .attributes.find((a) => a.name === 'data-uo-drawing')?.value;
    } catch {
      return false;
    }
    if (hit.locked || this.session.viewing) return false;
    if (drawing === 'group') {
      // spec: the runtime's `enter` already answered one level in, and the pick is it; a text
      // under the point is edited at once, however deep (CANVAS-EDIT-009).
      return local ? this.#editTyped(frame.id, { ...local, selectAll: true }) : false;
    }
    const [path, image] = await Promise.all([
      bus.request('uo:path', { element: hit.id }),
      bus.request('uo:image', { element: hit.id }),
    ]);
    if (path) {
      this.set({ tool: { kind: 'path', frame: frame.id, element: hit.id } });
      return false;
    }
    if (image && (hit.tag === 'img' || !hit.text.trim())) {
      this.set({ tool: { kind: 'crop', frame: frame.id, element: hit.id } });
      return false;
    }
    return this.#editTyped(frame.id, { ...local, selectAll: true });
  }

  /**
   * The marquee from a frame's empty part (CANVAS-STAGE-011): picks the frame's own layers (the
   * body's children) it meets, after `base` (⇧). Escape or a lost pointer puts back what was
   * chosen before the press. `released`: let go before the press was answered.
   */
  #marquee(
    frame: FrameEntry,
    from: PointerEvent,
    first: PointerEvent,
    base: readonly string[],
    before: { selection: readonly string[]; picked: Picked | null },
    released?: PointerEvent,
  ): void {
    const session = this.session;
    const stage = this.stage;
    const start = designAt(stage, from);
    const roots = layersOf(session.canvas, frame.id)
      .filter((l) => !l.hidden && !l.locked)
      .map((l) => l.id);
    let rects: readonly Located[] | null = null;
    let last = released ?? first;
    let ended = released !== undefined;
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const box = boxOf(start, designAt(stage, last));
      if (!ended) stage.setOverlay({ marquee: box });
      if (!rects) return;
      // The marquee in the frame's own pixels (a turned frame: the box around its corners).
      const corners = [
        { x: box.x, y: box.y },
        { x: box.x + box.width, y: box.y },
        { x: box.x, y: box.y + box.height },
        { x: box.x + box.width, y: box.y + box.height },
      ].map((p) => toLocal(frame, p));
      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      const local = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
      const met = rects.flatMap((l) => (l.rect && meets(l.rect, local) ? [l.id] : []));
      const next = [...base, ...met.filter((id) => !base.includes(id))];
      const now = session.view.picked;
      if (
        now?.frame === frame.id &&
        now.elements.length === next.length &&
        now.elements.every((id, i) => id === next[i])
      )
        return;
      if (next.length > 0) this.pick(frame.id, next);
      else session.select([]);
    };
    void this.bus(frame.id)
      .request('uo:locate', { elements: roots })
      .then((located) => {
        rects = located ?? [];
        update();
      });
    if (released) return;
    follow(from.pointerId, {
      move: (m) => {
        last = m;
        update();
      },
      up: (u) => {
        last = u;
        ended = true;
        stage.setOverlay({ marquee: undefined });
        update();
      },
      cancel: () => {
        cancelled = true;
        stage.setOverlay({ marquee: undefined });
        session.select([...before.selection]);
        if (before.picked) session.pick(before.picked);
      },
    });
    update();
  }

  // Drags (CANVAS-EDIT-024).

  #drag(
    frame: FrameEntry,
    ids: string[],
    from: PointerEvent,
    first: PointerEvent,
    hit: HitInfo,
    released?: PointerEvent,
  ): void {
    const session = this.session;
    const bus = this.bus(frame.id);
    const tree = (id: string) => this.ancestors(frame.id, id);
    // A press picks and drags at once, before the pick's boxes are located: the pressed
    // element's rect comes with its hit.
    const rectOf = (id: string): Rect | undefined =>
      this.#state.boxes.get(id)?.rect ?? (id === hit.id ? hit.rect : undefined);
    // Locked layers stay where they are; the rest of the pick moves (followers, CANVAS-EDIT-021).
    if (isLocked(session.canvas, frame.id, hit.id)) return;
    const moving = outermostIds(ids, tree).filter(
      (id) => rectOf(id) !== undefined && !isLocked(session.canvas, frame.id, id),
    );
    if (moving.length === 0) return;
    const starts = new Map(moving.map((id) => [id, rectOf(id)]));
    const gesture = nextGesture();
    const zoom = session.view.camera.zoom;
    let drop: Drop | null = null;
    let last = first;
    let inflight: Promise<void> | null = null;
    let ended = false;
    // The drag in the frame's own axes: a turned frame's turn comes off first.
    const turn = (-(frame.rotation || 0) * Math.PI) / 180;
    const targets = (e: PointerEvent): StyleTarget[] => {
      const mx = (e.clientX - from.clientX) / zoom;
      const my = (e.clientY - from.clientY) / zoom;
      let dx = mx * Math.cos(turn) - my * Math.sin(turn);
      let dy = mx * Math.sin(turn) + my * Math.cos(turn);
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      // Ctrl snaps the moved boxes' edges and centres to ruler guides (CANVAS-EDIT-024).
      const rects = [...starts.values()].filter((r): r is Rect => r !== undefined);
      if (e.ctrlKey && rects.length > 0 && !frame.rotation) {
        const x0 = Math.min(...rects.map((r) => r.x)) + frame.x + dx;
        const y0 = Math.min(...rects.map((r) => r.y)) + frame.y + dy;
        const x1 = Math.max(...rects.map((r) => r.x + r.width)) + frame.x + dx;
        const y1 = Math.max(...rects.map((r) => r.y + r.height)) + frame.y + dy;
        const guides = guideTargets(this.stage);
        const sx = snapAxis([x0, (x0 + x1) / 2, x1], guides, 'x', zoom, { from: y0, to: y1 });
        const sy = snapAxis([y0, (y0 + y1) / 2, y1], guides, 'y', zoom, { from: x0, to: x1 });
        if (sx) dx += sx.offset;
        if (sy) dy += sy.offset;
        const lines = [sx?.line, sy?.line].filter((l) => l !== undefined);
        this.stage.setOverlay({ lines: lines.length > 0 ? lines : undefined });
      } else if (this.stage.overlay.lines !== undefined) {
        this.stage.setOverlay({ lines: undefined });
      }
      return moving.map((id) => {
        const r = starts.get(id);
        const geometry: GeometryEdit = {
          kind: 'move',
          x: Math.round((r?.x ?? 0) + dx),
          y: Math.round((r?.y ?? 0) + dy),
        };
        return { element: id, geometry };
      });
    };
    const onPage = (e: PointerEvent): Point => {
      const stageEl = this.stage.rect();
      const cam = session.view.camera;
      return {
        x: (e.clientX - (stageEl?.left ?? 0) - cam.x) / cam.zoom,
        y: (e.clientY - (stageEl?.top ?? 0) - cam.y) / cam.zoom,
      };
    };
    const pointer = (e: PointerEvent) => toLocal(frame, onPage(e));
    const step = async () => {
      if (inflight || ended) return;
      const e = last;
      const locateIds = [...(this.picked?.elements ?? moving)];
      const got: { answer: Reply<'uo:drag-step'> | null } = { answer: null };
      inflight = (async () => {
        got.answer = await bus.request('uo:drag-step', {
          gesture,
          targets: targets(e),
          elements: moving,
          ...pointer(e),
          locate: locateIds,
        });
      })();
      await inflight;
      inflight = null;
      if (ended) return;
      const answer = got.answer;
      const moveAnswer = answer?.move;
      drop = moveAnswer && 'drop' in moveAnswer ? moveAnswer.drop : null;
      this.set({
        drop: drop ? { frame: frame.id, container: drop.container, line: drop.line } : null,
      });
      if (answer?.located) this.#applyLocated(answer.located);
      if (last !== e) void step();
    };
    const move = (e: PointerEvent) => {
      last = e;
      void step();
    };
    const finish = async (commit: boolean, e: PointerEvent | null) => {
      ended = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
      if (inflight) await inflight;
      this.set({ drop: null });
      this.stage.setOverlay({ lines: undefined });
      if (!commit) {
        await bus.request('uo:style', { gesture, phase: 'cancel', targets: [] });
        void this.locate();
        return;
      }
      const copy = e?.altKey === true;
      // Out of the frame (CANVAS-EDIT-024): onto another frame's layer, or the bare page.
      const at = onPage(last);
      if (!copy && !frame.standalone && !onFrame(frame, at)) {
        const located = await bus.request('uo:locate', { elements: moving });
        await bus.request('uo:style', { gesture, phase: 'cancel', targets: [] });
        await this.#outOfFrame(frame, moving, at, located ?? []);
        void this.locate();
        return;
      }
      const reply = drop
        ? null
        : await bus.request('uo:style', { gesture, phase: 'commit', targets: targets(last) });
      if (drop) await bus.request('uo:style', { gesture, phase: 'cancel', targets: [] });
      const ops: FrameOp[] = drop ? this.#dropOps(frame.id, moving, drop) : (reply?.ops ?? []);
      if (ops.length === 0) return;
      if (copy) {
        // Option-drag (CANVAS-EDIT-024): the copies move and the originals stay.
        const order = this.#newIndexes(frame.id, moving);
        const batch: Op[] = [
          { type: 'duplicateElements', frame: frame.id, elements: moving, renameIds: 'all' },
          ...ops.map((op) => onNew(op, order)),
        ];
        const applied = this.applyLive(frame.id, batch);
        const added = applied?.changes.find((c) => c.frame === frame.id)?.elements?.added ?? [];
        const roots = [...order.values()].map((n) => added[n]).filter((id): id is string => !!id);
        if (roots.length > 0) this.pick(frame.id, roots);
        return;
      }
      this.applyLive(frame.id, ops);
    };
    const up = (e: PointerEvent) => void finish(true, e);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      void finish(false, null);
    };
    if (released) {
      // Let go before the press was answered: the whole drag lands at once.
      last = released;
      void step().then(() => finish(true, released));
      return;
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true);
    void step();
  }

  /** Dragged elements let go outside their frame: into the frame under them, or onto the page. */
  async #outOfFrame(
    frame: FrameEntry,
    moving: readonly string[],
    at: Point,
    located: readonly Located[],
  ): Promise<void> {
    const session = this.session;
    const other = frameAt(session, at, { standalone: false });
    if (other && other.id !== frame.id) {
      const local = toLocal(other, at);
      const hit = await this.bus(other.id).request('uo:hit', {
        ...local,
        mode: 'move',
        picked: [],
      });
      const container = hit
        ? this.#containerOf(other.id, hit.id)
        : bodyOf(session.canvas, other.id);
      if (container)
        await dropRows(
          session,
          frame.id,
          moving,
          { frame: other.id, element: container, place: 'last' },
          located.flatMap((l) =>
            l.rect
              ? [
                  {
                    element: l.id,
                    box: { ...l.rect, x: frame.x + l.rect.x, y: frame.y + l.rect.y },
                  },
                ]
              : [],
          ),
        );
      return;
    }
    if (other) return;
    const elements = moving.flatMap((element) => {
      const rect = located.find((l) => l.id === element)?.rect;
      return rect ? [{ element, box: { ...rect, x: frame.x + rect.x, y: frame.y + rect.y } }] : [];
    });
    await rowsOntoPage(session, frame.id, moving, elements);
  }

  /** The nearest container (CANVAS-EDIT-024) at or above an element; the body when none. */
  #containerOf(frame: string, id: string): string | undefined {
    const canvas = this.session.canvas;
    for (const at of [id, ...this.ancestors(frame, id)]) {
      try {
        const e = canvas.element(frame, at);
        if (!e.locked && CONTAINER_TAGS.has(e.tag)) return at;
      } catch {
        /* Gone. */
      }
    }
    return bodyOf(canvas, frame);
  }

  /** The created index of each element's copy in a `duplicateElements` batch (tree order). */
  #newIndexes(frame: string, ids: readonly string[]): Map<string, number> {
    const tree = this.session.canvas.elementTree(frame);
    const order = new Map(tree.map((e, i) => [e.id, i]));
    const sorted = ids.toSorted((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const sizes = new Map<string, number>();
    for (const id of sorted) {
      const start = order.get(id) ?? 0;
      const depth = tree[start]?.depth ?? 0;
      let n = 1;
      while (tree[start + n] && (tree[start + n]?.depth ?? 0) > depth) n++;
      sizes.set(id, n);
    }
    const out = new Map<string, number>();
    let at = 0;
    for (const id of sorted) {
      out.set(id, at);
      at += sizes.get(id) ?? 1;
    }
    return out;
  }

  /** A drop's batch: the move, then each element's placement. */
  #dropOps(frame: string, ids: readonly string[], drop: Drop): FrameOp[] {
    const ops: FrameOp[] = [
      { type: 'moveElements', frame, elements: [...ids], to: drop.to } as ElementOp,
    ];
    for (const p of drop.placements) {
      if (Object.keys(p.styles).length === 0) continue;
      ops.push({
        type: 'setStyle',
        frame,
        element: p.element,
        styles: p.styles,
        ...(p.important && p.important.length > 0 && { important: p.important }),
      });
    }
    return ops;
  }

  // Grips (CANVAS-EDIT-022).

  /** Runs a geometry gesture on the picked elements: begin, previews, then commit or cancel. */
  geometryGesture(frame: string, elements: readonly string[]) {
    const bus = this.bus(frame);
    const gesture = nextGesture();
    let pending: Promise<unknown> = Promise.resolve();
    let latest: GeometryEdit | null = null;
    return {
      preview: (edit: GeometryEdit) => {
        latest = edit;
        pending = pending.then(() =>
          latest === edit
            ? bus.request('uo:geometry', {
                gesture,
                phase: 'preview',
                edit,
                elements: [...elements],
              })
            : null,
        );
        void pending.then(() => this.locate());
      },
      end: async (commit: boolean) => {
        await pending;
        if (!commit || !latest) {
          await bus.request('uo:geometry', {
            gesture,
            phase: 'cancel',
            edit: { kind: 'nudge', dx: 0, dy: 0 },
            elements: [],
          });
          void this.locate();
          return;
        }
        const reply = await bus.request('uo:geometry', {
          gesture,
          phase: 'commit',
          edit: latest,
          elements: [...elements],
        });
        this.applyLive(frame, reply?.ops ?? []);
      },
    };
  }

  /** A geometry edit applied at once (align, flip, typed X), one batch. */
  async geometry(edit: GeometryEdit, join?: string): Promise<void> {
    const picked = this.picked;
    if (!picked) return;
    const reply = await this.bus(picked.frame).request('uo:geometry', {
      gesture: nextGesture(),
      phase: 'apply',
      edit,
      elements: [...picked.elements],
    });
    this.applyLive(picked.frame, reply?.ops ?? [], join === undefined ? {} : { join });
  }

  /** Listens for what may change the picked elements' computed values: batches, loads, text. */
  onLayout(listener: () => void): () => void {
    this.#layout.add(listener);
    return () => this.#layout.delete(listener);
  }

  #laidOut(): void {
    for (const listener of this.#layout) listener();
  }

  /** A style gesture on the picked elements: previews, then one batch or the old bytes back. */
  styleGesture(frame: string) {
    const bus = this.bus(frame);
    const gesture = nextGesture();
    let pending: Promise<unknown> = Promise.resolve();
    let latest: StyleTarget[] | null = null;
    return {
      preview: (targets: StyleTarget[]) => {
        latest = targets;
        pending = pending.then(() =>
          latest === targets
            ? bus.request('uo:style', { gesture, phase: 'preview', targets })
            : null,
        );
        void pending.then(() => this.locate());
      },
      end: async (commit: boolean, join?: string) => {
        await pending;
        if (!commit || !latest) {
          await bus.request('uo:style', { gesture, phase: 'cancel', targets: [] });
          void this.locate();
          return;
        }
        const reply = await bus.request('uo:style', { gesture, phase: 'commit', targets: latest });
        this.applyLive(frame, reply?.ops ?? [], join === undefined ? {} : { join });
      },
    };
  }

  /**
   * One scrub at a time (a field's label dragged): each `move` previews, `end` stores one batch
   * and `cancel` puts the old bytes back (CANVAS-EDIT-011, -019).
   */
  scrubStyle(phase: 'move' | 'end' | 'cancel', targets: StyleTarget[]): void {
    const picked = this.picked;
    if (!picked) return;
    if (phase === 'move') {
      if (this.#scrub?.kind !== 'style') {
        const g = this.styleGesture(picked.frame);
        this.#scrub = { kind: 'style', end: (commit) => g.end(commit) };
        this.#scrubPreview = (t) => g.preview(t as StyleTarget[]);
      }
      this.#scrubPreview?.(targets);
      return;
    }
    if (phase === 'end') this.#scrubPreview?.(targets);
    const scrub = this.#scrub;
    this.#scrub = null;
    this.#scrubPreview = null;
    void scrub?.end(phase === 'end');
  }

  /** Whether a scrub or a colour preview is under way. */
  get scrubbing(): boolean {
    return this.#scrub !== null;
  }

  /** A scrub of a geometry edit (X, Y, rotation): as `scrubStyle`. */
  scrubGeometry(phase: 'move' | 'end' | 'cancel', edit: GeometryEdit): void {
    const picked = this.picked;
    if (!picked) return;
    if (phase === 'move') {
      if (this.#scrub?.kind !== 'geometry') {
        const g = this.geometryGesture(picked.frame, picked.elements);
        this.#scrub = { kind: 'geometry', end: (commit) => g.end(commit) };
        this.#scrubPreview = (e) => g.preview(e as GeometryEdit);
      }
      this.#scrubPreview?.(edit);
      return;
    }
    if (phase === 'end') this.#scrubPreview?.(edit);
    const scrub = this.#scrub;
    this.#scrub = null;
    this.#scrubPreview = null;
    void scrub?.end(phase === 'end');
  }

  #scrubPreview: ((value: StyleTarget[] | GeometryEdit) => void) | null = null;

  /** A geometry edit on some elements, live, returning its operations without storing them. */
  async geometryOps(frame: string, edit: GeometryEdit, elements: readonly string[]) {
    const reply = await this.bus(frame).request('uo:geometry', {
      gesture: nextGesture(),
      phase: 'apply',
      edit,
      elements: [...elements],
    });
    return reply?.ops ?? [];
  }

  /** Styles written live on targets (rescue included), returning the operations unapplied. */
  async styleOps(frame: string, targets: StyleTarget[]): Promise<FrameOp[]> {
    if (targets.length === 0) return [];
    const reply = await this.bus(frame).request('uo:style', {
      gesture: nextGesture(),
      phase: 'apply',
      targets,
    });
    return reply?.ops ?? [];
  }

  /** Styles applied at once to targets (rescue included), one batch. */
  async style(targets: StyleTarget[], join?: string): Promise<void> {
    const picked = this.picked;
    if (!picked || targets.length === 0) return;
    const reply = await this.bus(picked.frame).request('uo:style', {
      gesture: nextGesture(),
      phase: 'apply',
      targets,
    });
    this.applyLive(picked.frame, reply?.ops ?? [], join === undefined ? {} : { join });
  }

  // Text editing (CANVAS-EDIT-026).

  /**
   * `editText` with the key presses held so far typed in once it starts (CANVAS-EDIT-026); when
   * it does not start they stay held, to run as keys.
   */
  async #editTyped(
    frame: string,
    request: { element?: string; x?: number; y?: number; selectAll: boolean },
  ): Promise<boolean> {
    const hold = this.#held;
    const from = hold?.taken ?? 0;
    const to = hold?.events.length ?? 0;
    const text = typedText(hold?.events.slice(from, to) ?? []);
    if (hold) hold.taken = to;
    const started = await this.editText(frame, { ...request, ...(text && { text }) });
    if (!started && hold) hold.taken = from;
    return started;
  }

  /** Types the key presses held since `#editTyped` into the text being edited. */
  #typeRest(): void {
    const hold = this.#held;
    const editing = this.#state.editing;
    if (!hold || !editing) return;
    const text = typedText(hold.events.slice(hold.taken));
    hold.taken = hold.events.length;
    const typed = text
      ? this.bus(editing.frame).request('uo:edit', {
          element: editing.element,
          selectAll: false,
          text,
        })
      : Promise.resolve(null);
    // An Escape pressed before the editor had the keyboard still ends the editing, once the
    // text typed before it is in.
    if (hold.events.some((e) => e.type === 'keydown' && e.key === 'Escape'))
      void typed.then(() => this.endText());
  }

  async editText(
    frame: string,
    request: { element?: string; x?: number; y?: number; selectAll: boolean; text?: string },
  ): Promise<boolean> {
    if (this.session.viewing) return false;
    const reply = await this.bus(frame).request('uo:edit', request);
    if (!reply) return false;
    this.set({ editing: { frame, element: reply.element }, hover: null });
    this.pick(frame, [reply.element]);
    const el = this.#frameElement(frame);
    el?.setAttribute('data-uo-editing', '');
    el?.querySelector('iframe')?.focus();
    return true;
  }

  async endText(): Promise<void> {
    const editing = this.#state.editing;
    if (!editing) return;
    await this.bus(editing.frame).request('uo:edit-end', {});
    this.#ended(editing.frame, null);
  }

  #frameElement(frame: string): HTMLElement | null {
    return (
      this.stage.element?.querySelector<HTMLElement>(
        `.cv-frame[data-frame="${CSS.escape(frame)}"]`,
      ) ?? null
    );
  }

  #ended(frame: string, m: Events['uo:edit-ended'] | null): void {
    if (this.#state.editing?.frame !== frame) return;
    this.#frameElement(frame)?.removeAttribute('data-uo-editing');
    this.set({ editing: null, text: null });
    this.stage.element?.focus({ preventScroll: true });
    void this.locate();
    if (!m || m.x === undefined || m.y === undefined) return;
    const entry = this.frame(frame);
    if (!entry) return;
    const local = { x: m.x, y: m.y };
    if (m.reason === 'context') this.#onContext?.(entry, local);
    else if (m.reason === 'outside') void this.#pickAt(entry, local);
  }

  async #pickAt(frame: FrameEntry, local: Point): Promise<void> {
    const hit = await this.bus(frame.id).request('uo:hit', {
      ...local,
      mode: 'click',
      picked: [],
    });
    if (hit) this.pick(frame.id, [hit.id]);
    else this.session.pick(null);
  }

  #textState(frame: string, m: Events['uo:text-state']): void {
    const editing = this.#state.editing;
    if (!editing) {
      // Editing another part started (the Text tool's `uo:edit`): the editor follows it.
      this.set({ editing: { frame, element: m.element }, text: m, hover: null });
      this.pick(frame, [m.element]);
      this.#frameElement(frame)?.setAttribute('data-uo-editing', '');
      return;
    }
    if (editing.frame !== frame) return;
    if (m.element !== editing.element) {
      this.set({ editing: { frame, element: m.element }, text: m });
      this.pick(frame, [m.element]);
    } else this.set({ text: m });
  }

  #onContext: ((frame: FrameEntry, local: Point) => void) | undefined;

  /** Sets what opens the element context menu at a frame-local point; returns its removal. */
  setContextHandler(handler: (frame: FrameEntry, local: Point) => void): () => void {
    this.#onContext = handler;
    return () => {
      if (this.#onContext === handler) this.#onContext = undefined;
    };
  }
}
