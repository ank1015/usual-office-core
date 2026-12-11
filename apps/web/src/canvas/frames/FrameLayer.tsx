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
import { useCanvasView, type Camera, type CanvasSession, type CanvasView } from '../session.ts';
import { stageOf } from '../stage/controller.ts';
import { shownBox } from '../stage/geometry.ts';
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

const selectPageId = (v: CanvasView) => v.page;
const selectSelection = (v: CanvasView) => v.selection;
const selectPickedFrame = (v: CanvasView) => v.picked?.frame;

/** Screen-px overscan margin around the stage viewport for smooth pan-in before mounting iframes. */
export const VIRTUAL_MARGIN_PX = 600;

/**
 * Pure viewport-intersection predicate for frame iframe virtualization.
 * Returns `true` when the frame's screen-projected bounding box intersects the expanded stage
 * viewport `[-marginPx, -marginPx, width + marginPx, height + marginPx]`.
 */
export function frameInViewport(
  frame: Pick<FrameEntry, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  camera: Camera,
  viewport: { width: number; height: number },
  marginPx = VIRTUAL_MARGIN_PX,
): boolean {
  if (viewport.width <= 0 || viewport.height <= 0) return true;
  const box = shownBox(frame);
  const left = camera.x + box.x * camera.zoom;
  const top = camera.y + box.y * camera.zoom;
  const right = left + box.width * camera.zoom;
  const bottom = top + box.height * camera.zoom;
  return (
    right >= -marginPx &&
    left <= viewport.width + marginPx &&
    bottom >= -marginPx &&
    top <= viewport.height + marginPx
  );
}

function sameStringSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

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
  const selection = useCanvasView(session, selectSelection);
  const pickedFrame = useCanvasView(session, selectPickedFrame);
  const pageFrames = usePageFrames(session, page);
  const runtime = useSyncExternalStore(subscribeRuntime, () => runtimeVersion);
  const stage = stageOf(session);
  // Kept in the DOM in id order, so restacking (z-index) never moves or reloads an iframe.
  const placed = useMemo(
    () =>
      pageFrames
        .filter((f) => !f.hidden)
        .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [pageFrames],
  );
  const computeVisible = (camera: Camera): Set<string> => {
    const visible = new Set<string>();
    const rect = stage.rect();
    const viewport = rect ? { width: rect.width, height: rect.height } : { width: 0, height: 0 };
    for (const f of placed) {
      if (session.page || frameInViewport(f, camera, viewport)) visible.add(f.id);
    }
    return visible;
  };
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(() =>
    computeVisible(session.view.camera),
  );
  const placedRef = useRef(placed);
  placedRef.current = placed;

  // Update visible set when placed frames change or camera pans/zooms across the overscan boundary.
  // Runs in `useEffect` (after parent `Stage`'s `useLayoutEffect` attaches `stage.element`) so the
  // initial viewport rect and `ResizeObserver` always see the live stage element. Only calls
  // `setState` when the set of visible frame IDs actually changes (zero re-renders during smooth pan!).
  useEffect(() => {
    const sync = (camera: Camera) => {
      const rect = stage.rect();
      const viewport = rect ? { width: rect.width, height: rect.height } : { width: 0, height: 0 };
      const next = new Set<string>();
      for (const f of placedRef.current) {
        if (session.page || frameInViewport(f, camera, viewport)) next.add(f.id);
      }
      setVisibleIds((prev) => (sameStringSet(prev, next) ? prev : next));
    };
    sync(session.view.camera);
    let raf = 0;
    const stopCamera = session.onCamera((camera) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        sync(session.view.camera);
      });
      void camera;
    });
    const el = stage.element;
    const ro =
      el && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => sync(session.view.camera))
        : undefined;
    if (el) ro?.observe(el);
    return () => {
      stopCamera();
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [session, stage, placed]);

  const activeSet = useMemo(() => {
    const set = new Set<string>(selection);
    if (pickedFrame) set.add(pickedFrame);
    return set;
  }, [selection, pickedFrame]);

  return (
    <div className="cv-frames" data-outlines={outlines || undefined}>
      {placed.map((f) => {
        const moved = preview?.get(f.id);
        const shown = moved ? { ...f, ...moved } : f;
        const mounted =
          session.page || moved !== undefined || activeSet.has(f.id) || visibleIds.has(f.id);
        if (!mounted) {
          return (
            <div
              key={`${f.id}\u0000${runtime}`}
              className="cv-frame cv-frame-virtual"
              data-frame={f.id}
              data-standalone={f.standalone || undefined}
              style={{
                left: shown.x,
                top: shown.y,
                width: shown.width,
                height: shown.height,
                zIndex: shown.order + 1,
                transform: shown.rotation ? `rotate(${shown.rotation}deg)` : undefined,
              }}
            />
          );
        }
        return (
          <FrameView
            key={`${f.id}\u0000${runtime}`}
            session={session}
            frame={shown}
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
