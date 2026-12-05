// Drawing a shape or text box chosen on Insert: the pointer is a crosshair over the cells, a drag
// draws it (Shift: a square, or a line at 45° steps), a click puts one of Excel's default size
// there. The new drawing is selected; a text box takes the keyboard for its text. Escape stops.

import type { DrawingContent } from '@usual-office/core/sheets';
import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { useEditor } from '../../editor.tsx';
import type { GridAxis } from '../../gridGeometry.ts';
import { anchorAt, type Box, DRAG_START, type Point, type ToSheet } from './geometry.ts';
import { type DrawRequest, editDrawingText, selectDrawing, stopDrawing } from './objectStore.ts';
import { isLine } from './shapes.ts';
import { ShapeSvg } from './ShapeSvg.tsx';

/** What a click draws: Excel's 1 in square shape, its text box a line of text tall. */
const CLICK_SIZE = { width: 96, height: 96 };
const CLICK_TEXT_BOX = { width: 144, height: 28 };

type Drawn = { box: Box; flipH: boolean; flipV: boolean };

function drawn(from: Point, to: Point, square: boolean, line: boolean): Drawn {
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  if (square) {
    if (line) {
      // To the nearest 45°.
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const length = Math.hypot(dx, dy);
      dx = Math.round(Math.cos(angle) * length);
      dy = Math.round(Math.sin(angle) * length);
    } else {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * side;
      dy = Math.sign(dy || 1) * side;
    }
  }
  return {
    box: {
      x: Math.max(0, Math.min(from.x, from.x + dx)),
      y: Math.max(0, Math.min(from.y, from.y + dy)),
      width: Math.max(1, Math.abs(dx)),
      height: Math.max(1, Math.abs(dy)),
    },
    flipH: line && dx < 0,
    flipV: line && dy < 0,
  };
}

export function DrawLayer({
  request,
  rows,
  cols,
  origin,
  toSheet,
}: {
  request: DrawRequest;
  rows: GridAxis;
  cols: GridAxis;
  origin: Point;
  toSheet: ToSheet;
}) {
  const editor = useEditor();
  const start = useRef<{ pointer: number; at: Point }>(undefined);
  const [preview, setPreview] = useState<Drawn>();
  const shape = request.kind === 'shape' ? request.shape : undefined;
  const line = shape !== undefined && isLine(shape);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopDrawing();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  function finish(result: Drawn) {
    const id = crypto.randomUUID();
    const content: DrawingContent =
      shape === undefined ? { type: 'textBox', text: '' } : { type: 'shape', shape };
    stopDrawing();
    const applied = editor.apply({
      type: 'setDrawing',
      sheet: editor.sheet,
      drawing: {
        id,
        placement: {
          type: 'overCells',
          anchor: anchorAt(rows, cols, result.box.x, result.box.y),
          width: Math.round(result.box.width),
          height: Math.round(result.box.height),
        },
        content,
        ...(result.flipH ? { flipHorizontal: true } : {}),
        ...(result.flipV ? { flipVertical: true } : {}),
      },
    });
    if (!applied) return;
    if (shape === undefined) editDrawingText(id);
    else selectDrawing(id);
  }

  function onDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) {
      stopDrawing();
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { pointer: e.pointerId, at: toSheet(e.clientX, e.clientY) };
  }

  function travel(e: PointerEvent<HTMLDivElement>) {
    const from = start.current;
    if (from?.pointer !== e.pointerId) return undefined;
    const to = toSheet(e.clientX, e.clientY);
    if (Math.hypot(to.x - from.at.x, to.y - from.at.y) * editor.zoom < DRAG_START) return null;
    return drawn(from.at, to, e.shiftKey, line);
  }

  return (
    <div
      className="insert-draw-layer"
      role="application"
      aria-label={`Draw ${shape ?? 'Text Box'}`}
      onPointerDown={onDown}
      onPointerMove={(e) => {
        const next = travel(e);
        if (next) setPreview(next);
      }}
      onPointerUp={(e) => {
        const next = travel(e);
        const from = start.current;
        start.current = undefined;
        setPreview(undefined);
        if (next === undefined || from === undefined) return;
        if (next !== null) {
          finish(next);
          return;
        }
        const size = shape === undefined ? CLICK_TEXT_BOX : CLICK_SIZE;
        finish({
          box: { ...from.at, width: size.width, height: line ? 1 : size.height },
          flipH: false,
          flipV: false,
        });
      }}
    >
      {preview === undefined ? null : (
        <div
          className="insert-draw-preview"
          style={{
            left: origin.x + preview.box.x,
            top: origin.y + preview.box.y,
            width: preview.box.width,
            height: preview.box.height,
            transform: `scale(${preview.flipH ? -1 : 1}, ${preview.flipV ? -1 : 1})`,
          }}
        >
          {shape === undefined ? (
            <div className="insert-text-box" />
          ) : (
            <ShapeSvg shape={shape} width={preview.box.width} height={preview.box.height} />
          )}
        </div>
      )}
    </div>
  );
}
