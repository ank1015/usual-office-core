// Prototype mode over the stage (CANVAS-PROTO-021, -022): hotspot outlines, connectors into
// target frames, action badges, the Start flag, and for the picked element its anchored
// overlay's preview and the handle that connects it to a frame. Drawn in the stage's px.

import type { FrameEntry } from '@usual-office/core/canvas';
import { memo, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

import { useCanvasProtoVersion, usePageFrames } from '../mirror.ts';
import { type CanvasSession, type CanvasView, useCanvasCamera, useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { Glyph, type GlyphName } from './glyphs.tsx';
import type { Interaction } from './interactions.ts';
import { type Box, layoutBadges, placeNode } from './protoLabels.ts';
import { type Hotspot, locateElement, scanHotspots } from './scan.ts';
import './prototype.css';

const BADGE = { size: 16, gap: 6, lift: 4, space: 4 };
const NODE = { radius: 4, offset: 6, stroke: 1.5 };

type Camera = { x: number; y: number; zoom: number };

/** What a badge shows and is called. */
function badgeOf(
  session: CanvasSession,
  page: string,
  interaction: Interaction,
): { glyph: GlyphName; text: string; error?: boolean } | 'connector' {
  const { mirror } = session;
  switch (interaction.action) {
    case 'back':
      return { glyph: 'arrowLeft', text: 'Back' };
    case 'close-overlay':
      return { glyph: 'boxedX', text: 'Close Overlay' };
    case 'scroll-to':
      return { glyph: 'arrowDown', text: `Scroll To ${interaction.target ?? ''}` };
    case 'url':
      return { glyph: 'external', text: `Open ${interaction.target ?? ''}` };
    default: {
      const target = interaction.target ? mirror.frame(interaction.target) : undefined;
      if (!target) return { glyph: 'arrowRight', text: 'Missing Frame', error: true };
      if (target.page !== page || target.hidden) {
        const pageName = mirror.page(target.page)?.name ?? '';
        return { glyph: 'arrowRight', text: `${target.name} (${pageName})` };
      }
      return 'connector';
    }
  }
}

const toStage = (camera: Camera, x: number, y: number) => ({
  x: camera.x + x * camera.zoom,
  y: camera.y + y * camera.zoom,
});

/** Every hotspot of the page's visible frames, in design px, refreshed as the canvas changes. */
function useHotspots(session: CanvasSession, page: string, on: boolean, revision: string) {
  const [spots, setSpots] = useState<Map<string, Hotspot[]>>(() => new Map());
  useEffect(() => {
    // A new revision may have moved them.
    if (!on || revision === '') return;
    let alive = true;
    const frames = session.mirror.framesOnPage(page).filter((f) => !f.hidden);
    const linked = new Set(session.mirror.prototype().interactions.map((i) => i.frame));
    void Promise.all(
      frames
        .filter((f) => linked.has(f.id))
        .map(async (f) => [f.id, await scanHotspots(session, f.id).catch(() => [])] as const),
    ).then((found) => {
      if (alive) setSpots(new Map(found));
    });
    return () => {
      alive = false;
    };
  }, [session, page, on, revision]);
  return on ? spots : new Map<string, Hotspot[]>();
}

/** The picked element's box in frame px, for its connect handle. */
function usePickedRect(
  session: CanvasSession,
  picked: { frame: string; elements: readonly string[] } | null,
  revision: string,
) {
  const [rect, setRect] = useState<Box>();
  const frame = picked?.frame;
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  useEffect(() => {
    // A new revision may have moved it.
    if (frame === undefined || element === undefined || revision === '') return;
    let alive = true;
    void locateElement(session, frame, element).then((found) => alive && setRect(found));
    return () => {
      alive = false;
    };
  }, [session, frame, element, revision]);
  return frame !== undefined && element !== undefined ? rect : undefined;
}

type Drag = { kind: 'anchor' | 'connect'; x0: number; y0: number; x: number; y: number };

const selectMode = (v: CanvasView) => v.mode;
const selectPage = (v: CanvasView) => v.page;
const selectPicked = (v: CanvasView) => v.picked;

export const ProtoOverlay = memo(function ProtoOverlay({ session }: SlotProps) {
  const mode = useCanvasView(session, selectMode);
  if (mode !== 'prototype') return null;
  return <ActiveProtoOverlay session={session} />;
});

function ActiveProtoOverlay({ session }: SlotProps) {
  const page = useCanvasView(session, selectPage);
  const camera = useCanvasCamera(session);
  const picked = useCanvasView(session, selectPicked);
  const protoVersion = useCanvasProtoVersion(session);
  const pageFrames = usePageFrames(session, page);
  const revision = `${protoVersion}:${pageFrames.map((f) => f.revision).join(',')}`;
  const spots = useHotspots(session, page, true, revision);
  const root = useRef<SVGSVGElement>(null);
  const pickedRect = usePickedRect(session, picked, revision);
  const [drag, setDrag] = useState<Drag>();

  const frames = new Map<string, FrameEntry>(pageFrames.map((f) => [f.id, f] as const));
  // Hotspots in stage px.
  const boxes: { frame: FrameEntry; spot: Hotspot; box: Box }[] = [];
  for (const [id, list] of spots) {
    const frame = frames.get(id);
    if (!frame || frame.hidden) continue;
    for (const spot of list) {
      const at = toStage(camera, frame.x + spot.rect.x, frame.y + spot.rect.y);
      boxes.push({
        frame,
        spot,
        box: {
          x: at.x,
          y: at.y,
          width: spot.rect.width * camera.zoom,
          height: spot.rect.height * camera.zoom,
        },
      });
    }
  }
  const all = boxes.map((b) => b.box);

  const connectors: { d: string; node: { x: number; y: number; r: number }; key: string }[] = [];
  const anchors: {
    column: string;
    text: string;
    box: Box;
    glyph: GlyphName;
    error: boolean;
  }[] = [];
  for (const { frame, spot, box } of boxes) {
    spot.interactions.forEach((interaction, i) => {
      const badge = badgeOf(session, page, interaction);
      if (badge !== 'connector') {
        anchors.push({
          column: frame.id,
          text: badge.text,
          box,
          glyph: badge.glyph,
          error: badge.error ?? false,
        });
        return;
      }
      const target = frames.get(interaction.target ?? '');
      if (!target) return;
      const node = placeNode(box, all, NODE);
      const left = toStage(camera, target.x, target.y);
      const right = toStage(camera, target.x + target.width, target.y + target.height);
      const toLeft = left.x >= node.x;
      const tx = toLeft ? left.x : right.x;
      const ty = Math.min(Math.max(node.y, left.y + 12), right.y - 12);
      const bend = Math.max(40, Math.abs(tx - node.x) / 2);
      const c1 = node.x + bend;
      const c2 = toLeft ? tx - bend : tx + bend;
      connectors.push({
        key: `${frame.id}:${spot.element}:${i}`,
        node,
        d: `M${node.x + node.r} ${node.y} C${c1} ${node.y} ${c2} ${ty} ${tx} ${ty}`,
      });
    });
  }
  const badges = layoutBadges(anchors, all, BADGE);
  const explicitStart = session.mirror.page(page)?.flowStart;
  const visibleFrames = pageFrames.filter((f) => !f.hidden);
  const startFrame =
    (explicitStart ? visibleFrames.find((f) => f.id === explicitStart) : undefined) ??
    visibleFrames.reduce<FrameEntry | undefined>(
      (best, f) => (!best || f.y < best.y || (f.y === best.y && f.x < best.x) ? f : best),
      undefined,
    );

  // The picked element: its anchored overlay's preview and its connect handle (CANVAS-PROTO-022).
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  const pickedSpot =
    element !== undefined
      ? boxes.find((b) => b.frame.id === picked?.frame && b.spot.element === element)
      : undefined;
  let elementBox = pickedSpot?.box;
  let anchored: { interaction: Interaction; index: number } | undefined;
  let locked = session.viewing;
  if (picked && element !== undefined) {
    try {
      const list = session.canvas.interactions(picked.frame, element) as Interaction[];
      const index = list.findIndex((i) => i.overlay?.position === 'anchor');
      if (index >= 0) anchored = { interaction: list[index] as Interaction, index };
      locked ||=
        session.mirror.frameTreeMap(picked.frame).get(element)?.locked === true ||
        session.mirror.frame(picked.frame)?.locked === true;
    } catch {
      anchored = undefined;
    }
  }
  if (!elementBox && pickedRect && picked) {
    const frame = frames.get(picked.frame);
    if (frame) {
      const at = toStage(camera, frame.x + pickedRect.x, frame.y + pickedRect.y);
      elementBox = {
        x: at.x,
        y: at.y,
        width: pickedRect.width * camera.zoom,
        height: pickedRect.height * camera.zoom,
      };
    }
  }

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const rect = root.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const startDrag = (kind: Drag['kind']) => (event: ReactPointerEvent) => {
    if (locked) return;
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    const p = pointAt(event);
    setDrag({ kind, x0: p.x, y0: p.y, x: p.x, y: p.y });
  };
  const moveDrag = (event: ReactPointerEvent) => {
    if (!drag) return;
    const p = pointAt(event);
    setDrag({ ...drag, x: p.x, y: p.y });
  };
  const endDrag = () => {
    if (!drag || !picked || element === undefined) {
      setDrag(undefined);
      return;
    }
    const target = { frame: picked.frame, element };
    if (drag.kind === 'anchor' && anchored?.interaction.overlay) {
      const dx = Math.round((drag.x - drag.x0) / camera.zoom);
      const dy = Math.round((drag.y - drag.y0) / camera.zoom);
      const overlay = anchored.interaction.overlay;
      const at =
        anchored.interaction.id === undefined || anchored.interaction.id === null
          ? { index: anchored.index }
          : { id: anchored.interaction.id };
      if (dx || dy)
        session.apply([
          {
            type: 'changeInteraction',
            ...target,
            at,
            overlay: { ...overlay, offset: { x: overlay.offset.x + dx, y: overlay.offset.y + dy } },
          },
        ]);
    }
    if (drag.kind === 'connect') {
      const x = (drag.x - camera.x) / camera.zoom;
      const y = (drag.y - camera.y) / camera.zoom;
      const hit = [...frames.values()]
        .filter((f) => !f.hidden && f.id !== picked.frame)
        .findLast((f) => x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height);
      if (hit) session.apply([{ type: 'connect', ...target, target: hit.id }]);
    }
    setDrag(undefined);
  };

  let preview: { box: Box; label: string } | undefined;
  if (anchored?.interaction.overlay && elementBox) {
    const overlayFrame = anchored.interaction.target
      ? session.mirror.frame(anchored.interaction.target)
      : undefined;
    if (overlayFrame) {
      const offset = anchored.interaction.overlay.offset;
      const dx = drag?.kind === 'anchor' ? drag.x - drag.x0 : 0;
      const dy = drag?.kind === 'anchor' ? drag.y - drag.y0 : 0;
      const ox = Math.round(offset.x + dx / camera.zoom);
      const oy = Math.round(offset.y + dy / camera.zoom);
      preview = {
        box: {
          x: elementBox.x + offset.x * camera.zoom + dx,
          y: elementBox.y + offset.y * camera.zoom + dy,
          width: overlayFrame.width * camera.zoom,
          height: overlayFrame.height * camera.zoom,
        },
        label: `${overlayFrame.name} · ${ox}, ${oy}`,
      };
    }
  }

  return (
    <svg
      ref={root}
      className="proto-overlay-layer"
      aria-label="Prototype connections"
      role="group"
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={() => setDrag(undefined)}
    >
      <defs>
        <marker
          id="proto-arrow"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="8"
          markerHeight="8"
          orient="auto"
        >
          <path d="M0 0 8 4 0 8z" className="proto-arrowhead" />
        </marker>
      </defs>
      {boxes.map(({ frame, spot, box }) => (
        <rect
          key={`${frame.id}:${spot.element}`}
          className="proto-hotspot"
          data-element={spot.element}
          x={box.x}
          y={box.y}
          width={box.width}
          height={box.height}
        />
      ))}
      {connectors.map((c) => (
        <g key={c.key} className="proto-connector">
          <path d={c.d} markerEnd="url(#proto-arrow)" />
          <circle cx={c.node.x} cy={c.node.y} r={c.node.r} />
        </g>
      ))}
      {badges.map((badge) => {
        const first = badge.anchors[0];
        return (
          <g
            key={`${first?.column}:${badge.x}:${badge.y}`}
            className="proto-badge"
            data-error={first?.error || undefined}
          >
            {badge.anchors.map((a) => (
              <path
                key={`${a.box.x}:${a.box.y}`}
                className="proto-badge-curve"
                d={`M${a.box.x + a.box.width} ${a.box.y + a.box.height / 2} Q${badge.x} ${a.box.y + a.box.height / 2} ${badge.x} ${badge.y + BADGE.size / 2}`}
              />
            ))}
            <svg
              x={badge.x}
              y={badge.y}
              width={BADGE.size}
              height={BADGE.size}
              role="img"
              aria-label={first?.text}
            >
              <rect width={BADGE.size} height={BADGE.size} rx="3" />
              <g transform="translate(1 1) scale(0.875)">
                <Glyph name={first?.glyph ?? 'arrowRight'} />
              </g>
            </svg>
          </g>
        );
      })}
      {startFrame && !startFrame.hidden ? (
        <g className="proto-start-flag">
          {(() => {
            // At the frame's top-right, clear of its name at the left.
            const at = toStage(camera, startFrame.x + startFrame.width, startFrame.y);
            return (
              <svg x={at.x - 48} y={at.y - 22} width="48" height="18" role="img" aria-label="Start">
                <rect width="48" height="18" rx="3" />
                <g transform="translate(3 1)">
                  <Glyph name="play" />
                </g>
                <text x="20" y="13">
                  Start
                </text>
              </svg>
            );
          })()}
        </g>
      ) : null}
      {preview ? (
        <g className="proto-anchor-preview">
          <rect
            role="button"
            aria-label="Overlay Position"
            data-locked={locked || undefined}
            x={preview.box.x}
            y={preview.box.y}
            width={preview.box.width}
            height={preview.box.height}
            onPointerDown={startDrag('anchor')}
          />
          <text x={preview.box.x + 4} y={preview.box.y - 4}>
            {preview.label}
          </text>
        </g>
      ) : null}
      {elementBox && !locked ? (
        <circle
          role="button"
          aria-label="Connect"
          className="proto-handle"
          cx={elementBox.x + elementBox.width}
          cy={elementBox.y + elementBox.height / 2}
          r="5"
          onPointerDown={startDrag('connect')}
        />
      ) : null}
      {drag?.kind === 'connect' && elementBox ? (
        <path
          className="proto-drag-line"
          d={`M${elementBox.x + elementBox.width} ${elementBox.y + elementBox.height / 2} L${drag.x} ${drag.y}`}
        />
      ) : null}
    </svg>
  );
}
