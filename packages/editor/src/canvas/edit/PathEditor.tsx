// The path editor (CANVAS-EDIT-036): the anchors and cubic handles of a drawn path. Dragging moves
// them (handles mirror unless Option; Shift keeps 45°), a click on the outline adds an anchor,
// Backspace or Delete removes the chosen ones, and Escape or Enter leaves, saving any change as
// one batch.
import type { Op } from '@usual-office/core/canvas';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import type { PathInfo } from '../runtime/protocol.ts';
import type { EditController, EditState } from './controller.ts';
import {
  anchorAt,
  anchors,
  constrain45,
  deleteAnchors,
  insertAnchor,
  moveAnchors,
  moveHandle,
  nearestOnPath,
  savePath,
  toUser,
  type AnchorRef,
} from './pathEdit.ts';
import {
  applyMatrix,
  parsePath,
  transformSubpaths,
  writePath,
  type Matrix,
  type Point,
  type Subpath,
} from './svgPath.ts';
import { inEditorOf } from '../inEditor.ts';
import { isEventIn } from '../../shadow.ts';

type Tool = NonNullable<EditState['tool']>;

type Loaded = {
  info: PathInfo;
  screen: Matrix;
  box: { x: number; y: number; width: number; height: number };
  turn: [number, number, number, number];
  path: string;
};

function px(value: string | undefined): number {
  return Number.parseFloat(value ?? '') || 0;
}

const key = (r: AnchorRef) => `${r.sub}:${r.index}`;

/** The cubic handles beside an anchor: the incoming segment's c2 and the outgoing's c1. */
function handlesOf(subs: readonly Subpath[], ref: AnchorRef): { side: 'in' | 'out'; at: Point }[] {
  const sub = subs[ref.sub];
  if (!sub) return [];
  const out: { side: 'in' | 'out'; at: Point }[] = [];
  const count = sub.segments.length;
  const into = ref.index > 0 ? ref.index - 1 : sub.closed ? count - 1 : -1;
  const next = ref.index < count ? ref.index : -1;
  const a = sub.segments[into];
  const b = sub.segments[next];
  if (a?.kind === 'C') out.push({ side: 'in', at: a.c2 });
  if (b?.kind === 'C') out.push({ side: 'out', at: b.c1 });
  return out;
}

export function PathEditor({
  edit,
  tool,
  zoom,
}: {
  edit: EditController;
  tool: Tool;
  zoom: number;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [subs, setSubs] = useState<Subpath[]>([]);
  const [chosen, setChosen] = useState<AnchorRef[]>([]);
  const changed = useRef(false);
  const latest = useRef<{ subs: Subpath[]; loaded: Loaded | null }>({ subs, loaded });
  const edited = (next: Subpath[]) => {
    changed.current = true;
    latest.current = { ...latest.current, subs: next };
    setSubs(next);
  };

  useEffect(() => {
    const bus = edit.bus(tool.frame);
    let alive = true;
    let left = false;
    void (async () => {
      const info = await bus.request('uo:path', { element: tool.element, editing: true });
      const [inspected] = (await bus.request('uo:inspect', { elements: [tool.element] })) ?? [];
      const computed = await bus.request('uo:computed', {
        elements: [tool.element],
        properties: ['left', 'top', 'width', 'height'],
        fromTextRun: false,
      });
      if (!alive) return;
      let path: string | undefined;
      try {
        const entry = edit.session.canvas.element(tool.frame, tool.element);
        path = entry.children.find(
          (id) => edit.session.canvas.element(tool.frame, id).tag === 'path',
        );
      } catch {
        path = undefined;
      }
      if (!info || !path) {
        edit.set({ tool: null });
        return;
      }
      const v = computed?.[0]?.values ?? {};
      const r = ((inspected?.rotation ?? 0) * Math.PI) / 180;
      const ready: Loaded = {
        info,
        screen: info.screenMatrix as Matrix,
        box: { x: px(v['left']), y: px(v['top']), width: px(v['width']), height: px(v['height']) },
        turn: [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)],
        path,
      };
      const parsed = parsePath(info.d);
      latest.current = { subs: parsed, loaded: ready };
      setLoaded(ready);
      setSubs(parsed);
    })();
    const leave = () => {
      if (left) return;
      left = true;
      const { subs: now, loaded: l } = latest.current;
      if (changed.current && l) {
        const group = l.info.groupBox
          ? { width: l.info.groupBox.width, height: l.info.groupBox.height }
          : null;
        const save = savePath(
          now,
          l.info.layoutMatrix as Matrix,
          l.box,
          l.info.paint.strokeWidth,
          l.turn,
          group,
          l.info.paint.scalingStroke,
        );
        if (save) {
          const frame = tool.frame;
          // The new `d` already holds the path's own transform: it goes, or it would apply twice.
          const own = (() => {
            try {
              return edit.session.canvas.element(frame, l.path).attributes;
            } catch {
              return [];
            }
          })();
          const pathStyles: Record<string, string | null> = {};
          if (/(^|;)\s*transform\s*:/i.test(own.find((a) => a.name === 'style')?.value ?? ''))
            pathStyles['transform'] = null;
          if (save.strokeWidth !== undefined) pathStyles['stroke-width'] = `${save.strokeWidth}px`;
          const ops: Op[] = [
            { type: 'setAttribute', frame, element: l.path, name: 'd', value: save.d },
            ...(own.some((a) => a.name === 'transform')
              ? [
                  {
                    type: 'setAttribute' as const,
                    frame,
                    element: l.path,
                    name: 'transform',
                    value: undefined,
                  },
                ]
              : []),
            ...(Object.keys(pathStyles).length > 0
              ? [{ type: 'setStyle' as const, frame, element: l.path, styles: pathStyles }]
              : []),
            {
              type: 'setAttribute',
              frame,
              element: tool.element,
              name: 'viewBox',
              value: save.viewBox,
            },
            {
              type: 'setAttribute',
              frame,
              element: tool.element,
              name: 'preserveAspectRatio',
              value: 'none',
            },
            { type: 'setStyle', frame, element: tool.element, styles: save.styles },
          ];
          edit.applyLive(frame, ops);
        }
      }
      void bus.request('uo:path', { element: tool.element, editing: false });
    };
    const keys = (e: KeyboardEvent) => {
      if (!inEditorOf(edit.stage.element, e)) return;
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        leave();
        if (edit.state.tool?.element === tool.element) edit.set({ tool: null });
      }
    };
    // A press outside the stage (the panels) leaves too; the stage's own presses pick.
    const outside = (e: PointerEvent) => {
      if (isEventIn(edit.stage.element, e)) return;
      leave();
      if (edit.state.tool?.element === tool.element) edit.set({ tool: null });
    };
    window.addEventListener('keydown', keys, true);
    window.addEventListener('pointerdown', outside, true);
    return () => {
      alive = false;
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('pointerdown', outside, true);
      leave();
    };
  }, [edit, tool, changed, latest]);

  // Backspace and Delete remove the chosen anchors.
  useEffect(() => {
    const remove = (e: KeyboardEvent) => {
      if ((e.key !== 'Backspace' && e.key !== 'Delete') || chosen.length === 0) return;
      if (!inEditorOf(edit.stage.element, e)) return;
      e.preventDefault();
      e.stopPropagation();
      const next = deleteAnchors(latest.current.subs, chosen);
      changed.current = true;
      latest.current = { ...latest.current, subs: next };
      setSubs(next);
      setChosen([]);
    };
    window.addEventListener('keydown', remove, true);
    return () => window.removeEventListener('keydown', remove, true);
  }, [chosen, changed, latest, edit]);

  if (!loaded) return null;
  const view: Matrix = [
    loaded.screen[0] * zoom,
    loaded.screen[1] * zoom,
    loaded.screen[2] * zoom,
    loaded.screen[3] * zoom,
    loaded.screen[4] * zoom,
    loaded.screen[5] * zoom,
  ];
  const onScreen = (p: Point) => applyMatrix(view, p);
  const user = (clientX: number, clientY: number, svg: SVGSVGElement | null): Point | null => {
    const rect = svg?.getBoundingClientRect();
    if (!rect) return null;
    // The editor's svg is the frame's space, turned with the frame: its own CTM undoes that.
    const ctm = svg?.getScreenCTM();
    const local = ctm
      ? new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
      : { x: clientX - rect.left, y: clientY - rect.top };
    return toUser(view, { x: local.x, y: local.y });
  };

  const dragAnchor = (e: ReactPointerEvent<SVGElement>, ref: AnchorRef) => {
    e.preventDefault();
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement;
    const refs = e.shiftKey
      ? chosen.some((c) => key(c) === key(ref))
        ? chosen.filter((c) => key(c) !== key(ref))
        : [...chosen, ref]
      : chosen.some((c) => key(c) === key(ref))
        ? chosen
        : [ref];
    setChosen(refs);
    const start = user(e.clientX, e.clientY, svg);
    const from = subs;
    const origin = anchorAt(from, ref);
    const move = (m: PointerEvent) => {
      let at = user(m.clientX, m.clientY, svg);
      if (!at || !start || !origin) return;
      if (m.shiftKey) {
        const target = constrain45(origin, {
          x: origin.x + at.x - start.x,
          y: origin.y + at.y - start.y,
        });
        at = { x: start.x + target.x - origin.x, y: start.y + target.y - origin.y };
      }
      edited(moveAnchors(from, refs, at.x - start.x, at.y - start.y));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const dragHandle = (e: ReactPointerEvent<SVGElement>, ref: AnchorRef, side: 'in' | 'out') => {
    e.preventDefault();
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement;
    const from = subs;
    const anchor = anchorAt(from, ref);
    const move = (m: PointerEvent) => {
      let at = user(m.clientX, m.clientY, svg);
      if (!at || !anchor) return;
      if (m.shiftKey) at = constrain45(anchor, at);
      edited(moveHandle(from, ref, side, at, m.altKey));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const addAnchor = (e: ReactPointerEvent<SVGPathElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const at = user(e.clientX, e.clientY, e.currentTarget.ownerSVGElement);
    if (!at) return;
    const hit = nearestOnPath(subs, at);
    if (!hit) return;
    edited(insertAnchor(subs, hit.sub, hit.segment, hit.t));
  };

  const d = writePath(transformSubpaths(subs, view));
  const refs = anchors(subs);
  return (
    <svg className="cv-ed-path" role="group" aria-label="Path editor">
      <path className="cv-ed-path-outline" d={d} />
      <path className="cv-ed-path-hit" d={d} onPointerDown={addAnchor} />
      {chosen.flatMap((ref) =>
        handlesOf(subs, ref).map((h) => {
          const a = onScreen(anchorAt(subs, ref) ?? h.at);
          const p = onScreen(h.at);
          return (
            <g key={`${key(ref)}-${h.side}`}>
              <line className="cv-ed-path-arm" x1={a.x} y1={a.y} x2={p.x} y2={p.y} />
              <circle
                className="cv-ed-path-handle"
                cx={p.x}
                cy={p.y}
                r={4}
                onPointerDown={(e) => dragHandle(e, ref, h.side)}
              />
            </g>
          );
        }),
      )}
      {refs.map((ref) => {
        const at = anchorAt(subs, ref);
        if (!at) return null;
        const p = onScreen(at);
        return (
          <rect
            key={key(ref)}
            className="cv-ed-path-anchor"
            data-chosen={chosen.some((c) => key(c) === key(ref)) || undefined}
            x={p.x - 4}
            y={p.y - 4}
            width={8}
            height={8}
            onPointerDown={(e) => dragAnchor(e, ref)}
          />
        );
      })}
    </svg>
  );
}
