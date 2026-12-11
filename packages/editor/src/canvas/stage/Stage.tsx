// The stage (CANVAS-STAGE-003…021): the shown page's frames under the camera, and what is drawn
// over them at screen size: name labels, selection, grips, the size badge, the marquee, snap
// lines, guides, measurements and drafts. Presses go to the gesture for the tool.
import type { FrameEntry } from '@usual-office/core/canvas';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

import { FrameLayer } from '../frames/FrameLayer.tsx';
import { frameHost } from '../frames/host.ts';
import { pageFrameOf, pageViewOf } from '../page/pageView.ts';
import { useCanvasCamera, useCanvasSession, type Camera, type CanvasSession } from '../session.ts';
import { Slot } from '../slots.tsx';
import { clampZoom, MAX_ZOOM, toScreen, wheelFactor, type Box, type Point } from './camera.ts';
import { stageOf, useStageOverlay, type StageController } from './controller.ts';
import { drawBox, endText } from './draw.ts';
import { frameAt, pageFrames } from './frames.ts';
import { GRIPS, shownBox } from './geometry.ts';
import {
  designAt,
  marquee,
  moveFrames,
  pan,
  pressSelect,
  resizeFrame,
  rotateFrame,
  watchTouches,
  zoomTool,
} from './gestures.ts';
import { layoutZoomFor, worldTransform } from './layoutZoom.ts';
import { measure } from './measure.ts';
import { finishPath, penHover, penPress } from './pen.ts';
import { Rulers } from './Rulers.tsx';
import { pixelGridStrength, RULER_SIZE } from './rulerTicks.ts';
import { held, useHeld } from './held.ts';
import { spriteHref } from '../../ui/assets.ts';

/**
 * Whether an event is the stage's own, not that of a menu or dialog its overlays opened. A
 * context menu is a popover in the stage's DOM (shown in the top layer), and React passes events
 * up through portals: a press on either would otherwise reach the stage's handlers, and pick,
 * deselect or start a marquee under it.
 */
function inStage(e: React.SyntheticEvent<HTMLElement>): boolean {
  const target = e.target;
  return (
    target instanceof Element &&
    e.currentTarget.contains(target) &&
    !target.closest('[popover], dialog')
  );
}

export const Stage = memo(function Stage({
  session,
  outlines,
  rulers,
  pixelGrid,
  onContextMenu,
}: {
  session: CanvasSession;
  outlines: boolean;
  rulers: boolean;
  pixelGrid: boolean;
  onContextMenu: (e: React.MouseEvent, target: { frame?: string | undefined }) => void;
}) {
  const stage = stageOf(session);
  stage.rulers = rulers;
  const view = useCanvasSession(session);
  // Root Stage subscribes ONLY to cursor/background overlay flags; camera & hover live in memo leaves.
  const chrome = useStageOverlay(
    stage,
    (o) => ({ panning: o.panning, copying: o.copying, background: o.background }),
    (a, b) => a.panning === b.panning && a.copying === b.copying && a.background === b.background,
  );
  const ref = useRef<HTMLDivElement>(null);
  const keys = useHeld();

  // The first page shown is fitted once the stage has its size (CANVAS-STAGE-003).
  useLayoutEffect(() => {
    if (!ref.current) return;
    const detach = stage.attach(ref.current);
    stage.enterOnce();
    return detach;
  }, [stage]);

  // Interact gives an HTML tab's page its own keys and wheel (HTML-VIEW-002).
  const interacting = session.page && view.tool === 'interact';
  useEffect(() => {
    if (!session.page) return;
    const frame = pageFrameOf(session);
    if (frame) frameHost(session).bus(frame).send({ type: 'uo:view', interact: interacting });
  }, [session, interacting]);

  // An HTML tab's page fills the stage (HTML-VIEW-001): it follows the stage's size, inside the
  // rulers when they show.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !session.page) return;
    const pageView = pageViewOf(session);
    const inset = rulers ? RULER_SIZE : 0;
    const measureArea = () => pageView.setArea(element.clientWidth, element.clientHeight, inset);
    measureArea();
    const ro = new ResizeObserver(measureArea);
    ro.observe(element);
    return () => ro.disconnect();
  }, [session, rulers]);

  // Two fingers pinch and pan (CANVAS-STAGE-005).
  useEffect(() => (ref.current ? watchTouches(stage, ref.current) : undefined), [stage]);

  // The wheel (CANVAS-STAGE-005): pans, or zooms about the pointer; once per animation frame.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let pending = { dx: 0, dy: 0, zoom: 1, at: { x: 0, y: 0 } };
    let frame = 0;
    const flush = () => {
      frame = 0;
      const c = session.view.camera;
      const { dx, dy, zoom, at } = pending;
      pending = { dx: 0, dy: 0, zoom: 1, at };
      if (zoom !== 1) {
        const z = clampZoom(c.zoom * zoom);
        const design = { x: (at.x - c.x) / c.zoom, y: (at.y - c.y) / c.zoom };
        session.setCamera({ zoom: z, x: at.x - design.x * z - dx, y: at.y - design.y * z - dy });
      } else session.setCamera({ ...c, x: c.x - dx, y: c.y - dy });
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (session.page) {
        // An HTML tab's page scrolls, and ⌘ or Ctrl zooms it, as a browser does.
        const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? element.clientHeight : 1;
        if (e.ctrlKey || e.metaKey) {
          const pageView = pageViewOf(session);
          pageView.setZoom(pageView.state.zoom * wheelFactor(e.deltaY * scale));
          return;
        }
        const zoom = session.view.camera.zoom;
        let dx = e.deltaX * scale;
        let dy = e.deltaY * scale;
        if (e.shiftKey && dx === 0) [dx, dy] = [dy, 0];
        const pageFrame = pageFrameOf(session);
        if (pageFrame)
          frameHost(session)
            .bus(pageFrame)
            .send({ type: 'uo:view', scroll: { dx: dx / zoom, dy: dy / zoom } });
        return;
      }
      stage.land();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? element.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) {
        pending.zoom *= wheelFactor(e.deltaY * scale);
        pending.at = stage.toStage(e);
      } else if (e.shiftKey && e.deltaX === 0) pending.dx += e.deltaY * scale;
      else {
        pending.dx += e.deltaX * scale;
        pending.dy += e.deltaY * scale;
      }
      frame ||= requestAnimationFrame(flush);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', wheel);
      cancelAnimationFrame(frame);
    };
  }, [session, stage]);

  // ⌥ held with something selected measures to the frame under the pointer (CANVAS-STAGE-021).
  const pointer = useRef<{ clientX: number; clientY: number } | undefined>(undefined);
  useEffect(() => {
    if (!keys.alt || view.selection.length === 0) {
      if (stage.overlay.measure) stage.setOverlay({ measure: undefined });
      return;
    }
    const at = pointer.current;
    if (!at) return;
    stage.setOverlay({ measure: measure(session, designAt(stage, at)) });
  }, [keys.alt, view.selection, session, stage]);

  const frames = pageFrames(session, view.page);
  const shown = useMemo(() => frames.filter((f) => !f.hidden), [frames]);
  const page = session.mirror.page(view.page);
  const selected = useMemo(() => new Set(view.selection), [view.selection]);
  // An HTML tab's frame is the page itself: never outlined, gripped or measured as a frame.
  const one = useMemo(
    () =>
      view.selection.length === 1 && !session.page
        ? shown.find((f) => f.id === view.selection[0])
        : undefined,
    [view.selection, session.page, shown],
  );

  function press(e: React.PointerEvent<HTMLDivElement>) {
    if (!inStage(e)) return;
    if (e.button !== 0 && e.button !== 1) return;
    ref.current?.focus({ preventScroll: true });
    const native = e.nativeEvent;
    if (session.page) {
      pagePress(e, native);
      return;
    }
    if (e.button === 1 || held.space || view.tool === 'hand') {
      e.preventDefault();
      pan(stage, native);
      return;
    }
    if (held.z) {
      e.preventDefault();
      zoomTool(stage, native);
      return;
    }
    if (stage.overlay.text) return;
    const p = designAt(stage, native);
    if (view.tool === 'pen') {
      e.preventDefault();
      penPress(stage, native);
      return;
    }
    if (view.tool !== 'select') {
      e.preventDefault();
      drawBox(stage, native, view.tool);
      return;
    }
    const hit = frameAt(session, p);
    if (!hit) {
      if (e.pointerType === 'touch') pan(stage, native);
      else marquee(stage, native);
      return;
    }
    if (stage.framePress?.({ frame: hit, point: p, event: native })) return;
    e.preventDefault();
    if (pressSelect(session, hit.id, e.shiftKey)) moveFrames(stage, native, hit);
  }

  // An HTML tab's page (HTML-VIEW-002): presses pick and edit elements, the drawing tools add
  // them, and nothing selects, moves or resizes the page's frame.
  function pagePress(e: React.PointerEvent<HTMLDivElement>, native: PointerEvent) {
    if (view.tool === 'interact' || stage.overlay.text) return;
    const p = designAt(stage, native);
    const hit = frameAt(session, p);
    if (view.tool !== 'select') {
      if (!hit) return;
      e.preventDefault();
      drawBox(stage, native, view.tool);
      return;
    }
    if (hit && stage.framePress?.({ frame: hit, point: p, event: native })) return;
    e.preventDefault();
    session.pick(null);
  }

  function hover(e: React.PointerEvent<HTMLDivElement>) {
    if (!inStage(e)) return;
    pointer.current = { clientX: e.clientX, clientY: e.clientY };
    if (view.tool === 'pen') penHover(stage, e.nativeEvent);
    if (e.buttons !== 0) return;
    const p = designAt(stage, e.nativeEvent);
    const hit = session.page ? undefined : frameAt(session, p)?.id;
    if (hit !== stage.overlay.hover) stage.setOverlay({ hover: hit });
    if (held.alt && view.selection.length > 0) stage.setOverlay({ measure: measure(session, p) });
  }

  const cursor = chrome.panning
    ? 'grabbing'
    : held.space || view.tool === 'hand'
      ? 'grab'
      : held.z
        ? keys.alt
          ? 'zoom-out'
          : 'zoom-in'
        : chrome.copying
          ? 'copy'
          : view.tool === 'select'
            ? 'default'
            : view.tool === 'text'
              ? 'text'
              : 'crosshair';
  const style: CSSProperties = {
    background: chrome.background ?? page?.background ?? '#f5f5f5',
    cursor,
  };

  return (
    <div
      ref={ref}
      className="cv-stage"
      role="region"
      aria-label="Stage"
      tabIndex={0}
      data-tool={view.tool}
      data-page={session.page || undefined}
      style={style}
      onPointerDown={press}
      onPointerMove={hover}
      onPointerLeave={() => {
        if (stage.overlay.hover !== undefined) stage.setOverlay({ hover: undefined });
      }}
      onContextMenu={(e) => {
        if (!inStage(e)) return;
        e.preventDefault();
        // A frame's name label stands for its frame.
        const label =
          e.target instanceof Element
            ? e.target.closest<HTMLElement>('.cv-label')?.dataset['frame']
            : undefined;
        const hit = label ?? frameAt(session, designAt(stage, e.nativeEvent), { locked: true })?.id;
        onContextMenu(e, { frame: hit });
      }}
    >
      {/* Under the frames: a label never covers another frame's content. */}
      {!session.page ? <StageLabels stage={stage} shown={shown} selected={selected} /> : null}
      <StageWorld session={session} stage={stage} outlines={outlines} />
      {pixelGrid ? <StagePixelGrid session={session} /> : null}
      <StageSvgOverlay
        stage={stage}
        shown={shown}
        selected={selected}
        outlines={outlines}
        isPage={session.page}
      />
      {one && !one.locked && !session.viewing && !view.picked ? (
        <StageGrips stage={stage} frame={one} />
      ) : null}
      {(view.picked && !interacting) || one ? (
        <StageSizeBadge
          stage={stage}
          picked={view.picked && !interacting ? view.picked : null}
          one={one}
        />
      ) : null}
      <StageTextDraft stage={stage} />
      <div className="cv-stage-overlay">
        <Slot name="stage.overlay" session={session} />
      </div>
      <StagePenHint stage={stage} stageRef={ref} />
      {rulers ? <Rulers stage={stage} /> : null}
    </div>
  );
});

/**
 * Imperatively updates `world.style.transform` on camera events so 60fps pan/zoom triggers
 * ZERO React re-renders of `Stage`, `StageWorld`, `FrameLayer`, or `FrameView`.
 */
const StageWorld = memo(function StageWorld({
  session,
  stage,
  outlines,
}: {
  session: CanvasSession;
  stage: StageController;
  outlines: boolean;
}) {
  const world = useRef<HTMLDivElement>(null);
  const preview = useStageOverlay(stage, (o) => o.preview);
  const [layoutZoom, setLayoutZoom] = useState(() =>
    layoutZoomFor(session.view.camera.zoom, MAX_ZOOM),
  );
  const layoutZoomRef = useRef(layoutZoom);
  useLayoutEffect(() => {
    layoutZoomRef.current = layoutZoom;
    const el = world.current;
    if (el) el.style.transform = worldTransform(session.view.camera, layoutZoom);
  }, [session, layoutZoom]);

  useLayoutEffect(() => {
    const apply = (camera: Camera) => {
      const el = world.current;
      if (el) el.style.transform = worldTransform(camera, layoutZoomRef.current);
    };
    apply(session.view.camera);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastZoom = session.view.camera.zoom;
    const stop = session.onCamera((camera) => {
      apply(camera);
      if (camera.zoom !== lastZoom) {
        lastZoom = camera.zoom;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const next = layoutZoomFor(session.view.camera.zoom, MAX_ZOOM);
          if (next !== layoutZoomRef.current) setLayoutZoom(next);
        }, 250);
      }
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [session]);

  return (
    <div
      ref={world}
      className="cv-world"
      style={{
        zoom: layoutZoom,
        transform: worldTransform(session.view.camera, layoutZoom),
      }}
    >
      <FrameLayer session={session} outlines={outlines} layoutZoom={layoutZoom} preview={preview} />
    </div>
  );
});

const StagePixelGrid = memo(function StagePixelGrid({ session }: { session: CanvasSession }) {
  const camera = useCanvasCamera(session);
  const grid = pixelGridStrength(camera.zoom);
  if (grid <= 0) return null;
  return (
    <div
      className="cv-pixel-grid"
      aria-hidden="true"
      style={{
        opacity: grid,
        backgroundSize: `${camera.zoom}px ${camera.zoom}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      }}
    />
  );
});

const StageLabels = memo(function StageLabels({
  stage,
  shown,
  selected,
}: {
  stage: StageController;
  shown: readonly FrameEntry[];
  selected: ReadonlySet<string>;
}) {
  const camera = useCanvasCamera(stage.session);
  const { preview, rename } = useStageOverlay(
    stage,
    (o) => ({ preview: o.preview, rename: o.rename }),
    (a, b) => a.preview === b.preview && a.rename === b.rename,
  );
  return (
    <div className="cv-labels">
      {shown.map((f) => {
        if (f.standalone && rename !== f.id) return null;
        const p = preview?.get(f.id);
        return (
          <Label
            key={f.id}
            stage={stage}
            camera={camera}
            frame={p ? { ...f, ...p } : f}
            selected={selected.has(f.id)}
            renaming={rename === f.id}
          />
        );
      })}
    </div>
  );
});

const StageSvgOverlay = memo(function StageSvgOverlay({
  stage,
  shown,
  selected,
  outlines,
  isPage,
}: {
  stage: StageController;
  shown: readonly FrameEntry[];
  selected: ReadonlySet<string>;
  outlines: boolean;
  isPage: boolean;
}) {
  return (
    <svg className="cv-overlay" aria-hidden="true">
      {!isPage ? (
        <StageFrameOutlines stage={stage} shown={shown} selected={selected} outlines={outlines} />
      ) : null}
      <StageGestureSvg stage={stage} />
    </svg>
  );
});

const StageFrameOutlines = memo(function StageFrameOutlines({
  stage,
  shown,
  selected,
  outlines,
}: {
  stage: StageController;
  shown: readonly FrameEntry[];
  selected: ReadonlySet<string>;
  outlines: boolean;
}) {
  const { preview, hover, inside } = useStageOverlay(
    stage,
    (o) => ({ preview: o.preview, hover: o.hover, inside: o.inside }),
    (a, b) => a.preview === b.preview && a.hover === b.hover && a.inside === b.inside,
  );
  const camera = useCanvasCamera(stage.session);
  return (
    <>
      {shown.map((f) => {
        const p = preview?.get(f.id);
        const b = p ? { ...f, ...p } : f;
        const on = selected.has(f.id);
        // Over an element the frame's hover gives way to the element's (CANVAS-STAGE-010).
        const hovered = hover === f.id && inside !== f.id;
        if (!on && !hovered && !outlines) return null;
        return (
          <Outline
            key={f.id}
            camera={camera}
            box={b}
            className={on ? 'cv-selected' : outlines && !hovered ? 'cv-outline' : 'cv-hover'}
            width={on && hovered ? 2 : 1}
          />
        );
      })}
    </>
  );
});

const StageGestureSvg = memo(function StageGestureSvg({ stage }: { stage: StageController }) {
  const gesture = useStageOverlay(
    stage,
    (o) => ({
      ghosts: o.ghosts,
      lines: o.lines,
      marquee: o.marquee,
      zoomBox: o.zoomBox,
      draw: o.draw,
      pen: o.pen,
      measure: o.measure,
    }),
    (a, b) =>
      a.ghosts === b.ghosts &&
      a.lines === b.lines &&
      a.marquee === b.marquee &&
      a.zoomBox === b.zoomBox &&
      a.draw === b.draw &&
      a.pen === b.pen &&
      a.measure === b.measure,
  );
  if (
    !gesture.ghosts &&
    !gesture.lines &&
    !gesture.marquee &&
    !gesture.zoomBox &&
    !gesture.draw &&
    !gesture.pen &&
    !gesture.measure
  ) {
    return null;
  }
  return <StageGestureSvgContent stage={stage} gesture={gesture} />;
});

function StageGestureSvgContent({
  stage,
  gesture,
}: {
  stage: StageController;
  gesture: {
    ghosts: ReturnType<StageController['getOverlay']>['ghosts'];
    lines: ReturnType<StageController['getOverlay']>['lines'];
    marquee: ReturnType<StageController['getOverlay']>['marquee'];
    zoomBox: ReturnType<StageController['getOverlay']>['zoomBox'];
    draw: ReturnType<StageController['getOverlay']>['draw'];
    pen: ReturnType<StageController['getOverlay']>['pen'];
    measure: ReturnType<StageController['getOverlay']>['measure'];
  };
}) {
  const camera = useCanvasCamera(stage.session);
  return (
    <>
      {gesture.ghosts?.map((f) => (
        <Outline key={`g${f.id}`} camera={camera} box={f} className="cv-ghost" width={1} />
      ))}
      {gesture.lines?.map((l, i) => {
        const a =
          l.axis === 'x'
            ? toScreen(camera, { x: l.at, y: l.from })
            : toScreen(camera, { x: l.from, y: l.at });
        const b =
          l.axis === 'x'
            ? toScreen(camera, { x: l.at, y: l.to })
            : toScreen(camera, { x: l.to, y: l.at });
        return <line key={i} className="cv-snap" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
      })}
      {gesture.marquee ? (
        <Rect camera={camera} box={gesture.marquee} className="cv-marquee" />
      ) : null}
      {gesture.zoomBox ? (
        <Rect camera={camera} box={gesture.zoomBox} className="cv-marquee" />
      ) : null}
      {gesture.draw ? (
        <Rect
          camera={camera}
          box={gesture.draw.box}
          className="cv-draw"
          ellipse={gesture.draw.ellipse}
        />
      ) : null}
      {gesture.pen ? <PenDraft camera={camera} pen={gesture.pen} /> : null}
      {gesture.measure?.map((m, i) => {
        const a = toScreen(camera, { x: m.x1, y: m.y1 });
        const b = toScreen(camera, { x: m.x2, y: m.y2 });
        return (
          <g key={i} className={m.dashed ? 'cv-measure cv-measure-dashed' : 'cv-measure'}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            {m.length !== undefined ? (
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} dy={-4} textAnchor="middle">
                {Math.round(m.length * 100) / 100}
              </text>
            ) : null}
          </g>
        );
      })}
    </>
  );
}

const StageGrips = memo(function StageGrips({
  stage,
  frame,
}: {
  stage: StageController;
  frame: FrameEntry;
}) {
  const hasPreview = useStageOverlay(stage, (o) => o.preview !== undefined);
  if (hasPreview) return null;
  return <Grips stage={stage} frame={frame} />;
});

const StageSizeBadge = memo(function StageSizeBadge({
  stage,
  picked,
  one,
}: {
  stage: StageController;
  picked: { frame: string; elements: readonly string[] } | null;
  one: FrameEntry | undefined;
}) {
  const { preview } = useStageOverlay(
    stage,
    (o) => ({ preview: o.preview, pickedTick: o.pickedTick }),
    (a, b) => a.preview === b.preview && a.pickedTick === b.pickedTick,
  );
  const camera = useCanvasCamera(stage.session);
  const pickedBox = picked ? stage.pickedBox?.() : undefined;
  if (pickedBox && picked) {
    return (
      <SizeBadge
        stage={stage}
        of={`${picked.frame}:${picked.elements.join(',')}`}
        camera={camera}
        box={pickedBox}
      />
    );
  }
  if (!one) return null;
  const p = preview?.get(one.id);
  const box = p ? { ...one, ...p } : one;
  return <SizeBadge stage={stage} of={one.id} camera={camera} box={shownBox(box)} size={box} />;
});

const StageTextDraft = memo(function StageTextDraft({ stage }: { stage: StageController }) {
  const text = useStageOverlay(stage, (o) => o.text);
  if (!text) return null;
  return <TextDraft stage={stage} box={text.box} />;
});

const StagePenHint = memo(function StagePenHint({
  stage,
  stageRef,
}: {
  stage: StageController;
  stageRef: React.RefObject<HTMLDivElement | null>;
}) {
  const active = useStageOverlay(stage, (o) => Boolean(o.pen && o.pen.anchors.length > 0));
  if (!active) return null;
  return (
    <div className="cv-hint-bar" role="toolbar" aria-label="Pen">
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
        onClick={() => {
          finishPath(stage, false);
          stageRef.current?.focus({ preventScroll: true });
        }}
      >
        Finish Path
      </button>
    </div>
  );
});

function Outline({
  camera,
  box,
  className,
  width,
}: {
  camera: { x: number; y: number; zoom: number };
  box: Box & { rotation?: number };
  className: string;
  width: number;
}) {
  const p = toScreen(camera, box);
  const w = box.width * camera.zoom,
    h = box.height * camera.zoom;
  return (
    <rect
      className={className}
      x={p.x}
      y={p.y}
      width={w}
      height={h}
      strokeWidth={width}
      transform={box.rotation ? `rotate(${box.rotation} ${p.x + w / 2} ${p.y + h / 2})` : undefined}
    />
  );
}

function Rect({
  camera,
  box,
  className,
  ellipse,
}: {
  camera: { x: number; y: number; zoom: number };
  box: Box;
  className: string;
  ellipse?: boolean;
}) {
  const p = toScreen(camera, box);
  const w = box.width * camera.zoom,
    h = box.height * camera.zoom;
  return ellipse ? (
    <ellipse className={className} cx={p.x + w / 2} cy={p.y + h / 2} rx={w / 2} ry={h / 2} />
  ) : (
    <rect className={className} x={p.x} y={p.y} width={w} height={h} />
  );
}

function PenDraft({
  camera,
  pen,
}: {
  camera: { x: number; y: number; zoom: number };
  pen: NonNullable<ReturnType<StageController['getOverlay']>['pen']>;
}) {
  const s = (p: Point) => toScreen(camera, p);
  let d = '';
  let prev: (typeof pen.anchors)[number] | undefined;
  for (const a of pen.anchors) {
    const at = s(a.at);
    if (!prev) d += `M ${at.x} ${at.y}`;
    else {
      const c1 = s(prev.out ?? prev.at),
        c2 = s(a.in ?? a.at);
      d += ` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${at.x} ${at.y}`;
    }
    prev = a;
  }
  const cursor = pen.cursor && prev ? { from: s(prev.at), to: s(pen.cursor) } : undefined;
  return (
    <g className="cv-pen">
      <path d={d} />
      {cursor ? (
        <line x1={cursor.from.x} y1={cursor.from.y} x2={cursor.to.x} y2={cursor.to.y} />
      ) : null}
      {pen.anchors.map((a, i) => {
        const at = s(a.at);
        return <rect key={i} x={at.x - 3} y={at.y - 3} width={6} height={6} />;
      })}
    </g>
  );
}

/** A frame's name label (CANVAS-STAGE-006): press selects and moves; double-click renames. */
function Label({
  stage,
  camera,
  frame,
  selected,
  renaming,
}: {
  stage: StageController;
  camera: Camera;
  frame: FrameEntry;
  selected: boolean;
  renaming: boolean;
}) {
  const session = stage.session;
  const [own, setEditing] = useState(false);
  const editing = own || renaming;
  const width = frame.width * camera.zoom;
  if (width < 24 && !editing) return null;
  const p = toScreen(camera, frame);
  const h = frame.height * camera.zoom;
  const style: CSSProperties = {
    left: p.x,
    top: p.y,
    width,
    transformOrigin: `0 0`,
    transform: frame.rotation
      ? `rotate(${frame.rotation}deg) translate(0, -100%)`
      : 'translate(0, -100%)',
  };
  if (frame.rotation) {
    // Turned about the frame's centre: place the label's origin at the turned top-left.
    const r = (frame.rotation * Math.PI) / 180;
    const cx = p.x + width / 2,
      cy = p.y + h / 2;
    const dx = -width / 2,
      dy = -h / 2;
    style.left = cx + dx * Math.cos(r) - dy * Math.sin(r);
    style.top = cy + dx * Math.sin(r) + dy * Math.cos(r);
  }
  return (
    <div
      className="cv-label"
      data-frame={frame.id}
      data-selected={selected || undefined}
      style={style}
      onPointerDown={(e) => {
        if (e.button !== 0 || editing) return;
        e.stopPropagation();
        e.preventDefault();
        stage.element?.focus({ preventScroll: true });
        if (frame.locked) {
          session.select([frame.id]);
          return;
        }
        if (pressSelect(session, frame.id, e.shiftKey)) moveFrames(stage, e.nativeEvent, frame);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!frame.locked && !session.viewing) setEditing(true);
      }}
    >
      {editing ? (
        <input
          className="cv-label-field"
          aria-label="Frame name"
          defaultValue={frame.name}
          maxLength={100}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.currentTarget.value = frame.name;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            setEditing(false);
            if (renaming) stage.setOverlay({ rename: undefined });
            if (name && name !== frame.name)
              session.apply({ type: 'updateFrame', frame: frame.id, name });
            stage.element?.focus({ preventScroll: true });
          }}
        />
      ) : (
        <>
          {frame.locked ? (
            <svg className="x-icon" width={12} height={12} aria-label="Locked" role="img">
              <use href={spriteHref('canvas:lock')} />
            </svg>
          ) : null}
          <span>{frame.name}</span>
        </>
      )}
    </div>
  );
}

/** Screen px from the size badge within which the pointer fades it. */
const BADGE_NEAR_PX = 16;
/** How long the size badge stays faded after its box last moved. */
const BADGE_MOVED_MS = 800;

/**
 * "W × H" under a box (`size`, when it differs from the box shown: a turned frame's own). It
 * fades while its box is moved (dragged or nudged, the size unchanged) and while the pointer is
 * near it, so what lies under it shows (CANVAS-STAGE-006).
 */
function SizeBadge({
  stage,
  of,
  camera,
  box,
  size = box,
}: {
  stage: StageController;
  /** What the box is of: a change starts afresh. */
  of: string;
  camera: { x: number; y: number; zoom: number };
  box: Box;
  size?: { width: number; height: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState(false);
  const last = useRef<{ of: string; x: number; y: number; width: number; height: number }>(
    undefined,
  );
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const was = last.current;
    last.current = { of, x: box.x, y: box.y, width: size.width, height: size.height };
    const moved =
      was?.of === of &&
      was.width === size.width &&
      was.height === size.height &&
      (was.x !== box.x || was.y !== box.y);
    if (!moved) return;
    setMoving(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMoving(false), BADGE_MOVED_MS);
  }, [of, box.x, box.y, size.width, size.height]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const p = toScreen(camera, { x: box.x + box.width / 2, y: box.y + box.height });
  const badgeRect = useRef<DOMRect | null>(null);
  const badgeKey = `${p.x},${p.y},${Math.round(size.width)},${Math.round(size.height)}`;
  useLayoutEffect(() => {
    if (badgeKey) badgeRect.current = null;
  }, [badgeKey]);
  useEffect(() => {
    const element = stage.element;
    if (!element) return;
    const invalidate = () => {
      badgeRect.current = null;
    };
    const move = (e: PointerEvent) => {
      const badge = ref.current;
      if (!badge) return;
      const r = (badgeRect.current ??= badge.getBoundingClientRect());
      const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
      const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      badge.toggleAttribute('data-near', Math.hypot(dx, dy) < BADGE_NEAR_PX);
    };
    const leave = () => {
      ref.current?.removeAttribute('data-near');
      invalidate();
    };
    // The stage moves on screen when a sidebar opens, closes or is resized: it resizes too.
    const resized = new ResizeObserver(invalidate);
    resized.observe(element);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerleave', leave);
    window.addEventListener('resize', invalidate);
    return () => {
      resized.disconnect();
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
      window.removeEventListener('resize', invalidate);
    };
  }, [stage]);
  return (
    <div
      ref={ref}
      className="cv-size"
      data-moving={moving || undefined}
      style={{ left: p.x, top: p.y + 6 }}
    >
      {Math.round(size.width)} × {Math.round(size.height)}
    </div>
  );
}

/** Below this many screen px on either side a frame's grips sit outside it. */
const SMALL_GRIPS_PX = 28;

/** One selected unlocked frame's eight grips and four rotate zones (CANVAS-STAGE-015, -016). */
function Grips({ stage, frame }: { stage: StageController; frame: FrameEntry }) {
  const camera = useCanvasCamera(stage.session);
  const p = toScreen(camera, frame);
  const w = frame.width * camera.zoom,
    h = frame.height * camera.zoom;
  return (
    <div
      className="cv-grips"
      // A frame small on screen takes grip presses only outside it (CANVAS-STAGE-015).
      data-small={Math.min(w, h) < SMALL_GRIPS_PX || undefined}
      style={{
        left: p.x,
        top: p.y,
        width: w,
        height: h,
        transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
      }}
    >
      {GRIPS.filter((g) => g.h !== 0 && g.v !== 0).map((g) => (
        <div
          key={`r${g.name}`}
          className="cv-rotate"
          data-grip={g.name}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            rotateFrame(stage, e.nativeEvent, frame);
          }}
        />
      ))}
      {GRIPS.map((g) => (
        <div
          key={g.name}
          className={g.h !== 0 && g.v !== 0 ? 'cv-grip cv-corner' : 'cv-grip cv-edge'}
          data-grip={g.name}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            resizeFrame(stage, e.nativeEvent, frame, g);
          }}
        />
      ))}
    </div>
  );
}

/** The bare page's text box (CANVAS-STAGE-008): ends on Escape, Enter with ⌘, or leaving it. */
function TextDraft({ stage, box }: { stage: StageController; box: Box }) {
  const camera = stage.session.view.camera;
  const p = toScreen(camera, box);
  const ref = useRef<HTMLDivElement>(null);
  const ended = useRef(false);
  useEffect(() => ref.current?.focus(), []);
  const end = () => {
    if (ended.current) return;
    ended.current = true;
    const element = ref.current;
    const text = element?.innerText.replace(/\n$/, '') ?? '';
    endText(stage, text, (element?.scrollHeight ?? 0) / camera.zoom);
    stage.element?.focus({ preventScroll: true });
  };
  return (
    <div
      ref={ref}
      className="cv-text-draft"
      role="textbox"
      aria-label="Text"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      style={{
        left: p.x,
        top: p.y,
        width: box.width,
        minHeight: box.height,
        transform: `scale(${camera.zoom})`,
        color:
          stage.session.mirror.page(stage.session.view.page)?.tone === 'dark'
            ? '#f2f2f2'
            : '#202124',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          end();
        }
      }}
      onBlur={end}
    />
  );
}
