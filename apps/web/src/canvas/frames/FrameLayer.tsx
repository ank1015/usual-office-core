// The shown page's frames as sandboxed iframes, in design px (CANVAS-STAGE-006). The stage
// places this layer with the camera's transform.
import type { FrameEntry } from '@usual-office/core/canvas';
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useCanvasView, type CanvasSession } from '../session.ts';
import { counterZoom, ZOOM_AS_DENSITY } from '../stage/layoutZoom.ts';
import { frameHost } from './host.ts';
import { onFrameRuntime } from './runtime.ts';

let runtimeVersion = 0;
const runtimeListeners = new Set<() => void>();
onFrameRuntime(() => {
  runtimeVersion += 1;
  for (const listener of runtimeListeners) listener();
});
function subscribeRuntime(listener: () => void) {
  runtimeListeners.add(listener);
  return () => runtimeListeners.delete(listener);
}

// The generation, not the engine's revision: a reload brings a canvas whose revision may equal
// the one shown, and its frames must still be drawn again (CANVAS-IO-001).
const selectPage = (v: { page: string; generation: number }) => `${v.page}\u0000${v.generation}`;

/** The frames of the shown page that are drawn: visible ones, back first. */
export function shownFrames(session: CanvasSession, page: string): FrameEntry[] {
  return session.canvas
    .frames({ page })
    .filter((f) => !f.hidden)
    .toSorted((a, b) => a.order - b.order);
}

/** A frame's box while a drag shows it moved, before anything is applied. */
export type FramePreview = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

export const FrameLayer = memo(function FrameLayer({
  session,
  outlines,
  layoutZoom = 1,
  preview,
}: {
  session: CanvasSession;
  /** View › Outlines (CANVAS-STAGE-029): iframes are not shown. */
  outlines: boolean;
  /** The world's CSS zoom (`stage/layoutZoom.ts`). */
  layoutZoom?: number;
  /** Frames shown elsewhere while dragged. */
  preview?: ReadonlyMap<string, FramePreview> | undefined;
}) {
  const key = useCanvasView(session, selectPage);
  const page = key.slice(0, key.indexOf('\u0000'));
  const runtime = useSyncExternalStore(subscribeRuntime, () => runtimeVersion);
  const frames = shownFrames(session, page);
  // Kept in the DOM in id order, so restacking (z-index) never moves or reloads an iframe.
  const placed = frames.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (
    <div className="cv-frames" data-outlines={outlines || undefined}>
      {placed.map((f) => {
        const moved = preview?.get(f.id);
        return (
          <FrameView
            key={`${f.id}\u0000${runtime}`}
            session={session}
            frame={moved ? { ...f, ...moved } : f}
            layoutZoom={layoutZoom}
          />
        );
      })}
    </div>
  );
});

const FrameView = memo(
  function FrameView({
    session,
    frame,
    layoutZoom,
  }: {
    session: CanvasSession;
    frame: FrameEntry;
    layoutZoom: number;
  }) {
    const host = frameHost(session);
    const ref = useRef<HTMLIFrameElement>(null);
    // The iframe loads once; later changes reach the runtime as `uo:render` (no reload).
    const [html] = useState(() => {
      try {
        return host.render(frame.id).html;
      } catch {
        return '';
      }
    });
    useLayoutEffect(() => {
      const window = ref.current?.contentWindow ?? null;
      host.attach(frame.id, window, html);
      return () => host.detach(frame.id, window);
    }, [host, frame.id, html]);
    // CANVAS-EDIT-001's bleed: a standalone frame's iframe grows on every side by what the
    // runtime asks, and the runtime is told the bleed it got.
    const [bleed, setBleed] = useState(0);
    useEffect(() => {
      if (!frame.standalone) return;
      const bus = host.bus(frame.id);
      return bus.on('uo:bleed', (message) => {
        const px = Number.isFinite(message.px) ? Math.max(0, Math.min(1024, message.px)) : 0;
        setBleed(px);
        bus.send({ type: 'uo:view', bleed: px });
      });
    }, [host, frame.id, frame.standalone]);
    return (
      <div
        className="cv-frame"
        data-frame={frame.id}
        data-standalone={frame.standalone || undefined}
        style={{
          left: frame.x,
          top: frame.y,
          width: frame.width,
          height: frame.height,
          zIndex: frame.order + 1,
          transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
        }}
      >
        <iframe
          ref={ref}
          title={frame.name}
          sandbox="allow-scripts"
          srcDoc={html}
          tabIndex={-1}
          style={{
            ...(bleed && {
              left: -bleed,
              top: -bleed,
              width: frame.width + 2 * bleed,
              height: frame.height + 2 * bleed,
            }),
            // Where the iframe does not take the world's zoom as pixel density, it is undone
            // here so the document keeps its design px (doop: FrameView).
            ...(!ZOOM_AS_DENSITY &&
              layoutZoom !== 1 && {
                zoom: counterZoom(layoutZoom),
                transform: `scale(${layoutZoom})`,
                transformOrigin: '0 0',
              }),
          }}
        />
      </div>
    );
  },
  (a, b) =>
    a.session === b.session &&
    a.frame.id === b.frame.id &&
    a.frame.x === b.frame.x &&
    a.frame.y === b.frame.y &&
    a.frame.width === b.frame.width &&
    a.frame.height === b.frame.height &&
    a.frame.rotation === b.frame.rotation &&
    a.frame.order === b.frame.order &&
    a.frame.name === b.frame.name &&
    a.frame.standalone === b.frame.standalone &&
    a.layoutZoom === b.layoutZoom,
);
