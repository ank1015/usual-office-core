// The rulers and ruler guides (CANVAS-STAGE-019, -020): 20 px bands along the stage's top and
// left, measured from the selection's top-left; guides dragged out of them, moved, and dropped
// back to remove them.
import { memo, useState } from 'react';

import { usePageGuides } from '../mirror.ts';
import { useCanvasCamera, useCanvasSession } from '../session.ts';
import { toDesign, unionBox, type Point } from './camera.ts';
import { useStageOverlay, type StageController } from './controller.ts';
import { newId, pageFrames, selectedFrames } from './frames.ts';
import { follow, SNAP_PX } from './gestures.ts';
import { nearestSnap, shownBox } from './geometry.ts';
import { RULER_SIZE, rulerLabel, rulerTicks } from './rulerTicks.ts';

type Axis = 'vertical' | 'horizontal';

/** The rulers' origin: the selection's top-left, else the design origin. */
function originOf(stage: StageController): Point & { box?: ReturnType<typeof unionBox> } {
  // The selection is the picked elements while there are some (their box once the frame said it).
  const box =
    (stage.session.view.picked ? stage.pickedBox?.() : undefined) ??
    unionBox(selectedFrames(stage.session).map((f) => shownBox(f)));
  return box ? { x: box.x, y: box.y, box } : { x: 0, y: 0 };
}

/** A guide's place while dragged: snapped to frame edges and centres unless ⌥, whole px. */
function guideAt(stage: StageController, axis: Axis, client: PointerEvent): number {
  const session = stage.session;
  const camera = session.view.camera;
  const p = toDesign(camera, stage.toStage(client));
  const value = axis === 'vertical' ? p.x : p.y;
  if (!client.altKey) {
    const boxes = pageFrames(session)
      .filter((f) => !f.hidden)
      .map((f) => shownBox(f));
    const snap = nearestSnap(
      [value],
      { boxes, vertical: [], horizontal: [] },
      axis === 'vertical' ? 'x' : 'y',
      SNAP_PX / camera.zoom,
    );
    if (snap) return Math.round(snap.at);
  }
  return Math.round(value);
}

/** Whether a client point is over the ruler a guide of this axis is dropped on. */
function onRuler(stage: StageController, axis: Axis, e: PointerEvent): boolean {
  const p = stage.toStage(e);
  return axis === 'vertical' ? p.x < RULER_SIZE : p.y < RULER_SIZE;
}

/** Drags a guide out of a ruler, or moves one; one batch on release. */
function dragGuide(
  stage: StageController,
  e: PointerEvent,
  axis: Axis,
  guide?: { id: string; at: number },
) {
  const session = stage.session;
  const start = { x: e.clientX, y: e.clientY };
  let dragging = false;
  let at = guide?.at ?? 0;
  if (guide) stage.guide = guide.id;
  follow(e.pointerId, {
    move: (m) => {
      if (!dragging && Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) < 3) return;
      dragging = true;
      at = guideAt(stage, axis, m);
      stage.setOverlay({ guide: { axis, at, id: guide?.id } });
    },
    up: (u) => {
      stage.setOverlay({ guide: undefined });
      if (!dragging) return;
      const dropped = onRuler(stage, axis, u);
      if (guide) {
        if (dropped) session.apply({ type: 'removeGuide', guide: guide.id });
        else if (at !== guide.at) session.apply({ type: 'moveGuide', guide: guide.id, at });
      } else if (!dropped)
        session.apply({ type: 'addGuide', id: newId('g'), page: session.view.page, axis, at });
    },
    cancel: () => stage.setOverlay({ guide: undefined }),
  });
}

/** About how wide a ruler label is drawn at 10 px. */
function labelWidth(text: string): number {
  return text.length * 6;
}

export const Rulers = memo(function Rulers({ stage }: { stage: StageController }) {
  const session = stage.session;
  const view = useCanvasSession(session);
  const camera = useCanvasCamera(session);
  const { guide: moving } = useStageOverlay(
    stage,
    (o) => ({ guide: o.guide, pickedTick: o.pickedTick }),
    (a, b) => a.guide === b.guide && a.pickedTick === b.pickedTick,
  );
  const [chosen, setChosen] = useState<string>();
  const rect = stage.rect();
  const width = rect?.width ?? 0,
    height = rect?.height ?? 0;
  const origin = originOf(stage);
  const box = origin.box;
  // Design values at the bands' ends, from the origin.
  const x0 = (RULER_SIZE - camera.x) / camera.zoom - origin.x,
    x1 = (width - camera.x) / camera.zoom - origin.x;
  const y0 = (RULER_SIZE - camera.y) / camera.zoom - origin.y,
    y1 = (height - camera.y) / camera.zoom - origin.y;
  const top = rulerTicks(x0, x1, camera.zoom);
  const left = rulerTicks(y0, y1, camera.zoom);
  const sx = (v: number) => camera.x + (v + origin.x) * camera.zoom;
  const sy = (v: number) => camera.y + (v + origin.y) * camera.zoom;
  const guides = usePageGuides(session, view.page);
  return (
    <>
      {guides.map((g) => {
        if (moving?.id === g.id) return null;
        const vertical = g.axis === 'vertical';
        const at = vertical ? camera.x + g.at * camera.zoom : camera.y + g.at * camera.zoom;
        return (
          <div
            key={g.id}
            className="cv-guide"
            data-axis={g.axis}
            data-chosen={chosen === g.id && stage.guide === g.id ? '' : undefined}
            style={vertical ? { left: at - 3 } : { top: at - 3 }}
            onPointerDown={(e) => {
              if (e.button !== 0 || session.viewing) return;
              e.stopPropagation();
              e.preventDefault();
              stage.element?.focus({ preventScroll: true });
              setChosen(g.id);
              dragGuide(stage, e.nativeEvent, g.axis, g);
            }}
          />
        );
      })}
      {moving ? (
        <>
          <div
            className="cv-guide"
            data-axis={moving.axis}
            data-chosen=""
            style={
              moving.axis === 'vertical'
                ? { left: camera.x + moving.at * camera.zoom - 3 }
                : { top: camera.y + moving.at * camera.zoom - 3 }
            }
          />
          <div
            className="cv-guide-badge"
            style={
              moving.axis === 'vertical'
                ? { left: camera.x + moving.at * camera.zoom + 6, top: RULER_SIZE + 6 }
                : { top: camera.y + moving.at * camera.zoom + 6, left: RULER_SIZE + 6 }
            }
          >
            {rulerLabel(moving.at - (moving.axis === 'vertical' ? origin.x : origin.y))}
          </div>
        </>
      ) : null}
      <svg
        className="cv-ruler cv-ruler-top"
        role="presentation"
        width={width}
        height={RULER_SIZE}
        onPointerDown={(e) => {
          if (e.button !== 0 || session.viewing) return;
          e.stopPropagation();
          e.preventDefault();
          dragGuide(stage, e.nativeEvent, 'horizontal');
        }}
      >
        {box ? (
          <rect
            className="cv-ruler-extent"
            x={sx(0)}
            y={0}
            width={box.width * camera.zoom}
            height={RULER_SIZE}
          />
        ) : null}
        {top.minor.map((v) => (
          <line key={`m${v}`} x1={sx(v)} x2={sx(v)} y1={RULER_SIZE - 4} y2={RULER_SIZE} />
        ))}
        {top.major.map((v) => {
          // A label the selection's edge labels would cover is left out.
          const from = sx(v) + 3;
          const to = from + labelWidth(rulerLabel(v));
          const covered =
            box !== undefined &&
            ((from < sx(0) + 3 + labelWidth('0') + 4 && to > sx(0) - 1) ||
              (from < sx(box.width) + 1 &&
                to > sx(box.width) - 3 - labelWidth(rulerLabel(box.width)) - 4));
          return (
            <g key={v}>
              <line x1={sx(v)} x2={sx(v)} y1={RULER_SIZE - 8} y2={RULER_SIZE} />
              {covered ? null : (
                <text x={from} y={10}>
                  {rulerLabel(v)}
                </text>
              )}
            </g>
          );
        })}
        {box ? (
          <>
            <text className="cv-ruler-edge" x={sx(0) + 3} y={10}>
              0
            </text>
            <text className="cv-ruler-edge" x={sx(box.width) - 3} y={10} textAnchor="end">
              {rulerLabel(box.width)}
            </text>
          </>
        ) : null}
      </svg>
      <svg
        className="cv-ruler cv-ruler-left"
        role="presentation"
        width={RULER_SIZE}
        height={height}
        onPointerDown={(e) => {
          if (e.button !== 0 || session.viewing) return;
          e.stopPropagation();
          e.preventDefault();
          dragGuide(stage, e.nativeEvent, 'vertical');
        }}
      >
        {box ? (
          <rect
            className="cv-ruler-extent"
            x={0}
            y={sy(0)}
            width={RULER_SIZE}
            height={box.height * camera.zoom}
          />
        ) : null}
        {left.minor.map((v) => (
          <line key={`m${v}`} y1={sy(v)} y2={sy(v)} x1={RULER_SIZE - 4} x2={RULER_SIZE} />
        ))}
        {left.major.map((v) => (
          <g key={v}>
            <line y1={sy(v)} y2={sy(v)} x1={RULER_SIZE - 8} x2={RULER_SIZE} />
            <text x={10} y={sy(v) + 3} transform={`rotate(-90 10 ${sy(v) + 3})`}>
              {rulerLabel(v)}
            </text>
          </g>
        ))}
      </svg>
      <div className="cv-ruler-corner" />
    </>
  );
});
