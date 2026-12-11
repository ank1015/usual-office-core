// The crop editor (CANVAS-EDIT-034): the whole picture faded with the crop box over it. Drag pans
// (the centre snaps within 6 px; Option frees it), the handles and the slider zoom, Enter or a
// click outside applies, Escape cancels.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import {
  CENTRE_SNAP,
  panPicture,
  sliderOf,
  zoomOf,
  zoomOfSlider,
  zoomPicture,
} from '../runtime/cropMath.ts';
import type { CropStart, Rect } from '../runtime/protocol.ts';
import type { EditController, EditState } from './controller.ts';
import { inEditorOf } from '../inEditor.ts';

type Tool = NonNullable<EditState['tool']>;

export function CropEditor({
  edit,
  tool,
  zoom,
}: {
  edit: EditController;
  tool: Tool;
  zoom: number;
}) {
  const [start, setStart] = useState<CropStart | null>(null);
  const [picture, setPicture] = useState<Rect | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const latest = useRef<Rect | null>(null);
  const place = (next: Rect) => {
    latest.current = next;
    setPicture(next);
  };

  useEffect(() => {
    const bus = edit.bus(tool.frame);
    let alive = true;
    done.current = false;
    void bus.request('uo:crop', { element: tool.element, phase: 'begin' }).then((reply) => {
      if (!alive) return;
      if (!reply?.start) {
        edit.set({ tool: null });
        return;
      }
      setStart(reply.start);
      latest.current = reply.start.picture;
      setPicture(reply.start.picture);
    });
    /** Ends the crop; `close` leaves the tool, which an unmount does not (StrictMode remounts). */
    const finish = async (apply: boolean, close = true) => {
      if (done.current) return;
      done.current = true;
      const crop = latest.current;
      const reply = await bus.request('uo:crop', {
        element: tool.element,
        phase: apply && crop ? 'commit' : 'cancel',
        ...(apply && crop && { crop: { picture: crop } }),
      });
      edit.applyLive(tool.frame, reply?.ops ?? []);
      if (close && edit.state.tool?.element === tool.element) edit.set({ tool: null });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (!inEditorOf(edit.stage.element, e)) return;
      e.preventDefault();
      e.stopPropagation();
      void finish(e.key === 'Enter');
    };
    // A press anywhere else applies: on the stage it does nothing more; on the panels it goes on.
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (root.current?.contains(target)) return;
      if (edit.stage.element?.contains(target)) {
        e.stopPropagation();
        e.preventDefault();
      }
      void finish(true);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', outside, true);
    return () => {
      alive = false;
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', outside, true);
      void finish(false, false);
    };
  }, [edit, tool, done, latest, root]);

  if (!start || !picture) return null;
  const k = start.box.width / Math.max(1, start.layout.width);
  const box = start.box;
  const shown = {
    left: (box.x + picture.x * k) * zoom,
    top: (box.y + picture.y * k) * zoom,
    width: picture.width * k * zoom,
    height: picture.height * k * zoom,
  };
  const scale = k * zoom;

  const pan = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY, picture };
    const move = (m: PointerEvent) => {
      place(
        panPicture(
          from.picture,
          (m.clientX - from.x) / scale,
          (m.clientY - from.y) / scale,
          start.layout,
          start.natural,
          m.altKey ? 0 : CENTRE_SNAP / k,
        ),
      );
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const handle = (e: ReactPointerEvent, sx: number, sy: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY, picture };
    const z0 = zoomOf(from.picture, start.layout, start.natural);
    // The opposite corner stays where it is, as far as covering the box allows.
    const about = {
      x: from.picture.x + (sx < 0 ? from.picture.width : sx > 0 ? 0 : from.picture.width / 2),
      y: from.picture.y + (sy < 0 ? from.picture.height : sy > 0 ? 0 : from.picture.height / 2),
    };
    const move = (m: PointerEvent) => {
      const dx = ((m.clientX - from.x) / scale) * sx;
      const dy = ((m.clientY - from.y) / scale) * sy;
      const grow = Math.max(
        sx === 0 ? -Infinity : (from.picture.width + dx) / from.picture.width,
        sy === 0 ? -Infinity : (from.picture.height + dy) / from.picture.height,
      );
      place(zoomPicture(from.picture, z0 * grow, start.layout, start.natural, about));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const zoomNow = zoomOf(picture, start.layout, start.natural);
  const handles: [number, number][] = [
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
  ];
  return (
    <div ref={root} className="cv-ed-crop" role="group" aria-label="Crop">
      <img className="cv-ed-crop-faded" src={start.src} alt="" style={shown} draggable={false} />
      <div
        className="cv-ed-crop-box"
        style={{
          left: box.x * zoom,
          top: box.y * zoom,
          width: box.width * zoom,
          height: box.height * zoom,
        }}
      >
        <img
          src={start.src}
          alt=""
          draggable={false}
          style={{ ...shown, left: shown.left - box.x * zoom, top: shown.top - box.y * zoom }}
        />
      </div>
      <div className="cv-ed-crop-picture" style={shown} onPointerDown={pan}>
        {handles.map(([sx, sy]) => (
          <div
            key={`${sx},${sy}`}
            className="cv-ed-grip"
            style={{
              left: `${(sx + 1) * 50}%`,
              top: `${(sy + 1) * 50}%`,
            }}
            onPointerDown={(e) => handle(e, sx, sy)}
          />
        ))}
      </div>
      <input
        className="cv-ed-crop-zoom"
        type="range"
        aria-label="Zoom"
        min={0}
        max={1}
        step={0.001}
        value={sliderOf(zoomNow)}
        style={{ left: box.x * zoom, top: (box.y + box.height) * zoom + 10 }}
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) =>
          place(
            zoomPicture(
              picture,
              zoomOfSlider(Number(e.currentTarget.value)),
              start.layout,
              start.natural,
            ),
          )
        }
      />
    </div>
  );
}
