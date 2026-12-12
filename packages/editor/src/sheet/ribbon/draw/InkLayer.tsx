import { useCallback, useEffect, useRef, type PointerEvent as ReactPointer } from 'react';
import { useEditor } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { addDrawing, drawingPlacement } from '../insert/drawingActions.ts';
import type { Point, ToSheet } from '../insert/geometry.ts';
import { normalizedPoints, strokeBounds } from './InkStroke.tsx';
import { selectTool, useInkTools } from './tools.ts';
import { inEditor, surfaceOf } from '../../scope.ts';
import { elementsAt } from '../../../shadow.ts';

type Gesture = {
  pointer: number;
  points: Point[];
  lastClient: Point;
  erased: Map<string, HTMLElement>;
};

function eraseBetween(layer: Element, a: Point, b: Point, erased: Gesture['erased']) {
  const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3));
  for (let i = 1; i <= count; i++) {
    const x = a.x + ((b.x - a.x) * i) / count,
      y = a.y + ((b.y - a.y) * i) / count;
    for (const el of elementsAt(layer, x, y)) {
      if (!el.hasAttribute('data-ink-hit')) continue;
      const frame = el.closest<HTMLElement>('[data-drawing-id]');
      const id = frame?.dataset.drawingId;
      if (frame && id) {
        erased.set(id, frame);
        frame.dataset.erasing = 'true';
      }
    }
  }
}

export function InkLayer({
  rows,
  cols,
  toSheet,
}: {
  rows: GridAxis;
  cols: GridAxis;
  toSheet: ToSheet;
}) {
  const editor = useEditor();
  const { tool, touch, pens } = useInkTools();
  const pen = tool === 'eraser' || tool === 'select' ? undefined : pens[tool];
  const gesture = useRef<Gesture>(undefined);
  const preview = useRef<SVGPolylineElement>(null);
  const cancel = useCallback(() => {
    for (const el of gesture.current?.erased.values() ?? []) delete el.dataset.erasing;
    gesture.current = undefined;
    preview.current?.points.clear();
  }, []);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        inEditor(editor.scope, e) &&
        !surfaceOf(editor.scope).querySelector(
          'dialog[open], .x-menu:popover-open, [role="dialog"]:popover-open, .sheet-key-tips:popover-open',
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
        selectTool(editor.scope, 'select');
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      cancel();
    };
  }, [cancel, editor.scope]);
  function sample(e: ReactPointer<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const event of [...events, e.nativeEvent]) {
      const client = { x: event.clientX, y: event.clientY };
      if (tool === 'eraser') eraseBetween(e.currentTarget, g.lastClient, client, g.erased);
      else {
        const p = toSheet(client.x, client.y);
        const last = g.points.at(-1);
        if (last && last.x === p.x && last.y === p.y) continue;
        if (g.points.length >= 65_536) {
          g.points = g.points.filter((_, i) => i % 2 === 0);
          const list = preview.current?.points;
          if (list) for (let i = list.length - 1; i > 0; i -= 2) list.removeItem(i);
        }
        g.points.push(p);
        const line = preview.current;
        const pt = line?.ownerSVGElement?.createSVGPoint();
        if (pt && line) {
          pt.x = (client.x - rect.left) / editor.zoom;
          pt.y = (client.y - rect.top) / editor.zoom;
          line.points.appendItem(pt);
        }
      }
      g.lastClient = client;
    }
  }
  function down(e: ReactPointer<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || gesture.current || (e.pointerType === 'touch' && !touch))
      return;
    e.preventDefault();
    e.stopPropagation();
    editor.focusGrid();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      pointer: e.pointerId,
      points: [],
      lastClient: { x: e.clientX, y: e.clientY },
      erased: new Map(),
    };
    sample(e);
  }
  function up(e: ReactPointer<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    sample(e);
    if (tool === 'eraser' && g.erased.size) {
      editor.apply(
        [...g.erased.keys()].map((id) => ({ type: 'removeDrawing', sheet: editor.sheet, id })),
      );
    } else if (pen && g.points.length) {
      const box = strokeBounds(g.points, pen.width);
      const rtl = !!e.currentTarget.closest('.grid[data-direction="rtl"]');
      addDrawing(
        editor,
        {
          type: 'ink',
          tool: tool === 'highlighter' ? 'highlighter' : 'pen',
          ...pen,
          points: normalizedPoints(g.points, box, rtl),
        },
        drawingPlacement(rows, cols, box),
        {},
        false,
      );
    }
    cancel();
  }
  return (
    <div
      role="application"
      aria-label={tool === 'eraser' ? 'Erase ink' : 'Draw ink'}
      className="insert-draw-layer ink-layer"
      style={{ touchAction: touch ? 'none' : 'pan-x pan-y' }}
      onPointerDown={down}
      onPointerMove={sample}
      onPointerUp={up}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <svg aria-hidden="true" width="100%" height="100%">
        <polyline
          ref={preview}
          fill="none"
          stroke={pen?.color}
          strokeWidth={pen?.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={tool === 'highlighter' ? 0.45 : 1}
        />
      </svg>
    </div>
  );
}
