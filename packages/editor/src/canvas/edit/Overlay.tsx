// What element editing draws over the stage (the `stage.overlay` slot): the picked and hovered
// elements' outlines, the resize and rotate grips (CANVAS-EDIT-022), the drop line
// (CANVAS-EDIT-024), the text toolbar (CANVAS-EDIT-028), and the crop and path editors
// (CANVAS-EDIT-034, -036).
import type { FrameEntry } from '@usual-office/core/canvas';
import {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { FormatCommand, Located, Rect } from '../runtime/protocol.ts';
import { frameHost } from '../frames/host.ts';
import { useCanvasCamera, useCanvasView, type CanvasSession, type Picked } from '../session.ts';
import { useCanvasFrame } from '../mirror.ts';
import { useSessionView } from '../shell/prefs.ts';
import type { Camera } from '../session.ts';
import { toScreen } from '../stage/camera.ts';
import { designAt } from '../stage/gestures.ts';
import { frameAt } from '../stage/frames.ts';
import type { SnapLine, SnapTargets } from '../stage/geometry.ts';
import { editOf, toLocal, type EditController, type Grip } from './controller.ts';
import { CropEditor } from './CropEditor.tsx';
import { useElementMenu } from './ElementMenu.tsx';
import { useFileDrop } from './fileDrop.ts';
import { isLocked } from './model.ts';
import { PathEditor } from './PathEditor.tsx';
import { smartTargets, snapAxis } from './snap.ts';
import './edit.css';

export function useEditState(edit: EditController) {
  return useSyncExternalStore(edit.subscribe, edit.getState);
}

/** A frame's own space on the stage: children are placed in its design px times the zoom. */
export function FrameSpace({
  frame,
  camera,
  children,
}: {
  frame: FrameEntry;
  camera: Camera;
  children: ReactNode;
}) {
  const at = toScreen(camera, { x: frame.x, y: frame.y });
  const style: CSSProperties = {
    left: at.x,
    top: at.y,
    width: frame.width * camera.zoom,
    height: frame.height * camera.zoom,
    ...(frame.rotation ? { transform: `rotate(${frame.rotation}deg)` } : {}),
  };
  return (
    <div className="cv-ed-space" style={style}>
      {children}
    </div>
  );
}

/** An element's outline box in its frame's space: its own turn about the rect's centre. */
export function outlineStyle(l: Pick<Located, 'rect' | 'box' | 'rotation'>, zoom: number) {
  const rect = l.rect;
  if (!rect) return { display: 'none' } as CSSProperties;
  if (l.rotation && l.box) {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    return {
      left: (cx - l.box.width / 2) * zoom,
      top: (cy - l.box.height / 2) * zoom,
      width: l.box.width * zoom,
      height: l.box.height * zoom,
      transform: `rotate(${l.rotation}deg)`,
    } satisfies CSSProperties;
  }
  return rectStyle(rect, zoom);
}

export function rectStyle(rect: Rect, zoom: number): CSSProperties {
  return {
    left: rect.x * zoom,
    top: rect.y * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  };
}

/** The stage tool's cursor inside frames (CANVAS-EDIT-001's cursor sheet); Select has none. */
function toolCursor(tool: string): string | null {
  if (tool === 'select') return null;
  if (tool === 'hand') return 'grab';
  if (tool === 'text') return 'text';
  return 'crosshair';
}

export const EditOverlay = memo(function EditOverlay({ session }: { session: CanvasSession }) {
  const tool = useCanvasView(session, (v) => v.tool);
  const picked = useCanvasView(session, (v) => v.picked);
  const edit = editOf(session);
  // Outline view and the tool's cursor reach every frame (CANVAS-EDIT-001).
  const { outlines } = useSessionView();
  useEffect(() => {
    frameHost(session).setView({ outline: outlines, cursor: toolCursor(tool) });
  }, [session, outlines, tool]);
  const state = useEditState(edit);
  const menu = useElementMenu(session);
  useFileDrop(session);
  edit.wireMounted();

  // Hover outlines inside the selected frame.
  useEffect(() => {
    const stage = edit.stage.element;
    if (!stage) return;
    let raf = 0;
    let last: PointerEvent | null = null;
    const move = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      last = e;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!last) return;
        const p = designAt(edit.stage, last);
        void edit.hoverAt(frameAt(session, p), p);
      });
    };
    const leave = () => edit.state.hover && edit.set({ hover: null });
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(raf);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerleave', leave);
    };
  }, [edit, session]);

  // An HTML tab's page being used (Interact, Present, Viewing) shows no picks or hovers.
  const using = session.page && tool === 'interact';
  return (
    <div className="cv-ed-overlay">
      {!using && (picked || state.hover) ? (
        <EditOverlayVisuals session={session} edit={edit} picked={picked} state={state} />
      ) : null}
      {menu}
    </div>
  );
});

/** Camera-dependent overlays: mounted only while an element is hovered or picked. */
function EditOverlayVisuals({
  session,
  edit,
  picked,
  state,
}: {
  session: CanvasSession;
  edit: EditController;
  picked: Picked | null;
  state: ReturnType<EditController['getState']>;
}) {
  const camera = useCanvasCamera(session);
  const viewing = useCanvasView(session, (v) => v.mode === 'viewing');
  const frame = useCanvasFrame(session, picked?.frame);
  const hoverFrame = useCanvasFrame(session, state.hover?.frame);
  const zoom = camera.zoom;
  const one = picked?.elements.length === 1 ? state.boxes.get(picked.elements[0] ?? '') : undefined;
  // No grips on a locked element (or one under a locked parent).
  const oneLocked =
    one && picked
      ? (session.mirror.frameTreeMap(picked.frame).get(one.id)?.locked ??
        isLocked(session.canvas, picked.frame, one.id))
      : false;
  const grips =
    one &&
    one.sizable &&
    picked &&
    !oneLocked &&
    !state.editing &&
    !state.tool &&
    !viewing &&
    !state.drop;
  return (
    <>
      {hoverFrame && state.hover ? (
        <FrameSpace frame={hoverFrame} camera={camera}>
          <div className="cv-ed-hover" style={rectStyle(state.hover.rect, zoom)} />
        </FrameSpace>
      ) : null}
      {frame && picked ? (
        <FrameSpace frame={frame} camera={camera}>
          {state.drop ? (
            <>
              <div className="cv-ed-container" style={rectStyle(state.drop.container, zoom)} />
              {state.drop.line ? (
                <div className="cv-ed-line" style={lineStyle(state.drop.line, zoom)} />
              ) : null}
            </>
          ) : null}
          {state.tool
            ? null
            : picked.elements.map((id) => {
                const l = state.boxes.get(id);
                return l ? (
                  <div
                    key={id}
                    className="cv-ed-picked"
                    data-primary={id === picked.elements.at(-1) || undefined}
                    data-editing={state.editing?.element === id || undefined}
                    style={outlineStyle(l, zoom)}
                  />
                ) : null;
              })}
          {grips && one ? <Grips edit={edit} frame={frame} located={one} zoom={zoom} /> : null}
          {state.badge ? (
            <div className="cv-ed-badge" style={badgeStyle(state.badge.rect, zoom)}>
              {state.badge.text}
            </div>
          ) : null}
          {state.editing && state.boxes.get(state.editing.element) ? (
            <TextToolbar
              edit={edit}
              frame={frame.id}
              rect={state.boxes.get(state.editing.element)?.rect ?? null}
              zoom={zoom}
            />
          ) : null}
          {state.tool?.kind === 'crop' ? (
            <CropEditor key={state.tool.element} edit={edit} tool={state.tool} zoom={zoom} />
          ) : null}
          {state.tool?.kind === 'path' ? (
            <PathEditor key={state.tool.element} edit={edit} tool={state.tool} zoom={zoom} />
          ) : null}
        </FrameSpace>
      ) : null}
    </>
  );
}

function lineStyle(line: Rect, zoom: number): CSSProperties {
  const horizontal = line.height === 0;
  return {
    left: line.x * zoom - (horizontal ? 0 : 1),
    top: line.y * zoom - (horizontal ? 1 : 0),
    width: horizontal ? line.width * zoom : 2,
    height: horizontal ? 2 : line.height * zoom,
  };
}

function badgeStyle(rect: Rect, zoom: number): CSSProperties {
  return { left: (rect.x + rect.width / 2) * zoom, top: (rect.y + rect.height) * zoom + 6 };
}

// Grips (CANVAS-EDIT-022).

const GRIPS: readonly Grip[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CORNERS: readonly Grip[] = ['nw', 'ne', 'se', 'sw'];
/** Below this many screen px on either side an element's grips sit outside it. */
const SMALL_PX = 24;

/** A grip's pull on the width and height: -1 (west or north), 0 or 1. */
function pull(grip: Grip): [number, number] {
  return [
    grip.includes('e') ? 1 : grip.includes('w') ? -1 : 0,
    grip.includes('s') ? 1 : grip.includes('n') ? -1 : 0,
  ];
}

/**
 * The size a grip drag gives: the drag turned into the element's axes, divided by the render
 * scale, added to the size, rounded, at least 1. Shift keeps the ratio, the larger move leading.
 */
export function gripSize(
  grip: Grip,
  size: { width: number; height: number },
  drag: { x: number; y: number },
  turn: number,
  scale: number,
  keepRatio: boolean,
): { width?: number; height?: number } {
  const r = (-turn * Math.PI) / 180;
  const dx = (drag.x * Math.cos(r) - drag.y * Math.sin(r)) / scale;
  const dy = (drag.x * Math.sin(r) + drag.y * Math.cos(r)) / scale;
  const [px, py] = pull(grip);
  let width = size.width + px * dx;
  let height = size.height + py * dy;
  if (keepRatio && size.width > 0 && size.height > 0) {
    const ratio = size.width / size.height;
    if (px !== 0 && py !== 0) {
      if (Math.abs(width - size.width) / size.width >= Math.abs(height - size.height) / size.height)
        height = width / ratio;
      else width = height * ratio;
    } else if (px !== 0) height = width / ratio;
    else width = height * ratio;
  }
  const out: { width?: number; height?: number } = {};
  if (px !== 0 || keepRatio) out.width = Math.max(1, Math.round(width));
  if (py !== 0 || keepRatio) out.height = Math.max(1, Math.round(height));
  return out;
}

function Grips({
  edit,
  frame,
  located,
  zoom,
}: {
  edit: EditController;
  frame: FrameEntry;
  located: Located;
  zoom: number;
}) {
  const rect = located.rect;
  if (!rect) return null;
  const box = located.box ?? { width: rect.width, height: rect.height };
  const turn = located.rotation ?? 0;
  const style = outlineStyle(located, zoom);
  const id = located.id;
  // The outline's own size: the turned box, else the rendered rect.
  const own = turn && located.box ? located.box : rect;
  // spec: on a small element the grips sit outside it, so a press inside it moves it
  // (CANVAS-EDIT-022).
  const small = Math.min(own.width, own.height) * zoom < SMALL_PX;

  /** Whether a press is inside the element's outline. */
  const inside = (e: ReactPointerEvent) => {
    const element = edit.stage.element?.getBoundingClientRect();
    const camera = edit.session.view.camera;
    const p = toLocal(frame, {
      x: (e.clientX - (element?.left ?? 0) - camera.x) / camera.zoom,
      y: (e.clientY - (element?.top ?? 0) - camera.y) / camera.zoom,
    });
    const r = (-turn * Math.PI) / 180;
    const dx = p.x - (rect.x + rect.width / 2);
    const dy = p.y - (rect.y + rect.height / 2);
    return (
      Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= own.width / 2 &&
      Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= own.height / 2
    );
  };

  const start = (e: ReactPointerEvent, grip: Grip | 'rotate', corner?: Grip) => {
    if (e.button !== 0) return;
    // spec: a press inside the element never turns it; the stage's press moves it
    // (CANVAS-EDIT-022).
    if (grip === 'rotate' && inside(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const gesture = edit.geometryGesture(frame.id, [id]);
    const from = { x: e.clientX, y: e.clientY };
    const scale = turn === 0 && box.width > 0 ? rect.width / box.width : 1;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const stage = edit.stage.element?.getBoundingClientRect();
    const camera = edit.session.view.camera;
    const local = (p: { x: number; y: number }) => {
      const design = {
        x: (p.x - (stage?.left ?? 0) - camera.x) / camera.zoom - frame.x,
        y: (p.y - (stage?.top ?? 0) - camera.y) / camera.zoom - frame.y,
      };
      return design;
    };
    const a0 = Math.atan2(local(from).y - cy, local(from).x - cx);
    let moved = false;
    // Edges snap when nothing is turned (CANVAS-EDIT-022); the targets are measured once.
    let targets: SnapTargets | null = null;
    if (grip !== 'rotate' && turn === 0 && !frame.rotation)
      void smartTargets(edit, frame, id).then((t) => (targets = t));
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 2) return;
      moved = true;
      if (grip === 'rotate') {
        const p = local({ x: m.clientX, y: m.clientY });
        let value = turn + ((Math.atan2(p.y - cy, p.x - cx) - a0) * 180) / Math.PI;
        if (m.shiftKey) value = Math.round(value / 15) * 15;
        value = ((((value + 180) % 360) + 360) % 360) - 180;
        gesture.preview({ kind: 'rotate', value: Math.round(value * 100) / 100 });
        edit.set({ badge: { frame: frame.id, rect, text: `${Math.round(value)}°` } });
        return;
      }
      const drag = {
        x: (m.clientX - from.x) / zoom,
        y: (m.clientY - from.y) / zoom,
      };
      const snapped: SnapLine[] = [];
      if (targets && !m.altKey) {
        const [px, py] = pull(grip);
        const page = { x: frame.x + rect.x, y: frame.y + rect.y };
        const span = (axis: 'x' | 'y') =>
          axis === 'x'
            ? { from: page.y, to: page.y + rect.height }
            : { from: page.x, to: page.x + rect.width };
        if (px !== 0) {
          const edge = page.x + (px > 0 ? rect.width : 0) + drag.x;
          const s = snapAxis([edge], targets, 'x', zoom, span('x'));
          if (s) {
            drag.x += s.offset;
            snapped.push(s.line);
          }
        }
        if (py !== 0) {
          const edge = page.y + (py > 0 ? rect.height : 0) + drag.y;
          const s = snapAxis([edge], targets, 'y', zoom, span('y'));
          if (s) {
            drag.y += s.offset;
            snapped.push(s.line);
          }
        }
      }
      edit.stage.setOverlay({ lines: snapped.length > 0 ? snapped : undefined });
      // The frame's own turn comes off first.
      const fr = (-(frame.rotation || 0) * Math.PI) / 180;
      const inFrame = {
        x: drag.x * Math.cos(fr) - drag.y * Math.sin(fr),
        y: drag.x * Math.sin(fr) + drag.y * Math.cos(fr),
      };
      const size = gripSize(grip, box, inFrame, turn, scale, m.shiftKey);
      // A west or north pull moves the box by what it grew, so the opposite edge stays.
      const [px, py] = pull(grip);
      const at: { x?: number; y?: number } = {};
      if (turn === 0 && px === -1 && size.width !== undefined)
        at.x = rect.x + (box.width - size.width) * scale;
      if (turn === 0 && py === -1 && size.height !== undefined)
        at.y = rect.y + (box.height - size.height) * scale;
      gesture.preview({ kind: 'size', ...size, ...at });
      edit.set({
        badge: {
          frame: frame.id,
          rect,
          text: `${size.width ?? Math.round(box.width)} × ${size.height ?? Math.round(box.height)}`,
        },
      });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key, true);
      edit.set({ badge: null });
      edit.stage.setOverlay({ lines: undefined });
      void gesture.end(commit && moved);
    };
    const up = () => finish(true);
    const key = (k: KeyboardEvent) => {
      if (k.key !== 'Escape') return;
      k.preventDefault();
      k.stopPropagation();
      finish(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key, true);
    void corner;
  };

  return (
    <div className="cv-ed-grips" data-small={small || undefined} style={style}>
      {CORNERS.map((corner) => (
        <div
          key={`r-${corner}`}
          className="cv-ed-rotate"
          data-at={corner}
          onPointerDown={(e) => start(e, 'rotate', corner)}
        />
      ))}
      {GRIPS.map((grip) => (
        <div
          key={grip}
          className={grip.length === 2 ? 'cv-ed-grip' : 'cv-ed-edge'}
          data-at={grip}
          role="presentation"
          aria-label={`Resize ${grip}`}
          onPointerDown={(e) => start(e, grip)}
        />
      ))}
    </div>
  );
}

// The text toolbar (CANVAS-EDIT-028).

const COMMANDS: readonly { command: FormatCommand; label: string; icon: string }[] = [
  { command: 'bold', label: 'Bold', icon: 'bold' },
  { command: 'italic', label: 'Italic', icon: 'italic' },
  { command: 'underline', label: 'Underline', icon: 'underline' },
  { command: 'strikethrough', label: 'Strikethrough', icon: 'strikethrough' },
  { command: 'unordered', label: 'Bulleted List', icon: 'doc:bullets' },
  { command: 'ordered', label: 'Numbered List', icon: 'doc:numbering' },
];

function TextToolbar({
  edit,
  frame,
  rect,
  zoom,
}: {
  edit: EditController;
  frame: string;
  rect: Rect | null;
  zoom: number;
}) {
  const state = useEditState(edit);
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(30);
  useEffect(() => setHeight(ref.current?.offsetHeight ?? 30), []);
  if (!rect) return null;
  const top = rect.y * zoom - height - 8;
  return (
    <div
      ref={ref}
      className="cv-ed-toolbar"
      role="toolbar"
      aria-label="Text formatting"
      style={{ left: rect.x * zoom, top: top < 0 ? (rect.y + rect.height) * zoom + 8 : top }}
      // Pressing keeps the text selection in the frame.
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {COMMANDS.map(({ command, label, icon }) => (
        <button
          key={command}
          type="button"
          className="cv-ed-tool"
          aria-label={label}
          title={label}
          aria-pressed={state.text?.commands[command] === true}
          onClick={() => void edit.bus(frame).request('uo:format', { command })}
        >
          <Icon icon={icon} size={16} />
        </button>
      ))}
    </div>
  );
}
