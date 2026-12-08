// The shown page's frames as sandboxed iframes, in design px (CANVAS-STAGE-006). The stage
// places this layer with the camera's transform.
import type { FrameEntry } from '@usual-office/core/canvas';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { serveScriptLinks } from '../links/scriptLinks.ts';
import { usePageFrames } from '../mirror.ts';
import { useCanvasView, type CanvasSession } from '../session.ts';
import { counterZoom, ZOOM_AS_DENSITY } from '../stage/layoutZoom.ts';
import { frameHost, type MountedRender } from './host.ts';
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

const selectPageId = (v: { page: string }) => v.page;

/** The frames of the shown page that are drawn: visible ones, back first. */
export function shownFrames(session: CanvasSession, page: string): FrameEntry[] {
  return session.mirror
    .framesOnPage(page)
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
  const page = useCanvasView(session, selectPageId);
  const pageFrames = usePageFrames(session, page);
  const runtime = useSyncExternalStore(subscribeRuntime, () => runtimeVersion);
  // Kept in the DOM in id order, so restacking (z-index) never moves or reloads an iframe.
  const placed = useMemo(
    () =>
      pageFrames
        .filter((f) => !f.hidden)
        .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [pageFrames],
  );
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

/** Remounts of one frame within 10 s before it is left disconnected. */
const REMOUNTS = 5;

function renderedInitial(
  host: ReturnType<typeof frameHost>,
  frame: string,
): MountedRender | string {
  try {
    return host.renderInitial(frame);
  } catch {
    return '';
  }
}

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
    // The iframe loads once; later changes reach the runtime as `uo:render` (no reload). When its
    // document is replaced (a navigation), a new iframe loads from the render form.
    const [mount, setMount] = useState(() => ({
      n: 0,
      initial: renderedInitial(host, frame.id),
    }));
    const remounts = useRef<number[]>([]);
    useEffect(
      () =>
        host.onNavigated(frame.id, () => {
          // A design that navigates on every load is left disconnected after a few tries.
          const now = Date.now();
          remounts.current = [...remounts.current.filter((t) => now - t < 10_000), now];
          if (remounts.current.length > REMOUNTS) return;
          setMount((m) => ({ n: m.n + 1, initial: renderedInitial(host, frame.id) }));
        }),
      [host, frame.id],
    );
    useLayoutEffect(() => {
      const window = ref.current?.contentWindow ?? null;
      host.attach(frame.id, window, mount.initial);
      return () => host.detach(frame.id, window);
    }, [host, frame.id, mount]);
    const srcDoc = typeof mount.initial === 'string' ? mount.initial : mount.initial.srcDoc;
    // The page's `usual.links` reads through the editor (HTML-DATA-002).
    useEffect(() => serveScriptLinks(session, host.bus(frame.id)), [session, host, frame.id]);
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
          key={mount.n}
          ref={ref}
          title={frame.name}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          onLoad={(event) => host.loaded(frame.id, event.currentTarget.contentWindow)}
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
