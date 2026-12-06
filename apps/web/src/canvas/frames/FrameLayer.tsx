// The shown page's frames as sandboxed iframes, in design px (CANVAS-STAGE-006). The stage
// places this layer with the camera's transform.
import type { FrameEntry } from '@usual-office/core/canvas';
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useCanvasView, type CanvasSession } from '../session.ts';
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

const selectPage = (v: { page: string; revision: number }) => `${v.page}\u0000${v.revision}`;

/** The frames of the shown page that are drawn: visible ones, back first. */
export function shownFrames(session: CanvasSession, page: string): FrameEntry[] {
  return session.canvas
    .frames({ page })
    .filter((f) => !f.hidden)
    .toSorted((a, b) => a.order - b.order);
}

export const FrameLayer = memo(function FrameLayer({
  session,
  outlines,
}: {
  session: CanvasSession;
  /** View › Outlines (CANVAS-STAGE-029): iframes are not shown. */
  outlines: boolean;
}) {
  const key = useCanvasView(session, selectPage);
  const page = key.slice(0, key.indexOf('\u0000'));
  const runtime = useSyncExternalStore(subscribeRuntime, () => runtimeVersion);
  const frames = shownFrames(session, page);
  // Kept in the DOM in id order, so restacking (z-index) never moves or reloads an iframe.
  const placed = frames.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (
    <div className="cv-frames" data-outlines={outlines || undefined}>
      {placed.map((f) => (
        <FrameView key={`${f.id}\u0000${runtime}`} session={session} frame={f} />
      ))}
    </div>
  );
});

const FrameView = memo(
  function FrameView({ session, frame }: { session: CanvasSession; frame: FrameEntry }) {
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
        <iframe ref={ref} title={frame.name} sandbox="allow-scripts" srcDoc={html} tabIndex={-1} />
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
    a.frame.standalone === b.frame.standalone,
);
