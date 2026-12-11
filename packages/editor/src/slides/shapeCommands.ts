// Commands on the selected objects' formatting and arrangement (SLIDES-RIBBON-002, -009): fill,
// outline, style, order, alignment, grouping, rotation and size, each one batch and undo step.
import type {
  DisplayList,
  ColorSpec,
  Item,
  LineSpec,
  ObjectView,
  Op,
  PathItem,
  StyleSpec,
} from '@usual-office/core/slides';

import type { ThemeSwatch } from '../editor/ribbon/home/colors.tsx';
import { instanceOf } from '../host.tsx';
import { idMaker, run, selectedObjects } from './commands.ts';
import { measure } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

/** Px per inch: the ribbon and pane show sizes in inches. */
export const PX_PER_INCH = 96;

const ids = (objects: ObjectView[]) => objects.map((o) => o.id);

/** Objects with a fill and line of their own: not tables, groups' insides or kept objects. */
const styled = (o: ObjectView) =>
  o.kind === 'shape' || o.kind === 'textBox' || o.kind === 'connector' || o.kind === 'picture';

export function setFill(book: SlidesBook, view: SlidesView, color: string | null): void {
  const shapes = ids(
    selectedObjects(book, view).filter((o) => styled(o) && o.kind !== 'connector'),
  );
  if (!shapes.length) return;
  const fill = color === null ? { type: 'none' as const } : { type: 'solid' as const, color };
  run(book, [{ type: 'updateShapes', shapes, set: { fill } }]);
}

export function setLine(book: SlidesBook, view: SlidesView, line: LineSpec | null): void {
  const shapes = ids(selectedObjects(book, view).filter(styled));
  if (shapes.length) run(book, [{ type: 'updateShapes', shapes, set: { line } }]);
}

export function setLineColor(book: SlidesBook, view: SlidesView, color: string | null): void {
  setLine(book, view, {
    fill: color === null ? { type: 'none' } : { type: 'solid', color },
  });
}

export function setShapeStyle(book: SlidesBook, view: SlidesView, style: StyleSpec): void {
  const shapes = ids(selectedObjects(book, view).filter((o) => o.kind !== 'picture' && styled(o)));
  if (shapes.length) run(book, [{ type: 'setShapeStyle', shapes, style }]);
}

export function restack(
  book: SlidesBook,
  view: SlidesView,
  to: 'front' | 'back' | 'forward' | 'backward',
): void {
  const shapes = ids(selectedObjects(book, view));
  if (shapes.length) run(book, [{ type: 'restack', shapes, to }]);
}

export function group(book: SlidesBook, view: SlidesView): void {
  const objects = selectedObjects(book, view);
  const { slide } = view.state;
  if (objects.length < 2 || !slide) return;
  const id = idMaker(book).object(slide);
  if (run(book, [{ type: 'group', id, shapes: ids(objects) }])) view.set({ objects: [id] });
}

export function ungroup(book: SlidesBook, view: SlidesView): void {
  const groups = selectedObjects(book, view).filter((o) => o.kind === 'group');
  if (!groups.length) return;
  const inside = groups.flatMap((g) => g.children.map((c) => c.id));
  if (
    run(
      book,
      groups.map((g): Op => ({ type: 'ungroup', group: g.id })),
    )
  )
    view.set({ objects: inside });
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Align › Align to Slide, or Align Selected Objects: chosen for more than one object. Each
 * editor has its own choice. */
class AlignTo {
  slide = false;
}
const alignOf = (view: SlidesView) => instanceOf(view.editor, AlignTo, () => new AlignTo());
export const alignsToSlide = (view: SlidesView, count: number) => count < 2 || alignOf(view).slide;
export function setAlignToSlide(view: SlidesView, on: boolean): void {
  alignOf(view).slide = on;
}

/** Aligns the selection to the slide, or, with Align Selected Objects, to each other. */
export function align(book: SlidesBook, view: SlidesView, how: Alignment): void {
  const objects = selectedObjects(book, view);
  if (!objects.length) return;
  const size = book.deck.designContext();
  const box = alignsToSlide(view, objects.length)
    ? { left: 0, top: 0, right: size.width, bottom: size.height }
    : {
        left: Math.min(...objects.map((o) => o.x)),
        top: Math.min(...objects.map((o) => o.y)),
        right: Math.max(...objects.map((o) => o.x + o.width)),
        bottom: Math.max(...objects.map((o) => o.y + o.height)),
      };
  const ops = objects.map((o): Op => {
    const at = {
      left: { x: box.left },
      center: { x: (box.left + box.right - o.width) / 2 },
      right: { x: box.right - o.width },
      top: { y: box.top },
      middle: { y: (box.top + box.bottom - o.height) / 2 },
      bottom: { y: box.bottom - o.height },
    }[how];
    return { type: 'updateShape', shape: o.id, set: at };
  });
  run(book, ops);
}

/** Even gaps between three or more objects, across or down. */
export function distribute(book: SlidesBook, view: SlidesView, across: boolean): void {
  const objects = selectedObjects(book, view);
  if (objects.length < 3) return;
  const start = (o: ObjectView) => (across ? o.x : o.y);
  const length = (o: ObjectView) => (across ? o.width : o.height);
  const sorted = objects.toSorted((a, b) => start(a) - start(b));
  const first = sorted[0];
  const last = sorted.at(-1);
  if (!first || !last) return;
  const span = start(last) + length(last) - start(first);
  const gap = (span - sorted.reduce((sum, o) => sum + length(o), 0)) / (sorted.length - 1);
  let at = start(first);
  const ops = sorted.map((o): Op => {
    const set = across ? { x: at } : { y: at };
    at += length(o) + gap;
    return { type: 'updateShape', shape: o.id, set };
  });
  run(book, ops);
}

export function rotate(book: SlidesBook, view: SlidesView, by: 90 | -90): void {
  const objects = selectedObjects(book, view);
  run(
    book,
    objects.map((o) => ({
      type: 'updateShape',
      shape: o.id,
      set: { rotation: (((o.rotation + by) % 360) + 360) % 360 },
    })),
  );
}

export function flip(book: SlidesBook, view: SlidesView, horizontal: boolean): void {
  const objects = selectedObjects(book, view);
  run(
    book,
    objects.map((o) => ({
      type: 'updateShape',
      shape: o.id,
      set: horizontal ? { flipH: !o.flipH } : { flipV: !o.flipV },
    })),
  );
}

/** Width or height in px for each selected object; with `keep`, the other side in proportion. */
export function resize(
  book: SlidesBook,
  view: SlidesView,
  side: 'width' | 'height',
  px: number,
  keep = false,
): void {
  if (!(px >= 1)) return;
  const objects = selectedObjects(book, view);
  run(
    book,
    objects.map((o) => {
      const other = side === 'width' ? 'height' : 'width';
      const set: { width?: number; height?: number } = { [side]: px };
      if (keep && o[side] > 0) set[other] = (o[other] * px) / o[side];
      return { type: 'updateShape', shape: o.id, set };
    }),
  );
}

/** A selected object's fill and line as drawn, for the controls that show them. */
export function drawnLook(
  book: SlidesBook,
  slide: string | undefined,
  id: string | undefined,
): PathItem | undefined {
  if (!slide || !id) return undefined;
  const find = (items: readonly Item[]): PathItem | undefined => {
    for (const item of items) {
      if (item.type === 'path' && item.id === id) return item;
      if (item.type === 'group') {
        const inside = find(item.items);
        if (inside) return inside;
      }
    }
    return undefined;
  };
  try {
    return find(lookList(book, slide).items);
  } catch {
    return undefined;
  }
}

/** The slide drawn at the deck's version, for the looks of what is on it. */
// By book: two editors on a page each keep their own.
const looked = new WeakMap<SlidesBook, { version: number; slide: string; list: DisplayList }>();
function lookList(book: SlidesBook, slide: string): DisplayList {
  const kept = looked.get(book);
  if (kept?.version === book.version && kept.slide === slide) return kept.list;
  const list = book.deck.displayList(slide, measure, {});
  looked.set(book, { version: book.version, slide, list });
  return list;
}

/** The theme's colours at the deck's version. */
// By book: two editors on a page each keep their own.
const themed = new WeakMap<SlidesBook, { version: number; colors: Map<string, string> }>();
function themeColors(book: SlidesBook): Map<string, string> {
  const kept = themed.get(book);
  if (kept?.version === book.version) return kept.colors;
  const colors = new Map(book.deck.themes()[0]?.colors ?? []);
  themed.set(book, { version: book.version, colors });
  return colors;
}

const SCHEME_NAMES: [string, string][] = [
  ['lt1', 'Background 1'],
  ['dk1', 'Text 1'],
  ['lt2', 'Background 2'],
  ['dk2', 'Text 2'],
  ['accent1', 'Accent 1'],
  ['accent2', 'Accent 2'],
  ['accent3', 'Accent 3'],
  ['accent4', 'Accent 4'],
  ['accent5', 'Accent 5'],
  ['accent6', 'Accent 6'],
];

function mix(hex: string, toward: number, amount: number): string {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const channel = (shift: number) => {
    const c = (n >> shift) & 255;
    return Math.round(c + (toward - c) * amount);
  };
  return `#${[16, 8, 0].map((s) => channel(s).toString(16).padStart(2, '0')).join('')}`;
}

/** The deck's theme colours for a colour dropdown, with their lighter and darker choices. */
export function themeSwatches(book: SlidesBook): ThemeSwatch[] | undefined {
  let colors: [string, string][];
  try {
    colors = book.deck.themes()[0]?.colors ?? [];
  } catch {
    return undefined;
  }
  const byName = new Map(colors);
  return SCHEME_NAMES.map(([key, label]) => {
    const color = byName.get(key) ?? '#000000';
    const name =
      key === 'lt1' && color === '#ffffff'
        ? 'White, Background 1'
        : key === 'dk1' && color === '#000000'
          ? 'Black, Text 1'
          : label;
    const amounts =
      key === 'lt1' && color === '#ffffff'
        ? [-5, -15, -25, -35, -50]
        : key === 'dk1' && color === '#000000'
          ? [50, 35, 25, 15, 5]
          : [80, 60, 40, -25, -50];
    return {
      name,
      color,
      shades: amounts.map((a) => (a > 0 ? mix(color, 255, a / 100) : mix(color, 0, -a / 100))),
    };
  });
}

/** A scheme colour with its modifiers, as `#rrggbb` in the deck's theme: for drawing styles. */
export function schemeHex(book: SlidesBook, color: ColorSpec | undefined | null): string {
  if (!color) return 'transparent';
  if (typeof color === 'string') return color;
  let hex = color.rgb ?? '#000000';
  if (color.scheme) hex = themeColors(book).get(color.scheme) ?? '#000000';
  for (const m of color.mods ?? []) {
    const [[name, value]] = Object.entries(m) as [[string, number]];
    if (name === 'shade') hex = mix(hex, 0, 1 - value);
    else if (name === 'tint') hex = mix(hex, 255, 1 - value);
    else if (name === 'lumMod' && value < 1) hex = mix(hex, 255, 1 - value);
  }
  return hex;
}
