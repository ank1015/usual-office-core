// The player's rules that need no page (CANVAS-PROTO-004, -005, -013 to -015, -018), adapted
// from doop's `src/lib/prototypePlayer.ts`.

import type { Canvas, FrameEntry } from '@usual-office/core/canvas';

import {
  type Interaction,
  type Position,
  type Transition,
  entryOf,
  readEntry,
} from './interactions.ts';

/** How the two screens of a navigation move; Back plays the arriving one in reverse. */
export type TransitionFrames = {
  incoming: Keyframe[];
  outgoing: Keyframe[];
  outgoingOnTop: boolean;
};

const STILL: Keyframe[] = [];
const AT_REST: Keyframe = { transform: 'translate(0%, 0%)' };
const SIDES: Record<string, [number, number]> = {
  left: [100, 0],
  right: [-100, 0],
  up: [0, 100],
  down: [0, -100],
};
const shifted = ([dx, dy]: [number, number], sign = 1): Keyframe => ({
  transform: `translate(${dx * sign}%, ${dy * sign}%)`,
});

export function transitionFrames(kind: Transition, back: boolean): TransitionFrames {
  if (kind === 'instant') return { incoming: STILL, outgoing: STILL, outgoingOnTop: false };
  if (kind === 'dissolve') {
    return back
      ? { incoming: STILL, outgoing: [{ opacity: 1 }, { opacity: 0 }], outgoingOnTop: true }
      : { incoming: [{ opacity: 0 }, { opacity: 1 }], outgoing: STILL, outgoingOnTop: false };
  }
  const [style, side] = kind.split('-') as ['slide' | 'push', string];
  const dir = SIDES[side] ?? [100, 0];
  if (style === 'slide') {
    return back
      ? { incoming: STILL, outgoing: [AT_REST, shifted(dir)], outgoingOnTop: true }
      : { incoming: [shifted(dir), AT_REST], outgoing: STILL, outgoingOnTop: false };
  }
  return back
    ? {
        incoming: [shifted(dir, -1), AT_REST],
        outgoing: [AT_REST, shifted(dir)],
        outgoingOnTop: false,
      }
    : {
        incoming: [shifted(dir), AT_REST],
        outgoing: [AT_REST, shifted(dir, -1)],
        outgoingOnTop: false,
      };
}

/**
 * An interaction a screen posted, checked again: the player trusts only what the parser
 * accepts (CANVAS-PROTO-012), since a design's scripts can post anything.
 */
export function checkInteraction(raw: unknown): Interaction | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const i = raw as Partial<Interaction>;
  const kinds = ['click', 'hover', 'press', 'delay', 'key'];
  if (typeof i.trigger !== 'string' || !kinds.includes(i.trigger)) return undefined;
  if (typeof i.action !== 'string') return undefined;
  try {
    const entry = entryOf({
      id: undefined,
      trigger: i.trigger,
      ...(typeof i.delay === 'number' ? { delay: i.delay } : {}),
      ...(typeof i.key === 'string' ? { key: i.key } : {}),
      action: i.action,
      ...(typeof i.target === 'string' ? { target: i.target } : {}),
      transition: (typeof i.transition === 'string' ? i.transition : 'instant') as Transition,
      duration: typeof i.duration === 'number' ? i.duration : 300,
      ...(i.overlay && typeof i.overlay === 'object' ? { overlay: i.overlay } : {}),
    });
    if (i.trigger === 'delay' && !Number.isInteger(i.delay)) return undefined;
    if (i.trigger === 'key' && typeof i.key !== 'string') return undefined;
    return readEntry(entry);
  } catch {
    return undefined;
  }
}

export type Rect = { x: number; y: number; width: number; height: number };

/** A rect a screen posted: finite numbers under 10⁶, else nothing. */
export function checkRect(raw: unknown): Rect | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { x, y, width, height } = raw as Record<string, unknown>;
  const ok = [x, y, width, height].every(
    (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6,
  );
  return ok
    ? { x: x as number, y: y as number, width: width as number, height: height as number }
    : undefined;
}

/** A screen's box on the stage, in stage px. */
export type StageBox = { left: number; top: number; width: number; height: number };

/**
 * Where an overlay's top-left goes on the stage (CANVAS-PROTO-015). `center` centres on the
 * stage; edges and corners sit against the visible part of the base screen; `anchor` at
 * `anchor`, base-screen design px, which may run past its edges.
 */
export function overlayPlacement(
  position: Position,
  base: StageBox,
  baseScale: number,
  size: { width: number; height: number },
  stage: { w: number; h: number },
  anchor: { x: number; y: number } | undefined,
): { left: number; top: number } {
  if (position === 'center' || (position === 'anchor' && !anchor)) {
    return { left: (stage.w - size.width) / 2, top: (stage.h - size.height) / 2 };
  }
  if (position === 'anchor' && anchor) {
    return { left: base.left + anchor.x * baseScale, top: base.top + anchor.y * baseScale };
  }
  // The visible part of the base screen.
  const left = Math.max(0, base.left);
  const top = Math.max(0, base.top);
  const right = Math.min(stage.w, base.left + base.width);
  const bottom = Math.min(stage.h, base.top + base.height);
  const [v, h] = position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
  return {
    left:
      h === 'left'
        ? left
        : h === 'right'
          ? right - size.width
          : left + (right - left - size.width) / 2,
    top: v === 'top' ? top : bottom - size.height,
  };
}

/** How the player sizes a screen against its viewport (CANVAS-PROTO-013). */
export const SCALINGS = ['fit', 'actual', 'responsive', 'fit-width', 'fill'] as const;
export type Scaling = (typeof SCALINGS)[number];

export const SCALING_LABELS: Record<Scaling, string> = {
  fit: 'Fit',
  actual: 'Actual Size',
  responsive: 'Responsive',
  'fit-width': 'Fit Width',
  fill: 'Fill',
};

const SCALING_KEY = 'usual-office-canvas-proto-scaling';

export function readScaling(): Scaling {
  try {
    const stored = localStorage.getItem(SCALING_KEY);
    if ((SCALINGS as readonly string[]).includes(stored ?? '')) return stored as Scaling;
  } catch {
    // The default stands.
  }
  return 'fit';
}

export function saveScaling(scaling: Scaling) {
  try {
    localStorage.setItem(SCALING_KEY, scaling);
  } catch {
    // It holds for this player only.
  }
}

/** A screen's document size in design px, and the scale it is drawn at. */
export type ScreenLayout = { width: number; height: number; scale: number };

export function screenLayout(
  frame: { width: number; height: number },
  viewport: { w: number; h: number },
  scaling: Scaling,
): ScreenLayout {
  const size = { width: frame.width, height: frame.height };
  if (frame.width <= 0 || frame.height <= 0) return { ...size, scale: 1 };
  switch (scaling) {
    case 'actual':
      return { ...size, scale: 1 };
    case 'responsive':
      return { width: Math.max(1, viewport.w), height: Math.max(1, viewport.h), scale: 1 };
    case 'fit-width':
      return { ...size, scale: viewport.w / frame.width };
    case 'fill':
      // spec: "scaled to cover the viewport, cropped". The acceptance's "about 1.07" for a
      // 390 × 844 frame on 1440 × 900 is the height's ratio, which covers only the height;
      // covering the viewport, as the rule says, is the larger ratio.
      return { ...size, scale: Math.max(viewport.w / frame.width, viewport.h / frame.height) };
    case 'fit':
      return {
        ...size,
        scale: Math.min(1, viewport.w / frame.width, viewport.h / frame.height),
      };
  }
}

/** Where a screen sits in the stage: centred, or at the top when it scrolls. */
export function screenBox(
  layout: ScreenLayout,
  viewport: { w: number; h: number },
  scaling: Scaling,
) {
  const width = layout.width * layout.scale;
  const height = layout.height * layout.scale;
  const left = (viewport.w - width) / 2;
  const top =
    scaling === 'fit-width' || (height > viewport.h && scaling === 'actual')
      ? 0
      : (viewport.h - height) / 2;
  return { left: scaling === 'actual' ? Math.max(0, left) : left, top, width, height };
}

/** A screen of the flow as a browser history entry records it (CANVAS-PROTO-014). */
export type Place = { frame: string; depth: number };

export const historyState = (place: Place) => ({ uoProto: true, ...place });

export function readHistory(state: unknown): Place | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const s = state as Record<string, unknown>;
  if (s['uoProto'] !== true || typeof s['frame'] !== 'string') return undefined;
  const depth = s['depth'];
  if (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0) return undefined;
  return { frame: s['frame'], depth };
}

/** How the player follows the browser to `target`: Back when it is the screen one below. */
export function historyStep(stack: readonly Place[], target: Place): 'none' | 'back' | 'jump' {
  const top = stack.at(-1);
  if (top && top.depth === target.depth && top.frame === target.frame) return 'none';
  const below = stack.at(-2);
  if (top && below && below.depth === target.depth && below.frame === target.frame) return 'back';
  return 'jump';
}

/** Frames a viewer steps to: not hidden, and not a standalone drawing. */
const steppable = (frame: FrameEntry) => !frame.hidden && !frame.standalone;

/** Every steppable frame, page by page in reading order (the jump list). */
export function jumpTargets(canvas: Canvas) {
  return canvas
    .pages()
    .map((page) => ({
      page,
      frames: canvas
        .readingOrder(page.id)
        .map((id) => canvas.frame(id))
        .filter(steppable),
    }))
    .filter((group) => group.frames.length > 0);
}

/** The pager's place: the screen among its page's steppable frames, in reading order. */
export function pagerPlace(canvas: Canvas, frame: string) {
  let shown: FrameEntry;
  try {
    shown = canvas.frame(frame);
  } catch {
    return undefined;
  }
  if (!steppable(shown)) return undefined;
  const frames = canvas
    .readingOrder(shown.page)
    .map((id) => canvas.frame(id))
    .filter(steppable);
  const at = frames.findIndex((f) => f.id === frame);
  if (at < 0) return undefined;
  return {
    index: at + 1,
    total: frames.length,
    prev: frames[at - 1]?.id,
    next: frames[at + 1]?.id,
  };
}

/** Where Present starts (CANVAS-PROTO-019): the one selected frame, else the page's flow start. */
export function presentStart(canvas: Canvas, page: string, selection: readonly string[]) {
  if (selection.length === 1) return selection[0];
  return canvas.flowStart(page)?.frame;
}
