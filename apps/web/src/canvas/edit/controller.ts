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
import { onFrame } from '../stage/geometry.ts';
import { bodyOf, isLocked } from './model.ts';
import { followLink } from './follow.ts';
import { guideTargets, snapAxis } from './snap.ts';
import { CONTAINER_TAGS, dropRows, rowsOntoPage } from './transfer.ts';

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

const controllers = new WeakMap<CanvasSession, EditController>();

export function editOf(session: CanvasSession): EditController {
  let controller = controllers.get(session);
  if (!controller) controllers.set(session, (controller = new EditController(session)));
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

/** The outermost of some ids, given each one's ancestors. */
export function outermostIds(
  ids: readonly string[],
  ancestors: (id: string) => string[],
): string[] {
  const set = new Set(ids);
  return ids.filter((id) => !ancestors(id).some((a) => set.has(a)));
}

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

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
  #locating = 0;
  #layout = new Set<() => void>();
  #scrub: { end: (commit: boolean) => Promise<void>; kind: 'style' | 'geometry' } | null = null;

  constructor(session: CanvasSession) {
    this.session = session;
    this.host = frameHost(session);
    this.stage = stageOf(session);
    this.stage.framePress = (press) => this.#press(press.frame, press.point, press.event);
    this.stage.pickedBox = () => this.pickedBox();
    let picked = session.view.picked;
    let page = session.view.page;
    session.subscribe(() => {
      const view = session.view;
      if (view.picked !== picked || view.page !== page) {
        const before = picked;
        picked = view.picked;
        page = view.page;
        this.#pickChanged(before);
      }
    });
    // Undo and redo end text editing first, so the reverted text is not typed back over.
    session.addSettler(() => this.endText());
    session.onApplied(() => {
      this.#prune();
      requestAnimationFrame(() => {
        void this.locate();
        this.#laidOut();
      });
    });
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
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getState = (): EditState => this.#state;

  // Frames.

  frame(id: string): FrameEntry | undefined {
    try {
      return this.session.canvas.frame(id);
    } catch {
      return undefined;
    }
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
    if (!this.#wired.has(bus)) {
      this.#wired.add(bus);
      bus.on('uo:key', (m) => this.#key(frame, m));
      bus.on('uo:esc', () => {
        if (!this.#state.editing) actions.run('edit.selectNone', this.#cx('key'));
      });
      bus.on('uo:edit-ended', (m) => this.#ended(frame, m));
      bus.on('uo:wheel', (m) => this.#wheel(frame, m));
      bus.on('uo:follow', (m) => void followLink(this.session, frame, m.href));
      bus.on('uo:text-state', (m) => {
        this.#textState(frame, m);
        this.#laidOut();
      });
      bus.on('uo:frame-updated', () => {
        if (this.session.view.picked?.frame !== frame) return;
        void this.locate();
        this.#laidOut();
      });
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
    const canvas = this.session.canvas;
    let alive: string[];
    try {
      const ids = new Set(canvas.elementTree(picked.frame).map((e) => e.id));
      alive = picked.elements.filter((id) => ids.has(id));
    } catch {
      this.session.pick(null);
      return;
    }
    if (alive.length !== picked.elements.length) this.pick(picked.frame, alive);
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
    const boxes = new Map<string, Located>();
    for (const l of located) if (l.rect) boxes.set(l.id, l);
    this.set({ boxes });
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

  /** Hovering inside the selected frame outlines the element under the pointer. */
  async hoverAt(frame: FrameEntry | undefined, p: Point): Promise<void> {
    if (!frame || !this.#owns(frame.id) || this.#state.editing) {
      if (this.#state.hover) this.set({ hover: null });
      return;
    }
    const local = toLocal(frame, p);
    const hit = await this.bus(frame.id).request('uo:hit', {
      ...local,
      mode: 'hover',
      picked: [...(this.picked?.elements ?? [])],
    });
    const picked = this.picked?.elements ?? [];
    const hover = hit && !picked.includes(hit.id) ? { frame: frame.id, rect: hit.rect } : null;
    const was = this.#state.hover;
    if (
      hover?.rect.x !== was?.rect.x ||
      hover?.rect.y !== was?.rect.y ||
      hover?.rect.width !== was?.rect.width ||
      hover?.frame !== was?.frame
    )
      this.set({ hover });
  }

  /** Whether presses on a frame are the editor's: it is the one selected, or holds the pick. */
  #owns(frame: string): boolean {
    const view = this.session.view;
    return (
      view.picked?.frame === frame || (view.selection.length === 1 && view.selection[0] === frame)
    );
  }

  #press(frame: FrameEntry, point: Point, event: PointerEvent): boolean {
    if (!this.#owns(frame.id) || this.session.view.tool !== 'select') return false;
    if (event.button !== 0) return true;
    event.preventDefault();
    this.stage.element?.focus({ preventScroll: true });
    const local = toLocal(frame, point);
    const last = this.#lastPress;
    const double =
      last !== null &&
      last.frame === frame.id &&
      event.timeStamp - last.at < DOUBLE_MS &&
      Math.hypot(last.x - local.x, last.y - local.y) < 4;
    this.#lastPress = double ? null : { at: event.timeStamp, ...local, frame: frame.id };
    // The pointer is followed from the press; the hit waits for the press before it, so a
    // quick Shift+click adds to the pick the first click made.
    const drag = this.#follow(event);
    const before = this.#pressing;
    let landed: () => void = nothing;
    this.#pressing = new Promise<void>((resolve) => {
      landed = resolve;
    });
    void before
      .then(() => this.#pressAt(frame, local, event, double, drag, landed))
      .catch(() => undefined)
      .finally(landed);
    return true;
  }

  async #pressAt(
    frame: FrameEntry,
    local: Point,
    event: PointerEvent,
    double: boolean,
    drag: Follow,
    landed: () => void,
  ) {
    const picked = this.picked?.frame === frame.id ? [...this.picked.elements] : [];
    // Cmd+click on a link follows it (CANVAS-EDIT-006).
    if ((IS_MAC ? event.metaKey : event.ctrlKey) && !event.shiftKey && !double) {
      const over = await this.bus(frame.id).request('uo:hit', { ...local, mode: 'hover', picked });
      if (over?.href && followLink(this.session, frame.id, over.href)) {
        drag.stop();
        return;
      }
    }
    const hit = await this.bus(frame.id).request('uo:hit', {
      ...local,
      mode: 'click',
      picked,
      ...(double && { enter: true }),
    });
    if (!hit) {
      drag.stop();
      if (!event.shiftKey) this.session.pick(null);
      return;
    }
    if (double) {
      drag.stop();
      this.pick(frame.id, [hit.id]);
      landed();
      await this.doubleClick(frame, hit, local);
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

  /** Double-click (CANVAS-EDIT-009): enter a group, edit a path, crop, or edit text. */
  async doubleClick(frame: FrameEntry, hit: HitInfo, local?: Point): Promise<void> {
    const bus = this.bus(frame.id);
    let drawing: string | undefined;
    try {
      drawing = this.session.canvas
        .element(frame.id, hit.id)
        .attributes.find((a) => a.name === 'data-uo-drawing')?.value;
    } catch {
      return;
    }
    if (drawing === 'group') {
      // The runtime's `enter` already answered one level in; the pick is it.
      return;
    }
    if (hit.locked || this.session.viewing) return;
    const path = await bus.request('uo:path', { element: hit.id });
    if (path) {
      this.set({ tool: { kind: 'path', frame: frame.id, element: hit.id } });
      return;
    }
    const image = await bus.request('uo:image', { element: hit.id });
    if (image && (hit.tag === 'img' || !hit.text.trim())) {
      this.set({ tool: { kind: 'crop', frame: frame.id, element: hit.id } });
      return;
    }
    await this.editText(frame.id, { ...local, selectAll: true });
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
      } else this.stage.setOverlay({ lines: undefined });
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
      const stageEl = this.stage.element?.getBoundingClientRect();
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
      const got: { answer: Reply<'uo:move-target'> | null } = { answer: null };
      inflight = (async () => {
        await bus.request('uo:style', { gesture, phase: 'preview', targets: targets(e) });
        got.answer = await bus.request('uo:move-target', { elements: moving, ...pointer(e) });
      })();
      await inflight;
      inflight = null;
      if (ended) return;
      const answer = got.answer;
      drop = answer && 'drop' in answer ? answer.drop : null;
      this.set({
        drop: drop ? { frame: frame.id, container: drop.container, line: drop.line } : null,
      });
      void this.locate();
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

  async editText(
    frame: string,
    request: { element?: string; x?: number; y?: number; selectAll: boolean },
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
