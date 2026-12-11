// Element commands (CANVAS-EDIT-008, -023, -031, -037, -038, -040, -041, -043, -044): one
// registry entry each, so the keys, the menubar, the context menu and the search box share them.
// Each runs only with elements picked; the stage's frame commands on the same keys stand aside.
import type { Op } from '@usual-office/core/canvas';

import { showToast } from '../../editor/toast.tsx';
import { actions, type ActionContext, type CanvasAction, type ContextItem } from '../actions.ts';
import type { FormatCommand, StyleTarget } from '../runtime/protocol.ts';
import { preferencesOf } from '../../host.tsx';
import { definePreference } from '../../preferences.ts';
import type { CanvasSession } from '../session.ts';
import {
  distribute,
  pack,
  roundToPixel,
  tidy,
  type DistributeKind,
  type Moved,
  type Placed,
} from '../stage/arrange.ts';
import { idRules, predictRenames, stylesOf } from './carry.ts';
import { openLink } from './LinkDialog.tsx';
import { carriedOps, htmlIds } from './clipboard.ts';
import { editOf, outermostIds } from './controller.ts';
import { toggleAll } from './layers.ts';
import { attributeOf, indexLayers, isLocked, layersOf, treeOrder } from './model.ts';

type Picked = { frame: string; elements: readonly string[]; primary: string };

function pickedOf(cx: ActionContext): Picked | null {
  const picked = cx.session.view.picked;
  const primary = picked?.elements.at(-1);
  return picked && primary ? { frame: picked.frame, elements: picked.elements, primary } : null;
}

const some = (cx: ActionContext) => pickedOf(cx) !== null;
const notEditing = (cx: ActionContext) => editOf(cx.session).state.editing === null;
const ready = (cx: ActionContext) => some(cx) && notEditing(cx);
const noPick = (cx: ActionContext) => !some(cx);

function unlocked(session: CanvasSession, p: Picked): string[] {
  return p.elements.filter((id) => !isLocked(session.canvas, p.frame, id));
}

function anyLocked(session: CanvasSession, p: Picked): boolean {
  return p.elements.some((id) => isLocked(session.canvas, p.frame, id));
}

function outer(session: CanvasSession, p: Picked): string[] {
  const edit = editOf(session);
  return treeOrder(
    session.canvas,
    p.frame,
    outermostIds(p.elements, (id) => edit.ancestors(p.frame, id)),
  );
}

// Walking the layers (CANVAS-EDIT-008).

function walk(cx: ActionContext, to: 'child' | 'parent' | 'next' | 'previous'): void {
  const session = cx.session;
  const view = session.view;
  const p = pickedOf(cx);
  const frame = p?.frame ?? (view.selection.length === 1 ? view.selection[0] : undefined);
  if (!frame) return;
  const layers = layersOf(session.canvas, frame);
  const index = indexLayers(layers);
  const edit = editOf(session);
  // In the Layers order, front first (CANVAS-EDIT-041): the last child is the first row.
  if (!p) {
    const top = layers.at(-1);
    if (to === 'child' && top) edit.pick(frame, [top.id]);
    return;
  }
  const at = index.get(p.primary);
  if (!at) return;
  if (to === 'child') {
    const first = at.layer.children.at(-1);
    if (first) edit.pick(frame, [first.id]);
  } else if (to === 'parent') {
    if (at.parent) edit.pick(frame, [at.parent.id]);
    else session.pick(null);
  } else {
    const rows = at.siblings.toReversed();
    const i = rows.findIndex((l) => l.id === p.primary);
    const n = rows.length;
    const next = rows[(i + (to === 'next' ? 1 : -1) + n) % n];
    if (next) edit.pick(frame, [next.id]);
  }
}

/** Select All and Select Inverse among the children of each picked layer's parent. */
function selectSiblings(cx: ActionContext, inverse: boolean): void {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const index = indexLayers(layersOf(session.canvas, p.frame));
  const free: string[] = [];
  for (const id of p.elements) {
    for (const l of index.get(id)?.siblings ?? [])
      if (!l.locked && !free.includes(l.id)) free.push(l.id);
  }
  if (free.length === 0) return;
  const edit = editOf(session);
  if (inverse) {
    const others = free.filter((id) => !p.elements.includes(id));
    if (others.length === 0) session.pick(null);
    else edit.pick(p.frame, others);
    return;
  }
  // The primary stays primary: last.
  edit.pick(p.frame, [...free.filter((id) => id !== p.primary), p.primary]);
}

function selectMatching(cx: ActionContext): void {
  const p = pickedOf(cx);
  if (!p) return;
  const canvas = cx.session.canvas;
  const classes = (id: string) =>
    (attributeOf(canvas, p.frame, id, 'class') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .toSorted()
      .join(' ');
  const tagOf = (id: string) => {
    try {
      return canvas.element(p.frame, id).tag;
    } catch {
      return '';
    }
  };
  const tag = tagOf(p.primary);
  const cls = classes(p.primary);
  const matches = canvas
    .elementTree(p.frame)
    .filter((e) => e.tag === tag && !e.locked && classes(e.id) === cls)
    .map((e) => e.id);
  if (matches.length < 2) return;
  editOf(cx.session).pick(p.frame, [...matches.filter((id) => id !== p.primary), p.primary]);
}

// Structure (CANVAS-EDIT-037).

function deletePicked(cx: ActionContext): void {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  if (anyLocked(session, p)) return;
  const ids = outer(session, p);
  const frame = session.canvas.frame(p.frame);
  const layers = layersOf(session.canvas, p.frame);
  if (frame.standalone && layers.length === 1 && ids.includes(layers[0]?.id ?? '')) {
    session.apply({ type: 'deleteFrame', frame: p.frame });
    return;
  }
  session.apply({ type: 'removeElements', frame: p.frame, elements: ids });
}

/**
 * The last duplicate's copies and the bounds their originals had, for Figma's repeat: Cmd+D on
 * copies that were moved since gives the next copies the same offset (CANVAS-EDIT-037).
 */
type Repeat = { frame: string; copies: readonly string[]; from: Box };
// By session: each editor's canvas tab has its own. Kept across hot updates of this module
// (dev), so a Cmd+D after one still repeats.
const repeats: WeakMap<CanvasSession, Repeat> = ((globalThis as Record<symbol, unknown>)[
  Symbol.for('uo.canvas.duplicateRepeats')
] ??= new WeakMap()) as WeakMap<CanvasSession, Repeat>;
// Shared by every editor on the page: it only makes each duplicate's key unique.
let duplicates = 0;

/** A move of a layer: styles that only place it. */
const PLACING = /^(left|top|right|bottom|translate|inset(-.*)?|margin(-left|-top)?)$/;
const placesOnly = (op: Op) => {
  const styles = op.type === 'setStyle' && 'styles' in op ? op.styles : null;
  return (
    !!styles && typeof styles === 'object' && Object.keys(styles).every((k) => PLACING.test(k))
  );
};

/**
 * Figma repeats the offset only when the copies were just moved: any other edit since (text,
 * styles, another layer) ends the repeat, so a later Cmd+D makes copies in place.
 */
// By session: each editor's canvas tab has its own.
const watched = new WeakSet<CanvasSession>();
function watchRepeats(session: CanvasSession): void {
  if (watched.has(session)) return;
  watched.add(session);
  session.onApplied((event) => {
    if (!repeats.has(session)) return;
    const ops = event.batches?.flat() ?? [];
    if (ops.length === 0 || !ops.every(placesOnly)) repeats.delete(session);
  });
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Each session's duplicate in flight, its repeat move included: the next waits for it. */
const duplicating = new WeakMap<object, Promise<void>>();

/**
 * Duplicates run one after another: a Cmd+D pressed while the last one's copies are still being
 * moved by the repeat would copy them where they were, and the repeat offset would be lost.
 */
function duplicatePicked(cx: ActionContext): Promise<void> {
  const run = (duplicating.get(cx.session) ?? Promise.resolve())
    .then(() => duplicateNow(cx))
    .catch(() => undefined);
  duplicating.set(cx.session, run);
  return run;
}

async function duplicateNow(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const edit = editOf(session);
  const bus = edit.bus(p.frame);
  const picked = outer(session, p).filter((id) => !isLocked(session.canvas, p.frame, id));
  if (picked.length === 0) return;
  // A move or a typed X or Y still on its way lands first, so the copies are made of the
  // elements where they are now, not where the engine last had them.
  await bus.request('uo:settle', {});
  const [located, computed] = await Promise.all([
    bus.request('uo:locate', { elements: picked }),
    bus.request('uo:computed', { elements: picked, properties: ['position'], fromTextRun: false }),
  ]);
  const ids = picked.filter((id) => !isLocked(session.canvas, p.frame, id));
  if (ids.length === 0) return;
  // Only floating layers repeat an offset: a copy in the flow is placed by its parent.
  const floats = (computed ?? []).filter(
    (c) => ids.includes(c.id) && /^(absolute|fixed)$/.test(c.values['position'] ?? ''),
  );
  const floating = floats.length === ids.length;
  const rects = (located ?? []).flatMap((l) => (ids.includes(l.id) && l.rect ? [l.rect] : []));
  const at = floating && rects.length === ids.length ? bounds(rects) : null;
  watchRepeats(session);
  const last = repeats.get(session);
  const offset =
    at && last && last.frame === p.frame && sameIds(last.copies, ids)
      ? { dx: round(at.x - last.from.x), dy: round(at.y - last.from.y) }
      : null;
  const ops: Op[] = [
    { type: 'duplicateElements', frame: p.frame, elements: ids, renameIds: 'all' },
  ];
  // The copies' carried CSS: the frame's rules naming the renamed ids (CANVAS-EDIT-039).
  const canvas = session.canvas;
  const html = ids.map((id) => canvas.elementHtml(p.frame, id, { form: 'source' })).join('');
  const source = canvas.frameHtml(p.frame, { form: 'source' });
  const { sheets } = stylesOf(source);
  const used = new Set(htmlIds(source));
  const css = idRules(sheets, predictRenames(used, htmlIds(html), 'all'));
  const block = css ? carriedOps(canvas, p.frame, '', css, 'all') : null;
  if (block) ops.push(block);
  const join = `duplicate:${++duplicates}`;
  const applied = session.apply(ops, { join });
  const added = applied?.changes.find((c) => c.frame === p.frame)?.elements?.added ?? [];
  const roots = outermostIds(added, (id) => edit.ancestors(p.frame, id));
  if (roots.length === 0) return;
  edit.pick(p.frame, roots);
  if (at) repeats.set(session, { frame: p.frame, copies: roots, from: at });
  else repeats.delete(session);
  if (!offset || (offset.dx === 0 && offset.dy === 0)) return;
  // The repeat: the copies move by the offset, a second batch in the same undo step.
  const moved = await edit.geometryOps(p.frame, { kind: 'nudge', ...offset }, roots);
  edit.applyLive(p.frame, moved, { join });
}

const round = (n: number) => Math.round(n * 100) / 100;

function restackPicked(cx: ActionContext, move: 'front' | 'forward' | 'backward' | 'back'): void {
  const p = pickedOf(cx);
  if (!p) return;
  cx.session.apply({
    type: 'reorderElements',
    frame: p.frame,
    elements: outer(cx.session, p),
    move,
  });
}

/**
 * Distribute, Tidy Up, Pack and Round to Pixel on the picked layers (CANVAS-STAGE-022, -023):
 * the frames' maths over the layers' boxes in the frame, each move a geometry edit, one batch.
 */
async function arrangePicked(
  cx: ActionContext,
  plan: (boxes: Placed[]) => Moved[],
  sizes = false,
): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const ids = outer(session, p).filter((id) => !isLocked(session.canvas, p.frame, id));
  const edit = editOf(session);
  const located = (await edit.bus(p.frame).request('uo:locate', { elements: ids })) ?? [];
  const boxes = located.flatMap((l) => (l.rect ? [{ id: l.id, ...l.rect }] : []));
  const sizable = new Set(located.filter((l) => l.sizable && l.rotation === 0).map((l) => l.id));
  const ops: Op[] = [];
  for (const m of plan(boxes)) {
    ops.push(...(await edit.geometryOps(p.frame, { kind: 'move', x: m.x, y: m.y }, [m.id])));
    if (!sizes || !sizable.has(m.id)) continue;
    // Only a size the layer's own style gives in px is rounded; a hug or fill size stays.
    const size = {
      ...(m.width !== undefined &&
        fixedSize(session, p.frame, m.id, 'width') && { width: m.width }),
      ...(m.height !== undefined &&
        fixedSize(session, p.frame, m.id, 'height') && { height: m.height }),
    };
    if (Object.keys(size).length > 0)
      ops.push(...(await edit.geometryOps(p.frame, { kind: 'size', ...size }, [m.id])));
  }
  edit.applyLive(p.frame, ops);
}

function setFlag(cx: ActionContext, flag: 'hidden' | 'locked'): void {
  const p = pickedOf(cx);
  if (!p) return;
  const canvas = cx.session.canvas;
  const states = p.elements.map((id) => {
    try {
      const e = canvas.element(p.frame, id);
      return flag === 'hidden' ? e.hidden : e.ownLock;
    } catch {
      return false;
    }
  });
  const on = toggleAll(states);
  cx.session.apply(
    flag === 'hidden'
      ? { type: 'setHidden', frame: p.frame, elements: [...p.elements], hidden: on }
      : { type: 'setLocked', frame: p.frame, elements: [...p.elements], locked: on },
  );
}

function hideOthers(cx: ActionContext): void {
  const p = pickedOf(cx);
  if (!p) return;
  const index = indexLayers(layersOf(cx.session.canvas, p.frame));
  const others = new Set<string>();
  for (const id of p.elements) {
    for (const s of index.get(id)?.siblings ?? [])
      if (!p.elements.includes(s.id) && !s.hidden) others.add(s.id);
  }
  if (others.size > 0)
    cx.session.apply({ type: 'setHidden', frame: p.frame, elements: [...others], hidden: true });
}

function flagLabel(cx: ActionContext, flag: 'hidden' | 'locked', on: string, off: string): string {
  const p = pickedOf(cx);
  if (!p) return on;
  const canvas = cx.session.canvas;
  const all = p.elements.every((id) => {
    try {
      const e = canvas.element(p.frame, id);
      return flag === 'hidden' ? e.hidden : e.ownLock;
    } catch {
      return false;
    }
  });
  return all ? off : on;
}

// Styles and geometry.

async function styleEach(
  cx: ActionContext,
  styles: (id: string) => Record<string, string | null> | null,
  join?: string,
): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const targets: StyleTarget[] = [];
  for (const id of unlocked(cx.session, p)) {
    const s = styles(id);
    if (s) targets.push({ element: id, styles: s });
  }
  await editOf(cx.session).style(targets, join);
}

type Dropper = new () => { open: () => Promise<{ sRGBHex: string }> };
const dropper = (): Dropper | undefined =>
  (globalThis as unknown as { EyeDropper?: Dropper }).EyeDropper;

/** Pick colour (CANVAS-EDIT-040): the EyeDropper's colour to the clipboard and the pick. */
async function pickColor(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  const Picker = dropper();
  if (!p || !Picker) return;
  let hex: string;
  try {
    hex = (await new Picker().open()).sRGBHex;
  } catch {
    return;
  }
  void navigator.clipboard?.writeText(hex).catch(() => undefined);
  const ids = unlocked(cx.session, p);
  const infos =
    (await editOf(cx.session).bus(p.frame).request('uo:inspect', { elements: ids })) ?? [];
  const text = new Set(infos.filter((i) => i.hasText).map((i) => i.id));
  await styleEach(cx, (id) => (text.has(id) ? { color: hex } : { 'background-color': hex }));
}

function styleJoin(p: Picked, properties: string): string {
  return `style:${p.frame}:${[...p.elements].toSorted().join(',')}:${properties}`;
}

async function fontSizeBy(cx: ActionContext, by: number): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const infos =
    (await editOf(cx.session)
      .bus(p.frame)
      .request('uo:inspect', { elements: unlocked(cx.session, p) })) ?? [];
  const size = new Map(infos.map((i) => [i.id, i.fontSize]));
  await styleEach(
    cx,
    (id) => {
      const now = size.get(id);
      return now === undefined ? null : { 'font-size': `${Math.max(1, Math.round(now) + by)}px` };
    },
    styleJoin(p, 'font-size'),
  );
}

/** Each session's nudge in flight: the next waits for it. */
const nudging = new WeakMap<object, Promise<void>>();

/**
 * Nudges run one after another. Each one reads where the frame has the elements, so one sent
 * while the last is unanswered reads them before the last one's store update reaches the frame,
 * and quick presses (or a held key) lost most of their steps.
 */
function nudge(cx: ActionContext, dx: number, dy: number): Promise<void> {
  const step = cx.event?.shiftKey ? 10 : 1;
  const run = (nudging.get(cx.session) ?? Promise.resolve())
    .then(() => nudgeNow(cx, dx * step, dy * step))
    .catch(() => undefined);
  nudging.set(cx.session, run);
  return run;
}

async function nudgeNow(cx: ActionContext, dx: number, dy: number): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const ids = outer(cx.session, p).filter((id) => !isLocked(cx.session.canvas, p.frame, id));
  if (ids.length === 0) return;
  const edit = editOf(cx.session);
  const reply = await edit.bus(p.frame).request('uo:geometry', {
    gesture: Date.now(),
    phase: 'apply',
    edit: { kind: 'nudge', dx, dy },
    elements: ids,
  });
  edit.applyLive(p.frame, reply?.ops ?? [], {
    join: `nudge:${p.frame}:${ids.toSorted().join(',')}`,
  });
}

async function format(cx: ActionContext, command: FormatCommand): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const edit = editOf(cx.session);
  const reply = await edit
    .bus(p.frame)
    .request('uo:format', { command, elements: unlocked(cx.session, p) });
  edit.applyLive(p.frame, reply?.ops ?? []);
}

// Grouping and auto layout (CANVAS-EDIT-038).

const NO_GROUP = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'select',
  'optgroup',
  'datalist',
  'ul',
  'ol',
  'dl',
]);

function px(value: string | undefined): number {
  return Number.parseFloat(value ?? '') || 0;
}

type Bus = ReturnType<ReturnType<typeof editOf>['bus']>;

/** What grouping reads of a layer: its placement and its border box, in its parent's space. */
type Measured = {
  id: string;
  position: string;
  left: number;
  top: number;
  margin: { top: number; right: number; bottom: number; left: number };
  /** The used `width`, as `width: Npx` would give it. */
  width: number;
  /** The border box, placed with its margin and translate. */
  box: { x: number; y: number; width: number; height: number };
};

const MEASURED = [
  'position',
  'left',
  'top',
  'width',
  'height',
  'box-sizing',
  'translate',
  ...['top', 'right', 'bottom', 'left'].flatMap((s) => [
    `margin-${s}`,
    `padding-${s}`,
    `border-${s}-width`,
  ]),
];

async function measure(bus: Bus, ids: readonly string[]): Promise<Measured[]> {
  const computed =
    (await bus.request('uo:computed', {
      elements: [...ids],
      properties: MEASURED,
      fromTextRun: false,
    })) ?? [];
  return computed.map(({ id, values: v }) => {
    const content = v['box-sizing'] !== 'border-box';
    const extra = (a: string, b: string) =>
      content
        ? px(v[`padding-${a}`]) +
          px(v[`padding-${b}`]) +
          px(v[`border-${a}-width`]) +
          px(v[`border-${b}-width`])
        : 0;
    const [tx = '0', ty = '0'] = (v['translate'] ?? 'none').split(/\s+/);
    const margin = {
      top: px(v['margin-top']),
      right: px(v['margin-right']),
      bottom: px(v['margin-bottom']),
      left: px(v['margin-left']),
    };
    const left = px(v['left']);
    const top = px(v['top']);
    return {
      id,
      position: v['position'] ?? '',
      left,
      top,
      margin,
      width: px(v['width']),
      box: {
        x: left + margin.left + (v['translate'] === 'none' ? 0 : px(tx)),
        y: top + margin.top + (v['translate'] === 'none' ? 0 : px(ty)),
        width: px(v['width']) + extra('left', 'right'),
        height: px(v['height']) + extra('top', 'bottom'),
      },
    };
  });
}

type Box = { x: number; y: number; width: number; height: number };

const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

function bounds(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * The flow that lays boxes out as they are seen: a row or a column (the wider spread when both
 * fit, or when they overlap either way), the rounded mean space between neighbours as the gap,
 * the cross alignment they share most closely, and their order along the flow.
 */
function flowOf(items: readonly { id: string; box: Box }[]) {
  const run = (row: boolean) => {
    const start = (b: Box) => (row ? b.x : b.y);
    const size = (b: Box) => (row ? b.width : b.height);
    const sorted = items.toSorted((a, b) => start(a.box) - start(b.box));
    const spaces: number[] = [];
    let fits = true;
    let prev: Box | undefined;
    for (const { box } of sorted) {
      if (prev) {
        const space = start(box) - (start(prev) + size(prev));
        if (space < -1) fits = false;
        spaces.push(Math.max(0, space));
      }
      prev = box;
    }
    return { order: sorted.map((i) => i.id), spaces: fits ? spaces : null };
  };
  const boxes = items.map((i) => i.box);
  const all = bounds(boxes);
  const rows = run(true);
  const columns = run(false);
  const row =
    rows.spaces && columns.spaces
      ? all.width >= all.height
      : rows.spaces
        ? true
        : columns.spaces
          ? false
          : all.width >= all.height;
  const flow = row ? rows : columns;
  const spaces = flow.spaces ?? [];
  const gap = spaces.length > 0 ? spaces.reduce((sum, s) => sum + s, 0) / spaces.length : 0;
  const cross = (b: Box) => (row ? b.y : b.x);
  const crossSize = (b: Box) => (row ? b.height : b.width);
  const aligns: [string, number][] = [
    ['start', spread(boxes.map(cross))],
    ['center', spread(boxes.map((b) => cross(b) + crossSize(b) / 2))],
    ['end', spread(boxes.map((b) => cross(b) + crossSize(b)))],
  ];
  const align = aligns.reduce((best, next) => (next[1] < best[1] - 0.5 ? next : best))[0];
  return { row, gap: Math.max(0, Math.round(gap)), align, order: flow.order };
}

const r2 = (n: number) => `${Math.round(n * 100) / 100}px`;

/** Whether the layer's own `style` sets its position (else a stylesheet placed it). */
function inlinePosition(session: CanvasSession, frame: string, id: string): boolean {
  const style = attributeOf(session.canvas, frame, id, 'style') ?? '';
  return /(^|;)\s*position\s*:/i.test(style);
}

/**
 * The batch that wraps the picked layers (CANVAS-EDIT-038): a pinned canvas group, a flex canvas
 * group (`auto`, absolute layers), a "Frame" flex box (`auto`, others), or a plain wrapper. A
 * string is the reason it is refused; null refuses without one.
 */
async function groupBatch(
  session: CanvasSession,
  p: Picked,
  name: 'Group' | 'Frame',
  auto: boolean,
): Promise<Op[] | string | null> {
  const canvas = session.canvas;
  const ids = treeOrder(canvas, p.frame, p.elements);
  if (anyLocked(session, p)) return null;
  const parents = new Set(ids.map((id) => canvas.element(p.frame, id).parent));
  if (parents.size !== 1) return null;
  const parent = [...parents][0];
  if (!parent || NO_GROUP.has(canvas.element(p.frame, parent).tag)) return null;
  const bus = editOf(session).bus(p.frame);
  const infos = (await bus.request('uo:inspect', { elements: ids })) ?? [];
  if (infos.length !== ids.length) return null;
  const display = infos[0]?.layoutParent?.display ?? '';
  if (display === 'grid' || display === 'inline-grid') return "Can't group inside a grid";
  const measured = await measure(bus, ids);
  if (measured.length !== ids.length) return null;
  const absolute = infos.every((i) => i.position === 'absolute');
  const wrap: Op = {
    type: 'wrapElements',
    frame: p.frame,
    elements: ids,
    tag: 'div',
    attributes: {
      'data-uo-name': name,
      ...(absolute && { 'data-uo-drawing': 'group' }),
    },
  };
  const ops: Op[] = [wrap];
  const wrapper = { new: 0 };
  const style = (element: string | { new: number }, styles: Record<string, string | null>) =>
    ops.push({ type: 'setStyle', frame: p.frame, element, styles });
  const boxes = measured.map((m) => m.box);
  const all = bounds(boxes);
  if (absolute && !auto) {
    // A pinned canvas group at the layers' border boxes; each re-based inside it.
    style(wrapper, {
      position: 'absolute',
      left: r2(all.x),
      top: r2(all.y),
      width: r2(all.width),
      height: r2(all.height),
    });
    for (const m of measured) style(m.id, { left: r2(m.left - all.x), top: r2(m.top - all.y) });
    return ops;
  }
  if (absolute) {
    // A flex canvas group where the layers were; they leave their placement to the flow.
    const flow = flowOf(measured);
    style(wrapper, {
      display: 'flex',
      'flex-direction': flow.row ? 'row' : 'column',
      'align-items': flow.align,
      gap: `${flow.gap}px`,
      // A stroke or padding stays inside the size the person types, as for drawn shapes.
      'box-sizing': 'border-box',
      position: 'absolute',
      left: r2(all.x),
      top: r2(all.y),
      width: 'max-content',
    });
    for (const m of measured) {
      const shed = { right: null, bottom: null, translate: null, 'flex-shrink': '0' };
      if (inlinePosition(session, p.frame, m.id))
        style(m.id, { ...shed, position: null, left: null, top: null });
      else
        ops.push({
          type: 'setStyle',
          frame: p.frame,
          element: m.id,
          styles: {
            ...shed,
            position: 'relative',
            left: 'auto',
            top: 'auto',
            right: 'auto',
            bottom: 'auto',
          },
          important: ['position', 'left', 'top', 'right', 'bottom'],
        });
    }
    reorder(ops, p.frame, flow.order, ids);
    return ops;
  }
  if (auto) {
    // A "Frame" flex box: the direction and gap from the first two, the outer margins on it.
    const located = (await bus.request('uo:locate', { elements: ids.slice(0, 2) })) ?? [];
    const [a, b] = located.map((l) => l.rect);
    const row = !!a && !!b && b.x >= a.x + a.width - 1;
    const gap = a && b ? (row ? b.x - (a.x + a.width) : b.y - (a.y + a.height)) : 0;
    const [first] = measured;
    const last = measured.at(-1);
    if (!first || !last) return null;
    const most = (side: 'top' | 'right' | 'bottom' | 'left') =>
      Math.max(...measured.map((m) => m.margin[side]));
    const margins = row
      ? {
          top: most('top'),
          right: last.margin.right,
          bottom: most('bottom'),
          left: first.margin.left,
        }
      : {
          top: first.margin.top,
          right: most('right'),
          bottom: last.margin.bottom,
          left: most('left'),
        };
    style(wrapper, {
      display: 'flex',
      'flex-direction': row ? 'row' : 'column',
      gap: `${Math.max(0, Math.round(gap))}px`,
      'box-sizing': 'border-box',
      ...Object.fromEntries(
        Object.entries(margins)
          .filter(([, v]) => v !== 0)
          .map(([side, v]) => [`margin-${side}`, r2(v)]),
      ),
    });
    for (const m of measured)
      style(m.id, {
        'margin-top': '0px',
        'margin-right': '0px',
        'margin-bottom': '0px',
        'margin-left': '0px',
      });
    return ops;
  }
  if (display === 'flex' || display === 'inline-flex') {
    const [values] =
      (await bus.request('uo:computed', {
        elements: [parent],
        properties: [
          'display',
          'flex-direction',
          'flex-wrap',
          'align-items',
          'justify-content',
          'gap',
        ],
        fromTextRun: false,
      })) ?? [];
    if (values) style(wrapper, values.values);
  }
  return ops;
}

/** Puts the wrapped layers in `order` inside the new wrapper, when it is not their tree order. */
function reorder(ops: Op[], frame: string, order: readonly string[], tree: readonly string[]) {
  if (order.every((id, i) => id === tree[i])) return;
  for (const id of order)
    ops.push({
      type: 'moveElements',
      frame,
      elements: [id],
      to: { element: { new: 0 }, place: 'last' },
    });
}

/** Whether the layer's own `style` gives it a width in px. */
function fixedWidth(session: CanvasSession, frame: string, id: string): boolean {
  return fixedSize(session, frame, id, 'width');
}

/** Whether the layer's own `style` gives it a width or height in px. */
function fixedSize(
  session: CanvasSession,
  frame: string,
  id: string,
  axis: 'width' | 'height',
): boolean {
  const style = attributeOf(session.canvas, frame, id, 'style') ?? '';
  return new RegExp(`(^|;)\\s*${axis}\\s*:\\s*-?[\\d.]+px\\s*(;|$|!)`, 'i').test(style);
}

/** Runs a grouping command, saying why when it cannot. */
async function grouping(cx: ActionContext, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), cx.session.editor);
  }
}

async function wrapPicked(cx: ActionContext, name: 'Group' | 'Frame', auto: boolean) {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const batch = await groupBatch(session, p, name, auto);
  if (typeof batch === 'string') showToast(batch, session.editor);
  if (!Array.isArray(batch)) return;
  const applied = session.apply(batch);
  const added = applied?.changes.find((c) => c.frame === p.frame)?.elements?.added[0];
  if (added) editOf(session).pick(p.frame, [added]);
}

function group(cx: ActionContext, name: 'Group' | 'Frame'): Promise<void> {
  return grouping(cx, () => wrapPicked(cx, name, false));
}

function ungroup(cx: ActionContext): Promise<void> {
  return grouping(cx, () => ungroupPicked(cx));
}

async function ungroupPicked(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const canvas = session.canvas;
  const bus = editOf(session).bus(p.frame);
  const ops: Op[] = [];
  const freed: string[] = [];
  for (const id of p.elements) {
    const entry = canvas.element(p.frame, id);
    if (entry.locked || entry.children.length === 0) continue;
    const own = canvas.childNodes(p.frame, id).some((n) => n.kind === 'text' && n.text.trim());
    if (own || ['img', 'picture', 'video', 'canvas', 'svg'].includes(entry.tag)) continue;
    const drawing = attributeOf(canvas, p.frame, id, 'data-uo-drawing');
    if (drawing && drawing !== 'group') continue;
    if (entry.parent && NO_GROUP.has(canvas.element(p.frame, entry.parent).tag)) continue;
    const [info] = (await bus.request('uo:inspect', { elements: [id] })) ?? [];
    if (info?.position === 'absolute' && drawing === 'group') {
      if (info.rotation !== 0 || info.scaleX !== 1 || info.scaleY !== 1) continue;
      // Each child lands where it is seen: its border box's offset in the group, measured.
      const [self] = await measure(bus, [id]);
      const kids = await measure(bus, entry.children);
      const located = (await bus.request('uo:locate', { elements: [id, ...entry.children] })) ?? [];
      const at = new Map(located.map((l) => [l.id, l.rect]));
      const groupRect = at.get(id);
      const flex = /flex/.test(info.display);
      if (!self || !groupRect) continue;
      for (const k of kids) {
        const rect = at.get(k.id);
        if (!rect) continue;
        // The border box sits at the group's place plus its offset; left and top leave out the
        // child's margin and translate.
        const x = self.box.x + (rect.x - groupRect.x) - (k.box.x - k.left);
        const y = self.box.y + (rect.y - groupRect.y) - (k.box.y - k.top);
        ops.push({
          type: 'setStyle',
          frame: p.frame,
          element: k.id,
          styles: {
            position: 'absolute',
            left: r2(x),
            top: r2(y),
            ...(flex && { 'flex-shrink': null }),
            ...(flex && !fixedWidth(session, p.frame, k.id) && { width: r2(k.width) }),
          },
        });
      }
    }
    ops.unshift({ type: 'unwrapElements', frame: p.frame, elements: [id] });
    freed.push(...entry.children);
  }
  if (ops.length === 0) return;
  // The unwraps go first, so the styles name children that are still there.
  const unwraps = ops.filter((o) => o.type === 'unwrapElements');
  const styles = ops.filter((o) => o.type !== 'unwrapElements');
  if (session.apply([...unwraps, ...styles]) && freed.length > 0)
    editOf(session).pick(p.frame, freed);
}

async function addAutoLayout(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const canvas = session.canvas;
  const bus = editOf(session).bus(p.frame);
  if (p.elements.length === 1) {
    const entry = canvas.element(p.frame, p.primary);
    const [info] = (await bus.request('uo:inspect', { elements: [p.primary] })) ?? [];
    // A picture, a vector or a text holds no layout children: it is wrapped, as a leaf is.
    const drawing = attributeOf(canvas, p.frame, p.primary, 'data-uo-drawing');
    const leaf =
      ['img', 'picture', 'video', 'canvas', 'svg'].includes(entry.tag) ||
      (!!drawing && drawing !== 'group') ||
      canvas.childNodes(p.frame, p.primary).some((n) => n.kind === 'text' && n.text.trim());
    if (info && !leaf && !/flex|grid/.test(info.display) && entry.children.length > 0) {
      const kids = (await bus.request('uo:locate', { elements: entry.children })) ?? [];
      const [a, b] = kids.filter((k) => k.rect);
      let row = false;
      let gap = 0;
      if (a?.rect && b?.rect) {
        row = b.rect.x >= a.rect.x + a.rect.width - 1;
        gap = row ? b.rect.x - (a.rect.x + a.rect.width) : b.rect.y - (a.rect.y + a.rect.height);
      }
      const ops: Op[] = [
        {
          type: 'setStyle',
          frame: p.frame,
          element: p.primary,
          styles: {
            display: 'flex',
            'flex-direction': row ? 'row' : 'column',
            gap: `${Math.max(0, Math.round(gap))}px`,
          },
        },
      ];
      for (const k of entry.children) {
        ops.push({
          type: 'setStyle',
          frame: p.frame,
          element: k,
          styles: row
            ? { 'margin-left': '0px', 'margin-right': '0px' }
            : { 'margin-top': '0px', 'margin-bottom': '0px' },
        });
      }
      session.apply(ops);
      return;
    }
  }
  await wrapPicked(cx, 'Frame', true);
}

async function removeAutoLayout(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const infos =
    (await editOf(cx.session)
      .bus(p.frame)
      .request('uo:inspect', { elements: unlocked(cx.session, p) })) ?? [];
  const display = new Map(infos.map((i) => [i.id, i.display]));
  await styleEach(cx, (id) => {
    const d = display.get(id);
    if (d !== 'flex' && d !== 'inline-flex') return null;
    return {
      display: d === 'inline-flex' ? 'inline-block' : 'block',
      'flex-direction': null,
      gap: null,
    };
  });
}

// Copying properties (CANVAS-EDIT-040).

const VISUAL = [
  'background-color',
  'background-image',
  'background-size',
  'background-position',
  'background-repeat',
  ...['top', 'right', 'bottom', 'left'].flatMap((s) => [
    `border-${s}-width`,
    `border-${s}-style`,
    `border-${s}-color`,
  ]),
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'box-shadow',
  'opacity',
  'filter',
  'backdrop-filter',
  'mix-blend-mode',
];
const TEXT = [
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration-line',
  'text-align',
];

type CopiedProperties = {
  visual: Record<string, string>;
  text: Record<string, string> | null;
};

// Among the host's preferences, so Paste Properties works in every editor given them (after a
// reload and in other tabs, with a host that keeps them).
const PROPERTIES = definePreference<CopiedProperties | null>('canvas-copied-properties', (kept) => {
  const value = kept as Partial<CopiedProperties> | null | undefined;
  return value && typeof value.visual === 'object' && value.visual !== null
    ? { visual: value.visual, text: value.text ?? null }
    : null;
});

function copiedProperties(session: CanvasSession): CopiedProperties | null {
  return PROPERTIES.get(preferencesOf(session.editor));
}

function keepProperties(session: CanvasSession, copied: CopiedProperties): void {
  PROPERTIES.set(preferencesOf(session.editor), copied);
}

async function copyProperties(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const bus = editOf(cx.session).bus(p.frame);
  const [visual] =
    (await bus.request('uo:computed', {
      elements: [p.primary],
      properties: VISUAL,
      fromTextRun: false,
    })) ?? [];
  const [info] = (await bus.request('uo:inspect', { elements: [p.primary] })) ?? [];
  const [text] = info?.hasText
    ? ((await bus.request('uo:computed', {
        elements: [p.primary],
        properties: TEXT,
        fromTextRun: true,
      })) ?? [])
    : [];
  if (visual) keepProperties(cx.session, { visual: visual.values, text: text?.values ?? null });
}

async function pasteProperties(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  const copied = copiedProperties(cx.session);
  if (!p || !copied) return;
  const infos =
    (await editOf(cx.session)
      .bus(p.frame)
      .request('uo:inspect', { elements: unlocked(cx.session, p) })) ?? [];
  const hasText = new Set(infos.filter((i) => i.hasText).map((i) => i.id));
  await styleEach(cx, (id) => ({
    ...copied.visual,
    ...(copied.text && hasText.has(id) ? copied.text : {}),
  }));
}

// The registry.

const ALIGNS = [
  ['left', 'Align Left', 'Alt+KeyA', 'x', 'start'],
  ['center', 'Align Center', 'Alt+KeyH', 'x', 'center'],
  ['right', 'Align Right', 'Alt+KeyD', 'x', 'end'],
  ['top', 'Align Top', 'Alt+KeyW', 'y', 'start'],
  ['middle', 'Align Middle', 'Alt+KeyV', 'y', 'center'],
  ['bottom', 'Align Bottom', 'Alt+KeyS', 'y', 'end'],
] as const;

const TEXT_ALIGNS = [
  ['left', 'Align Text Left', 'KeyL'],
  ['center', 'Center Text', 'KeyT'],
  ['right', 'Align Text Right', 'KeyR'],
  ['justify', 'Justify Text', 'KeyJ'],
] as const;

const FORMATS = [
  ['bold', 'Bold', ['Mod+b']],
  ['italic', 'Italic', ['Mod+i']],
  ['underline', 'Underline', ['Mod+u']],
  ['strikethrough', 'Strikethrough', ['Mod+Shift+KeyX']],
  ['ordered', 'Numbered List', ['Mod+Shift+Digit7']],
  ['unordered', 'Bulleted List', ['Mod+Shift+Digit8']],
] as const;

const DISTRIBUTES: readonly DistributeKind[] = [
  'horizontal',
  'vertical',
  'left',
  'centers',
  'right',
  'top',
  'middles',
  'bottom',
];

/** How many layers are picked. */
const count = (cx: ActionContext) => pickedOf(cx)?.elements.length ?? 0;

const CASES = [
  ['upper', 'Uppercase', 'uppercase'],
  ['lower', 'Lowercase', 'lowercase'],
  ['title', 'Title Case', 'capitalize'],
  ['none', 'No Case', null],
] as const;

/**
 * The element context menu's commands (CANVAS-EDIT-043), in order; '-' is a line, '?id' an item
 * shown only while it applies.
 */
// spec: EDIT-043 lists the items flat; as Figma does, the four orders are one Order › submenu,
// and the component items and a linked element's link items show only where they apply, so the
// menu fits an 806 px window without scrolling.
export const ELEMENT_MENU: readonly ContextItem[] = [
  'edit.copy',
  'edit.cut',
  'edit.paste',
  'edit.pasteReplace',
  'element.copyAs',
  '-',
  'element.duplicate',
  'element.group',
  'element.ungroup',
  'element.addAutoLayout',
  '-',
  'component.create',
  '?component.goToMain',
  '?component.resetOverrides',
  '?component.detach',
  '?component.restore',
  '-',
  { label: 'Order', ids: ['element.front', 'element.forward', 'element.backward', 'element.back'] },
  'element.flipH',
  'element.flipV',
  '-',
  'element.hide',
  'element.lock',
  '-',
  'element.copyLink',
  'element.pasteLink',
  '?link.update',
  '?link.openSource',
  '?link.break',
  '-',
  'file.export',
  'element.delete',
];

/** Commands that do not change a locked element (enabled on one). */
export const LOCKED_OK = new Set([
  'edit.copy',
  'element.copyAs',
  'element.copyAs.html',
  'element.copyAs.png',
  'element.copyAs.properties',
  'element.hide',
  'element.lock',
]);

function lockedPick(cx: ActionContext): boolean {
  const p = pickedOf(cx);
  return p !== null && anyLocked(cx.session, p);
}

/** A command that changes the picked elements: off while text is edited or on a locked pick. */
function edits(id: string, rest: Omit<CanvasAction, 'id'>): CanvasAction {
  return {
    id,
    edits: true,
    ...rest,
    enabled: (cx) =>
      ready(cx) && (LOCKED_OK.has(id) || !lockedPick(cx)) && (rest.enabled?.(cx) ?? true),
    // The Text menu has no frame commands to stand in for its own, so they show, disabled.
    hidden: (cx) => (rest.menu !== 'text' && noPick(cx)) || (rest.hidden?.(cx) ?? false),
  };
}

/** A command that reads the picked elements. */
function reads(id: string, rest: Omit<CanvasAction, 'id'>): CanvasAction {
  return {
    id,
    ...rest,
    enabled: (cx) => some(cx) && (rest.enabled?.(cx) ?? true),
    hidden: (cx) => noPick(cx) || (rest.hidden?.(cx) ?? false),
  };
}

export function elementActions(): CanvasAction[] {
  return [
    // Picking.
    {
      id: 'element.child',
      label: 'Select Children',
      group: 'Selection',
      keys: ['Enter'],
      hidden: () => true,
      enabled: (cx) => {
        const v = cx.session.view;
        return notEditing(cx) && (v.picked !== null || v.selection.length === 1);
      },
      run: (cx) => walk(cx, 'child'),
    },
    reads('element.parent', {
      label: 'Select Parent',
      group: 'Selection',
      keys: ['Shift+Enter'],
      hidden: () => true,
      run: (cx) => walk(cx, 'parent'),
    }),
    reads('element.next', {
      label: 'Next Sibling',
      group: 'Selection',
      keys: ['Tab'],
      hidden: () => true,
      run: (cx) => walk(cx, 'next'),
    }),
    reads('element.previous', {
      label: 'Previous Sibling',
      group: 'Selection',
      keys: ['Shift+Tab'],
      hidden: () => true,
      run: (cx) => walk(cx, 'previous'),
    }),
    reads('element.selectAll', {
      label: 'Select All',
      group: 'Selection',
      keys: ['Mod+a'],
      hidden: () => true,
      run: (cx) => selectSiblings(cx, false),
    }),
    reads('element.selectInverse', {
      label: 'Select Inverse',
      group: 'Selection',
      keys: ['Mod+Shift+a'],
      hidden: () => true,
      run: (cx) => selectSiblings(cx, true),
    }),
    reads('element.selectMatching', {
      label: 'Select Matching',
      menu: 'edit',
      section: 'select',
      order: 530,
      group: 'Selection',
      keys: ['Mod+Alt+KeyA'],
      run: (cx) => selectMatching(cx),
    }),

    // Copy/Paste as.
    reads('element.copyAs', { label: 'Copy/Paste as', run: () => undefined }),
    reads('element.copyAs.html', {
      label: 'Copy HTML',
      submenu: 'Copy/Paste as',
      group: 'Edit',
      run: async (cx) => {
        const p = pickedOf(cx);
        if (!p) return;
        const html = outer(cx.session, p)
          .map((id) => cx.session.canvas.elementHtml(p.frame, id, { form: 'source' }))
          .join('\n');
        await navigator.clipboard.writeText(html).catch(() => undefined);
      },
    }),
    reads('element.copyAs.properties', {
      label: 'Copy Properties',
      submenu: 'Copy/Paste as',
      group: 'Edit',
      keys: ['Mod+Alt+KeyC'],
      run: (cx) => copyProperties(cx),
    }),
    edits('element.copyAs.pasteProperties', {
      label: 'Paste Properties',
      submenu: 'Copy/Paste as',
      group: 'Edit',
      keys: ['Mod+Alt+KeyV'],
      enabled: (cx) => copiedProperties(cx.session) !== null,
      run: (cx) => pasteProperties(cx),
    }),

    // Structure.
    edits('element.duplicate', {
      label: 'Duplicate',
      menu: 'edit',
      section: 'duplicate',
      order: 300,
      group: 'Edit',
      keys: ['Mod+d'],
      run: (cx) => duplicatePicked(cx),
    }),
    edits('element.delete', {
      label: 'Delete',
      menu: 'edit',
      section: 'duplicate',
      order: 310,
      group: 'Edit',
      keys: ['Backspace', 'Delete'],
      run: (cx) => deletePicked(cx),
    }),
    edits('element.group', {
      label: 'Group Selection',
      menu: 'object',
      section: 'group',
      order: 100,
      group: 'Object',
      keys: ['Mod+g'],
      run: (cx) => group(cx, 'Group'),
    }),
    edits('element.frameSelection', {
      label: 'Frame Selection',
      menu: 'object',
      section: 'group',
      order: 110,
      group: 'Object',
      keys: ['Mod+Alt+g'],
      run: (cx) => group(cx, 'Frame'),
    }),
    edits('element.ungroup', {
      label: 'Ungroup',
      menu: 'object',
      section: 'group',
      order: 120,
      group: 'Object',
      keys: ['Mod+Shift+g', 'Mod+Backspace'],
      run: (cx) => ungroup(cx),
    }),
    edits('element.addAutoLayout', {
      label: 'Add Auto Layout',
      menu: 'object',
      section: 'layout',
      order: 200,
      group: 'Object',
      keys: ['Shift+KeyA'],
      hidden: (cx) => {
        const p = pickedOf(cx);
        return p !== null && cx.session.canvas.frame(p.frame).standalone;
      },
      run: (cx) => grouping(cx, () => addAutoLayout(cx)),
    }),
    edits('element.removeAutoLayout', {
      label: 'Remove Auto Layout',
      menu: 'object',
      section: 'layout',
      order: 210,
      group: 'Object',
      keys: ['Alt+Shift+KeyA'],
      run: (cx) => removeAutoLayout(cx),
    }),
    ...(
      [
        ['front', 'Bring to Front', ['BracketRight', 'Mod+Alt+BracketRight']],
        ['forward', 'Bring Forward', ['Mod+BracketRight']],
        ['backward', 'Send Backward', ['Mod+BracketLeft']],
        ['back', 'Send to Back', ['BracketLeft', 'Mod+Alt+BracketLeft']],
      ] as const
    ).map(([move, label, keys], i) =>
      edits(`element.${move}`, {
        label,
        menu: 'arrange',
        section: 'order',
        order: 100 + i * 10,
        group: 'Arrange',
        keys,
        run: (cx) => restackPicked(cx, move),
      }),
    ),
    edits('element.flipH', {
      label: 'Flip Horizontal',
      menu: 'object',
      section: 'flip',
      order: 300,
      group: 'Object',
      keys: ['Shift+KeyH'],
      run: (cx) => editOf(cx.session).geometry({ kind: 'flip', axis: 'x' }),
    }),
    edits('element.flipV', {
      label: 'Flip Vertical',
      menu: 'object',
      section: 'flip',
      order: 310,
      group: 'Object',
      keys: ['Shift+KeyV'],
      run: (cx) => editOf(cx.session).geometry({ kind: 'flip', axis: 'y' }),
    }),
    ...(
      [
        ['half', 'Rotate 180°', 180],
        ['left', 'Rotate 90° Left', -90],
        ['right', 'Rotate 90° Right', 90],
      ] as const
    ).map(([name, label, by], i) =>
      edits(`element.rotate.${name}`, {
        label,
        menu: 'object',
        section: 'rotate',
        order: 320 + i,
        group: 'Object',
        run: async (cx) => {
          const p = pickedOf(cx);
          if (!p) return;
          const [info] =
            (await editOf(cx.session)
              .bus(p.frame)
              .request('uo:inspect', { elements: [p.primary] })) ?? [];
          let value = (info?.rotation ?? 0) + by;
          value = ((((value + 180) % 360) + 360) % 360) - 180;
          await editOf(cx.session).geometry({ kind: 'rotate', value });
        },
      }),
    ),
    // Arrange › Distribute, Tidy Up, Pack and Round to Pixel run these with elements picked
    // (the stage's arrange.* commands, CANVAS-STAGE-022, -023).
    ...DISTRIBUTES.map((kind) =>
      edits(`element.distribute.${kind}`, {
        label: `Distribute ${kind}`,
        group: 'Arrange',
        hidden: () => true,
        enabled: (cx) => count(cx) >= 3,
        run: (cx) => arrangePicked(cx, (boxes) => distribute(boxes, kind)),
      }),
    ),
    edits('element.tidy', {
      label: 'Tidy Up',
      group: 'Arrange',
      hidden: () => true,
      enabled: (cx) => count(cx) >= 2,
      run: (cx) => arrangePicked(cx, tidy),
    }),
    ...(['horizontal', 'vertical'] as const).map((axis) =>
      edits(`element.pack.${axis}`, {
        label: `Pack ${axis}`,
        group: 'Arrange',
        hidden: () => true,
        enabled: (cx) => count(cx) >= 2,
        run: (cx) => arrangePicked(cx, (boxes) => pack(boxes, axis)),
      }),
    ),
    edits('element.round', {
      label: 'Round to Pixel',
      group: 'Arrange',
      hidden: () => true,
      run: (cx) => arrangePicked(cx, roundToPixel, true),
    }),
    edits('element.hide', {
      label: (cx) => flagLabel(cx, 'hidden', 'Hide', 'Show'),
      menu: 'arrange',
      section: 'show',
      order: 400,
      group: 'Arrange',
      keys: ['Mod+Shift+h'],
      run: (cx) => setFlag(cx, 'hidden'),
    }),
    edits('element.pickColor', {
      label: 'Pick Color',
      group: 'Object',
      keys: ['mac:Ctrl+KeyC'],
      enabled: () => dropper() !== undefined,
      run: (cx) => pickColor(cx),
    }),
    reads('element.copyAs.png', {
      label: 'Copy as PNG',
      submenu: 'Copy/Paste as',
      hidden: () => actions.get('edit.copyPng') === undefined,
      run: (cx) => void actions.run('edit.copyPng', cx),
    }),
    edits('element.link', {
      label: 'Link…',
      group: 'Object',
      keys: ['Mod+Shift+u'],
      run: (cx) => openLink(cx.session),
    }),
    edits('element.hideOthers', {
      label: 'Hide Others',
      group: 'Arrange',
      run: (cx) => hideOthers(cx),
    }),
    {
      ...edits('element.lock', {
        label: (cx) => flagLabel(cx, 'locked', 'Lock', 'Unlock'),
        menu: 'arrange',
        section: 'show',
        order: 420,
        group: 'Arrange',
        keys: ['Mod+Shift+l'],
        run: (cx) => setFlag(cx, 'locked'),
      }),
      // Locking needs no unlocked element, and the menu reaches a locked one (CANVAS-EDIT-010).
      enabled: some,
    },
    ...['Left', 'Right', 'Up', 'Down'].map((name, i) =>
      edits(`element.nudge${name}`, {
        label: `Nudge ${name}`,
        group: 'Arrange',
        keys: [`Arrow${name}`, `Shift+Arrow${name}`],
        hidden: () => true,
        run: (cx) => nudge(cx, [-1, 1, 0, 0][i] ?? 0, [0, 0, -1, 1][i] ?? 0),
      }),
    ),
    ...ALIGNS.map(([name, label, key, axis, edge], i) =>
      edits(`element.align.${name}`, {
        label,
        menu: 'arrange',
        section: 'align',
        order: 200 + i,
        group: 'Arrange',
        keys: [key],
        run: (cx) => editOf(cx.session).geometry({ kind: 'align', axis, edge }),
      }),
    ),
    edits('element.removeFill', {
      label: 'Remove Fill',
      group: 'Object',
      keys: ['Alt+Slash'],
      run: async (cx) => {
        const p = pickedOf(cx);
        if (!p) return;
        const infos =
          (await editOf(cx.session)
            .bus(p.frame)
            .request('uo:inspect', { elements: unlocked(cx.session, p) })) ?? [];
        const vectors = new Set(infos.filter((i) => i.vector).map((i) => i.id));
        await styleEach(cx, (id) =>
          vectors.has(id)
            ? { fill: 'none' }
            : { 'background-color': 'transparent', 'background-image': 'none' },
        );
      },
    }),

    // Text (CANVAS-EDIT-028, -031).
    ...FORMATS.map(([command, label, keys]) =>
      edits(`element.format.${command}`, {
        label,
        menu: 'text',
        section: command === 'ordered' || command === 'unordered' ? 'lists' : 'style',
        order: 100 + FORMATS.findIndex((f) => f[0] === command),
        group: 'Text',
        keys,
        run: (cx) => format(cx, command),
      }),
    ),
    ...TEXT_ALIGNS.map(([value, label, code], i) =>
      edits(`element.textAlign.${value}`, {
        label,
        menu: 'text',
        section: 'align',
        order: 200 + i,
        group: 'Text',
        keys: [`Mod+Alt+${code}`],
        run: (cx) => styleEach(cx, () => ({ 'text-align': value })),
      }),
    ),
    ...CASES.map(([name, label, value], i) =>
      edits(`element.case.${name}`, {
        label,
        menu: 'text',
        section: 'case',
        submenu: 'Case',
        order: 300 + i / 100,
        group: 'Text',
        run: (cx) => styleEach(cx, () => ({ 'text-transform': value })),
      }),
    ),
    edits('element.fontBigger', {
      label: 'Increase Font Size',
      menu: 'text',
      section: 'size',
      order: 400,
      group: 'Text',
      keys: ['Mod+Shift+Period'],
      run: (cx) => fontSizeBy(cx, 1),
    }),
    edits('element.fontSmaller', {
      label: 'Decrease Font Size',
      menu: 'text',
      section: 'size',
      order: 410,
      group: 'Text',
      keys: ['Mod+Shift+Comma'],
      run: (cx) => fontSizeBy(cx, -1),
    }),
  ];
}
