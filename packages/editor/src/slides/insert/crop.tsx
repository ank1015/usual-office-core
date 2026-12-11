// Crop mode (SLIDES-EDIT-004, `104-picture-crop-mode.png`): the whole picture drawn faded around
// the cropped box, black crop handles on the box (corners as L-shapes, sides as bars), dragging
// a handle crops that side and dragging inside moves the picture under the crop. Escape, Enter, a
// click outside or Crop again applies it as one undo step.
import type { ObjectView, PictureView } from '@usual-office/core/slides';
import {
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';
import { isEventFor } from '../../host.tsx';
import { eventElement } from '../../shadow.ts';

type Box = { x: number; y: number; width: number; height: number };

// By view: each editor crops on its own.
const cropping = new WeakMap<SlidesView, string>();
// Shared by every editor on the page: what is cropped is kept by view; a change is news to all.
const listeners = new Set<() => void>();
let revision = 0;
/** What crop mode will apply on leaving, by view. */
const pending = new WeakMap<SlidesView, () => void>();

function changed() {
  revision++;
  for (const l of listeners) l();
}

export function croppingOf(view: SlidesView): string | undefined {
  const id = cropping.get(view);
  return id && view.state.objects.length === 1 && view.state.objects[0] === id ? id : undefined;
}

export function useCropping(view: SlidesView): string | undefined {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      const stop = view.subscribe(l);
      return () => {
        listeners.delete(l);
        stop();
      };
    },
    () => `${revision}:${view.state.objects.join()}`,
  );
  return croppingOf(view);
}

/** Enters crop mode on a picture, or leaves it (applying the crop) when it is on. */
export function toggleCrop(view: SlidesView, picture: string | undefined): void {
  if (croppingOf(view)) {
    leaveCrop(view);
    return;
  }
  if (!picture) return;
  cropping.set(view, picture);
  view.set({ objects: [picture], editing: undefined });
  changed();
}

export function leaveCrop(view: SlidesView): void {
  pending.get(view)?.();
  pending.delete(view);
  cropping.delete(view);
  changed();
}

function pictureOf(book: SlidesBook, id: string): PictureView | null {
  try {
    return book.deck.picture(id);
  } catch {
    return null;
  }
}

/** The whole picture's box, from the cropped box and the crop's fractions. */
function wholeBox(box: Box, crop: PictureView['crop']): Box {
  const l = crop?.left ?? 0;
  const t = crop?.top ?? 0;
  const r = crop?.right ?? 0;
  const b = crop?.bottom ?? 0;
  const width = box.width / Math.max(0.01, 1 - l - r);
  const height = box.height / Math.max(0.01, 1 - t - b);
  return { x: box.x - l * width, y: box.y - t * height, width, height };
}

type Drag = { handle: string; from: { x: number; y: number }; crop: Box; whole: Box };

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

export function CropOverlay({
  book,
  view,
  object,
  z,
}: {
  book: SlidesBook;
  view: SlidesView;
  object: ObjectView;
  z: number;
}) {
  const picture = pictureOf(book, object.id);
  const start = useMemo<{ crop: Box; whole: Box }>(() => {
    const crop = { x: object.x, y: object.y, width: object.width, height: object.height };
    return { crop, whole: wholeBox(crop, picture?.crop) };
  }, [object.x, object.y, object.width, object.height, picture?.crop]);
  const [state, setState] = useState(start);
  const live = useRef(state);
  useLayoutEffect(() => {
    live.current = state;
  }, [state]);
  const drag = useRef<Drag>(undefined);
  const root = useRef<SVGSVGElement>(null);
  const asset = picture?.asset;
  const url = useMemo(() => {
    const bytes = asset ? book.deck.assetBytes(asset) : undefined;
    const type = book.deck.assets().find((a) => a.id === asset)?.type ?? '';
    return bytes ? URL.createObjectURL(new Blob([bytes.slice()], { type })) : undefined;
  }, [book, asset]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);

  // What leaving applies: the box and the crop's fractions, when they changed.
  useEffect(() => {
    pending.set(view, () => {
      const { crop, whole } = live.current;
      const same =
        Math.abs(crop.x - start.crop.x) < 0.01 &&
        Math.abs(crop.y - start.crop.y) < 0.01 &&
        Math.abs(crop.width - start.crop.width) < 0.01 &&
        Math.abs(crop.height - start.crop.height) < 0.01 &&
        Math.abs(whole.x - start.whole.x) < 0.01 &&
        Math.abs(whole.y - start.whole.y) < 0.01;
      if (same) return;
      book.seal();
      run(book, [
        {
          type: 'updateShape',
          shape: object.id,
          set: {
            x: crop.x,
            y: crop.y,
            width: crop.width,
            height: crop.height,
            crop: {
              left: (crop.x - whole.x) / whole.width,
              top: (crop.y - whole.y) / whole.height,
              right: (whole.x + whole.width - crop.x - crop.width) / whole.width,
              bottom: (whole.y + whole.height - crop.y - crop.height) / whole.height,
            },
          },
        },
      ]);
      book.seal();
    });
  }, [book, view, object.id, start]);

  // Escape and Enter leave; so does a press outside the picture.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      // Another editor's keys are its own.
      if (!isEventFor(view.editor, e)) return;
      e.preventDefault();
      e.stopPropagation();
      leaveCrop(view);
    };
    const press = (e: globalThis.PointerEvent) => {
      const el = eventElement(e);
      if (el?.closest('.sl-crop') || el?.closest('[role="menu"], .x-ribbon-slot')) return;
      leaveCrop(view);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
    };
  }, [view]);

  const s = (v: number) => v * z;
  const point = (e: PointerEvent) => {
    const r = root.current?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z } : { x: 0, y: 0 };
  };
  const down = (handle: string) => (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { handle, from: point(e), ...live.current };
  };
  const move = (e: PointerEvent<SVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    const dx = p.x - d.from.x;
    const dy = p.y - d.from.y;
    if (d.handle === 'move') {
      // The picture moves under the crop, never leaving a gap inside it.
      const x = Math.min(
        d.crop.x,
        Math.max(d.crop.x + d.crop.width - d.whole.width, d.whole.x + dx),
      );
      const y = Math.min(
        d.crop.y,
        Math.max(d.crop.y + d.crop.height - d.whole.height, d.whole.y + dy),
      );
      setState({ crop: d.crop, whole: { ...d.whole, x, y } });
      return;
    }
    let { x, y, width, height } = d.crop;
    const right = x + width;
    const bottom = y + height;
    const min = 4;
    if (d.handle.includes('w')) x = Math.min(right - min, d.crop.x + dx);
    if (d.handle.includes('e')) width = Math.max(min, d.crop.width + dx);
    if (d.handle.includes('n')) y = Math.min(bottom - min, d.crop.y + dy);
    if (d.handle.includes('s')) height = Math.max(min, d.crop.height + dy);
    if (d.handle.includes('w')) width = right - x;
    if (d.handle.includes('n')) height = bottom - y;
    setState({ crop: { x, y, width, height }, whole: d.whole });
  };
  const up = () => {
    drag.current = undefined;
  };

  const { crop, whole } = state;
  const at = (h: string) => ({
    x: h.includes('w') ? crop.x : h.includes('e') ? crop.x + crop.width : crop.x + crop.width / 2,
    y: h.includes('n') ? crop.y : h.includes('s') ? crop.y + crop.height : crop.y + crop.height / 2,
  });
  const handle = (h: string) => {
    const p = at(h);
    const L = 14;
    const T = 4;
    const sx = h.includes('w') ? 1 : h.includes('e') ? -1 : 0;
    const sy = h.includes('n') ? 1 : h.includes('s') ? -1 : 0;
    const d =
      sx && sy
        ? `M${s(p.x)},${s(p.y)} h${sx * L} v${sy * T} h${-sx * (L - T)} v${sy * (L - T)} h${-sx * T} z`
        : sx
          ? `M${s(p.x)},${s(p.y) - L / 2} h${sx * T} v${L} h${-sx * T} z`
          : `M${s(p.x) - L / 2},${s(p.y)} v${sy * T} h${L} v${-sy * T} z`;
    return (
      <path
        key={h}
        className={`sl-crop-handle sl-crop-${h}`}
        d={d}
        onPointerDown={down(h)}
        onPointerMove={move}
        onPointerUp={up}
      />
    );
  };
  const outer = `M${s(whole.x)},${s(whole.y)} h${s(whole.width)} v${s(whole.height)} h${-s(whole.width)} z`;
  const inner = `M${s(crop.x)},${s(crop.y)} v${s(crop.height)} h${s(crop.width)} v${-s(crop.height)} z`;
  return (
    <svg ref={root} className="sl-crop" aria-label="Crop" role="group">
      <defs>
        <clipPath id={`sl-crop-in-${object.id}`}>
          <rect x={s(crop.x)} y={s(crop.y)} width={s(crop.width)} height={s(crop.height)} />
        </clipPath>
      </defs>
      {url && (
        <image
          href={url}
          x={s(whole.x)}
          y={s(whole.y)}
          width={s(whole.width)}
          height={s(whole.height)}
          preserveAspectRatio="none"
          opacity="0.4"
        />
      )}
      <path className="sl-crop-shade" d={`${outer} ${inner}`} fillRule="evenodd" />
      {url && (
        <image
          href={url}
          x={s(whole.x)}
          y={s(whole.y)}
          width={s(whole.width)}
          height={s(whole.height)}
          preserveAspectRatio="none"
          clipPath={`url(#sl-crop-in-${object.id})`}
        />
      )}
      <rect
        className="sl-crop-box"
        x={s(crop.x)}
        y={s(crop.y)}
        width={s(crop.width)}
        height={s(crop.height)}
        onPointerDown={down('move')}
        onPointerMove={move}
        onPointerUp={up}
      />
      {HANDLES.map(handle)}
    </svg>
  );
}
