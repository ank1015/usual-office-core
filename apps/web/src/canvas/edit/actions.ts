// Element commands (CANVAS-EDIT-008, -023, -031, -037, -038, -040, -041, -043, -044): one
// registry entry each, so the keys, the menubar, the context menu and the search box share them.
// Each runs only with elements picked; the stage's frame commands on the same keys stand aside.
import type { Op } from '@usual-office/core/canvas';

import { showToast } from '../../editor/toast.tsx';
import type { ActionContext, CanvasAction } from '../actions.ts';
import type { FormatCommand, StyleTarget } from '../runtime/protocol.ts';
import type { CanvasSession } from '../session.ts';
import { editOf, outermostIds } from './controller.ts';
import { toggleAll } from './layers.ts';
import { attributeOf, bodyOf, indexLayers, isLocked, layersOf, treeOrder } from './model.ts';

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
  if (!p) {
    if (to === 'child' && layers[0]) edit.pick(frame, [layers[0].id]);
    return;
  }
  const at = index.get(p.primary);
  if (!at) return;
  if (to === 'child') {
    const first = at.layer.children[0];
    if (first) edit.pick(frame, [first.id]);
  } else if (to === 'parent') {
    if (at.parent) edit.pick(frame, [at.parent.id]);
    else session.pick(null);
  } else {
    const i = at.siblings.findIndex((l) => l.id === p.primary);
    const n = at.siblings.length;
    const next = at.siblings[(i + (to === 'next' ? 1 : -1) + n) % n];
    if (next) edit.pick(frame, [next.id]);
  }
}

function selectSiblings(cx: ActionContext, inverse: boolean): void {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const at = indexLayers(layersOf(session.canvas, p.frame)).get(p.primary);
  if (!at) return;
  const free = at.siblings.filter((l) => !l.locked).map((l) => l.id);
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

function duplicatePicked(cx: ActionContext): void {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const ids = outer(session, p).filter((id) => !isLocked(session.canvas, p.frame, id));
  if (ids.length === 0) return;
  const applied = session.apply({
    type: 'duplicateElements',
    frame: p.frame,
    elements: ids,
    renameIds: 'all',
  });
  const added = applied?.changes.find((c) => c.frame === p.frame)?.elements?.added ?? [];
  const roots = outermostIds(added, (id) => editOf(session).ancestors(p.frame, id));
  if (roots.length > 0) editOf(session).pick(p.frame, roots);
}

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

async function nudge(cx: ActionContext, dx: number, dy: number): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const step = cx.event?.shiftKey ? 10 : 1;
  const ids = outer(cx.session, p).filter((id) => !isLocked(cx.session.canvas, p.frame, id));
  if (ids.length === 0) return;
  const edit = editOf(cx.session);
  const reply = await edit.bus(p.frame).request('uo:geometry', {
    gesture: Date.now(),
    phase: 'apply',
    edit: { kind: 'nudge', dx: dx * step, dy: dy * step },
    elements: ids,
  });
  if (reply?.ops && reply.ops.length > 0)
    cx.session.apply(reply.ops, { join: `nudge:${p.frame}:${ids.toSorted().join(',')}` });
}

async function format(cx: ActionContext, command: FormatCommand): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const reply = await editOf(cx.session)
    .bus(p.frame)
    .request('uo:format', { command, elements: unlocked(cx.session, p) });
  if (reply?.ops && reply.ops.length > 0) cx.session.apply(reply.ops);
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

async function group(cx: ActionContext, name: 'Group' | 'Frame'): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const canvas = session.canvas;
  const ids = treeOrder(canvas, p.frame, p.elements);
  if (anyLocked(session, p)) return;
  const parents = new Set(ids.map((id) => canvas.element(p.frame, id).parent));
  if (parents.size !== 1) return;
  const parent = [...parents][0];
  if (!parent || NO_GROUP.has(canvas.element(p.frame, parent).tag)) return;
  const bus = editOf(session).bus(p.frame);
  const infos = (await bus.request('uo:inspect', { elements: ids })) ?? [];
  if (infos.length !== ids.length) return;
  const display = infos[0]?.layoutParent?.display ?? '';
  if (display === 'grid' || display === 'inline-grid') {
    showToast("Can't group inside a grid");
    return;
  }
  const ops: Op[] = [
    {
      type: 'wrapElements',
      frame: p.frame,
      elements: ids,
      tag: 'div',
      attributes: {
        'data-uo-name': name,
        ...(infos.every((i) => i.position === 'absolute') && { 'data-uo-drawing': 'group' }),
      },
    },
  ];
  if (infos.every((i) => i.position === 'absolute')) {
    // A pinned canvas group at the children's bounds; the children re-based inside it.
    const computed =
      (await bus.request('uo:computed', {
        elements: ids,
        properties: ['left', 'top', 'width', 'height'],
        fromTextRun: false,
      })) ?? [];
    const boxes = computed.map((c) => ({
      id: c.id,
      left: px(c.values['left']),
      top: px(c.values['top']),
      width: px(c.values['width']),
      height: px(c.values['height']),
    }));
    const left = Math.min(...boxes.map((b) => b.left));
    const top = Math.min(...boxes.map((b) => b.top));
    const right = Math.max(...boxes.map((b) => b.left + b.width));
    const bottom = Math.max(...boxes.map((b) => b.top + b.height));
    ops.push({
      type: 'setStyle',
      frame: p.frame,
      element: { new: 0 },
      styles: {
        position: 'absolute',
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
        width: `${Math.round(right - left)}px`,
        height: `${Math.round(bottom - top)}px`,
      },
    });
    for (const b of boxes) {
      ops.push({
        type: 'setStyle',
        frame: p.frame,
        element: b.id,
        styles: { left: `${Math.round(b.left - left)}px`, top: `${Math.round(b.top - top)}px` },
      });
    }
  } else if (display === 'flex' || display === 'inline-flex') {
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
    if (values)
      ops.push({ type: 'setStyle', frame: p.frame, element: { new: 0 }, styles: values.values });
  }
  const applied = session.apply(ops);
  const added = applied?.changes.find((c) => c.frame === p.frame)?.elements?.added[0];
  if (added) editOf(session).pick(p.frame, [added]);
}

async function ungroup(cx: ActionContext): Promise<void> {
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
      const [self] =
        (await bus.request('uo:computed', {
          elements: [id],
          properties: ['left', 'top'],
          fromTextRun: false,
        })) ?? [];
      const kids =
        (await bus.request('uo:computed', {
          elements: entry.children,
          properties: ['left', 'top', 'position'],
          fromTextRun: false,
        })) ?? [];
      for (const k of kids) {
        ops.push({
          type: 'setStyle',
          frame: p.frame,
          element: k.id,
          styles: {
            position: 'absolute',
            left: `${Math.round(px(k.values['left']) + px(self?.values['left']))}px`,
            top: `${Math.round(px(k.values['top']) + px(self?.values['top']))}px`,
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
    if (info && !/flex|grid/.test(info.display) && entry.children.length > 0) {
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
  await group(cx, 'Frame');
  const wrapper = session.view.picked?.elements[0];
  if (!wrapper || wrapper === p.primary) return;
  await editOf(session).style([
    { element: wrapper, styles: { display: 'flex', 'flex-direction': 'row', gap: '0px' } },
  ]);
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

let copiedProperties: {
  visual: Record<string, string>;
  text: Record<string, string> | null;
} | null = null;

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
  if (visual) copiedProperties = { visual: visual.values, text: text?.values ?? null };
}

async function pasteProperties(cx: ActionContext): Promise<void> {
  const p = pickedOf(cx);
  const copied = copiedProperties;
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

// The clipboard (CANVAS-EDIT-039), without the carried CSS yet.

function scope(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

async function copyElements(cx: ActionContext, cut: boolean): Promise<void> {
  const p = pickedOf(cx);
  if (!p) return;
  const session = cx.session;
  const ids = outer(session, p);
  const parts = ids.map((id) => {
    const html = session.canvas.elementHtml(p.frame, id, { form: 'source' });
    return html.replace(/^<([a-zA-Z][\w-]*)/, `<$1 data-uo-carried-scope="${scope()}"`);
  });
  const html = `<meta name="uo-clipboard" content="elements">${parts.join('')}`;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([parts.join('\n')], { type: 'text/plain' }),
      }),
    ]);
  } catch {
    clipboardFallback = html;
  }
  clipboardFallback = html;
  if (cut && !anyLocked(session, p))
    session.apply({ type: 'removeElements', frame: p.frame, elements: ids });
}

let clipboardFallback: string | null = null;

async function readClipboardHtml(): Promise<string | null> {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes('text/html')) return await (await item.getType('text/html')).text();
    }
    for (const item of items) {
      if (item.types.includes('text/plain')) {
        const text = await (await item.getType('text/plain')).text();
        return /^\s*</.test(text) ? text : null;
      }
    }
  } catch {
    return clipboardFallback;
  }
  return null;
}

async function pasteElements(cx: ActionContext, replace: boolean): Promise<void> {
  const session = cx.session;
  const p = pickedOf(cx);
  const frame =
    p?.frame ?? (session.view.selection.length === 1 ? session.view.selection[0] : undefined);
  if (!frame) return;
  const html = await readClipboardHtml();
  if (!html) return;
  const body = html
    .replace(/<meta[^>]*>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/data-uo-carried-scope="[^"]*"/g, `data-uo-carried-scope="${scope()}"`);
  const target = p ? outer(session, p) : [];
  const first = target[0];
  const last = target.at(-1);
  const to =
    replace && first
      ? { element: first, place: 'before' as const }
      : last
        ? { element: last, place: 'after' as const }
        : { element: bodyOf(session.canvas, frame) ?? '', place: 'last' as const };
  const ops: Op[] = [{ type: 'insertElements', frame, to, html: body, renameIds: 'clashes' }];
  if (replace && p && !anyLocked(session, p))
    ops.push({ type: 'removeElements', frame, elements: target });
  const applied = session.apply(ops);
  const added = applied?.changes.find((c) => c.frame === frame)?.elements?.added ?? [];
  const roots = outermostIds(added, (id) => editOf(session).ancestors(frame, id));
  if (roots.length > 0) editOf(session).pick(frame, roots);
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

const CASES = [
  ['upper', 'Uppercase', 'uppercase'],
  ['lower', 'Lowercase', 'lowercase'],
  ['title', 'Title Case', 'capitalize'],
  ['none', 'No Case', null],
] as const;

/** The element context menu's commands (CANVAS-EDIT-043), in order; '-' is a line. */
export const ELEMENT_MENU = [
  'element.copy',
  'element.cut',
  'element.paste',
  'element.pasteReplace',
  'element.copyAs',
  '-',
  'element.duplicate',
  'element.group',
  'element.ungroup',
  'element.addAutoLayout',
  '-',
  'element.front',
  'element.forward',
  'element.backward',
  'element.back',
  '-',
  'element.flipH',
  'element.flipV',
  '-',
  'element.hide',
  'element.lock',
  '-',
  'element.delete',
] as const;

/** Commands that do not change a locked element (enabled on one). */
export const LOCKED_OK = new Set([
  'element.copy',
  'element.copyAs',
  'element.copyAs.html',
  'element.copyAs.properties',
  'element.hide',
  'element.lock',
]);

function lockedPick(cx: ActionContext): boolean {
  const p = pickedOf(cx);
  return p !== null && anyLocked(cx.session, p);
}

export function elementActions(): CanvasAction[] {
  const edits = (id: string, rest: Omit<CanvasAction, 'id'>): CanvasAction => ({
    id,
    edits: true,
    ...rest,
    enabled: (cx) =>
      ready(cx) && (LOCKED_OK.has(id) || !lockedPick(cx)) && (rest.enabled?.(cx) ?? true),
    hidden: (cx) => noPick(cx) || (rest.hidden?.(cx) ?? false),
  });
  const reads = (id: string, rest: Omit<CanvasAction, 'id'>): CanvasAction => ({
    id,
    ...rest,
    enabled: (cx) => some(cx) && (rest.enabled?.(cx) ?? true),
    hidden: (cx) => noPick(cx) || (rest.hidden?.(cx) ?? false),
  });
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

    // Clipboard.
    reads('element.copy', {
      label: 'Copy',
      group: 'Edit',
      keys: ['Mod+c'],
      enabled: notEditing,
      run: (cx) => copyElements(cx, false),
    }),
    edits('element.cut', {
      label: 'Cut',
      group: 'Edit',
      keys: ['Mod+x'],
      run: (cx) => copyElements(cx, true),
    }),
    {
      id: 'element.paste',
      label: 'Paste',
      group: 'Edit',
      keys: ['Mod+v'],
      edits: true,
      hidden: noPick,
      enabled: ready,
      run: (cx) => pasteElements(cx, false),
    },
    edits('element.pasteReplace', {
      label: 'Paste to Replace',
      group: 'Edit',
      keys: ['Mod+Shift+r'],
      run: (cx) => pasteElements(cx, true),
    }),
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
      enabled: () => copiedProperties !== null,
      run: (cx) => pasteProperties(cx),
    }),

    // Structure.
    edits('element.duplicate', {
      label: 'Duplicate',
      group: 'Edit',
      keys: ['Mod+d'],
      run: (cx) => duplicatePicked(cx),
    }),
    edits('element.delete', {
      label: 'Delete',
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
      run: (cx) => addAutoLayout(cx),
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
    ).map(([move, label, keys]) =>
      edits(`element.${move}`, {
        label,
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
    edits('element.hide', {
      label: (cx) => flagLabel(cx, 'hidden', 'Hide', 'Show'),
      group: 'Arrange',
      keys: ['Mod+Shift+h'],
      run: (cx) => setFlag(cx, 'hidden'),
    }),
    edits('element.hideOthers', {
      label: 'Hide Others',
      group: 'Arrange',
      run: (cx) => hideOthers(cx),
    }),
    {
      ...edits('element.lock', {
        label: (cx) => flagLabel(cx, 'locked', 'Lock', 'Unlock'),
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
    ...ALIGNS.map(([name, label, key, axis, edge]) =>
      edits(`element.align.${name}`, {
        label,
        group: 'Arrange',
        keys: [key],
        hidden: () => true,
        run: (cx) => editOf(cx.session).geometry({ kind: 'align', axis, edge }),
      }),
    ),
    edits('element.removeFill', {
      label: 'Remove Fill',
      group: 'Object',
      keys: ['Alt+Slash'],
      run: (cx) =>
        styleEach(cx, () => ({ 'background-color': 'transparent', 'background-image': 'none' })),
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
