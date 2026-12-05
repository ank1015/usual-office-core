import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DocPage, DrawingAxis, DrawingAnchor } from '@usual-office/core';
import type { DocIndex } from '../model.ts';
import { pageOf, type PageLayout } from '../Piece.tsx';
import { textColumns } from '../columns.ts';
import { pixels } from '../pages.ts';

type Bounds = { x: number; y: number; width: number; height: number };
type Band = { side: 'left' | 'right'; width: number; top: number; bottom: number };
const Reservations = createContext<ReadonlyMap<string, Band[]>>(new Map());
const TwoSidedPages = createContext<ReadonlySet<number>>(new Set());
export function useTwoSidedWrap(page: number) {
  return useContext(TwoSidedPages).has(page);
}
const key = (id: string, from: number) => id + ':' + from;
export function drawingOffset(axis: DrawingAxis, start: number, available: number, size: number) {
  if (axis.align === 'center') return start + (available - size) / 2;
  if (axis.align === 'right' || axis.align === 'bottom' || axis.align === 'outside')
    return start + available - size;
  return start + (axis.offset ?? 0);
}
export function drawingBounds(
  anchor: DrawingAnchor,
  page: DocPage,
  width: number,
  height: number,
  paragraphTop: number,
  column?: { left: number; width: number },
): Bounds {
  const m = page.margins;
  const h = anchor.horizontal,
    v = anchor.vertical;
  const hPage = h.relativeFrom === 'page',
    vPage = v.relativeFrom === 'page';
  const paragraph = v.relativeFrom === 'paragraph' || v.relativeFrom === 'line';
  const horizontalColumn = ['column', 'character'].includes(h.relativeFrom) ? column : undefined;
  return {
    x: drawingOffset(
      h,
      hPage ? -m.left : (horizontalColumn?.left ?? 0),
      hPage ? page.width : (horizontalColumn?.width ?? page.width - m.left - m.right),
      width,
    ),
    y: drawingOffset(
      v,
      paragraph ? paragraphTop : vPage ? -m.top : 0,
      vPage ? page.height : page.height - m.top - m.bottom,
      height,
    ),
    width,
    height,
  };
}

/** Reserve wrapped drawings before measuring text. Page-relative exclusions begin at
 * the first paragraph on that page, even when the drawing is anchored farther down. */
export function DrawingFlow({
  body,
  layout,
  children,
}: {
  body: DocIndex;
  layout: PageLayout;
  children: ReactNode;
}) {
  const reservations = useMemo(() => {
    const both = new Set<number>();
    const first = new Map<number, string>();
    const byPiece = new Map<string, Band[]>();
    const page = body.doc.page;
    const columns = textColumns(page);
    for (const block of body.paragraphs) {
      const cell = body.cells.get(block.id);
      const pieces = layout.pieces.get(block.id) ?? [{ page: 0, from: 0, column: 0 }];
      for (const piece of pieces)
        if (!cell && !first.has(piece.page)) first.set(piece.page, key(block.id, piece.from));
      let at = 0;
      for (const run of block.runs ?? []) {
        const object = run.object;
        const offset = at;
        at += run.text.length;
        if (object?.kind !== 'picture' && object?.kind !== 'shape') continue;
        const a = object.anchor;
        if (!a || a.wrap === 'behindText' || a.wrap === 'inFrontOfText') continue;
        const number = pageOf(layout.pieces, { paragraph: block.id, at: offset });
        const piece = pieces.findLast((p) => p.from <= offset);
        const owner = key(block.id, piece?.from ?? 0);
        const local = a.vertical.relativeFrom === 'paragraph' || a.vertical.relativeFrom === 'line';
        const host = (local || cell ? owner : first.get(number)) ?? owner;
        const col = columns[piece?.column ?? 0];
        const available = cell
          ? cell.grid.table.columns
              .slice(cell.position.col, cell.position.right)
              .reduce((sum, width) => sum + width, 0)
          : (col?.width ?? page.width - page.margins.left - page.margins.right);
        const rect = drawingBounds(a, page, object.width, object.height, 0, {
          left: 0,
          width: available,
        });
        const full = a.wrap === 'topAndBottom';
        const distance = a.distance;
        if (
          !full &&
          !a.wrapSide &&
          rect.x - (distance?.left ?? 0) > 0 &&
          rect.x + rect.width + (distance?.right ?? 0) < available
        ) {
          both.add(number);
          continue;
        }
        const right =
          !full &&
          (a.wrapSide === 'left' ||
            (a.wrapSide !== 'right' && rect.x + rect.width / 2 > available / 2));
        const band: Band = {
          side: right ? 'right' : 'left',
          width: full
            ? available
            : Math.min(
                available,
                Math.max(
                  0,
                  right
                    ? available - rect.x + (distance?.left ?? 0)
                    : rect.x + rect.width + (distance?.right ?? 0),
                ),
              ),
          top: Math.max(0, rect.y - (distance?.top ?? 0)),
          bottom: Math.max(0, rect.y + rect.height + (distance?.bottom ?? 0)),
        };
        const bands = byPiece.get(host) ?? [];
        bands.push(band);
        byPiece.set(host, bands);
      }
    }
    return { byPiece, both };
  }, [body, layout]);
  return (
    <TwoSidedPages value={reservations.both}>
      <Reservations value={reservations.byPiece}>{children}</Reservations>
    </TwoSidedPages>
  );
}

export function WrapSpace({ id, from }: { id: string; from: number }) {
  const bands = useContext(Reservations).get(key(id, from));
  if (!bands) return null;
  // Combine intersecting exclusions on the same side into a single stepped polygon.
  return (['left', 'right'] as const).map((side) => {
    const group = bands.filter((b) => b.side === side && b.bottom > b.top);
    if (!group.length) return null;
    const width = Math.max(...group.map((b) => b.width)),
      height = Math.max(...group.map((b) => b.bottom));
    const ys = [...new Set([0, ...group.flatMap((b) => [b.top, b.bottom])])].toSorted(
      (a, b) => a - b,
    );
    const edge = side === 'left' ? 0 : width;
    const points = [edge + 'pt 0'];
    for (let i = 1; i < ys.length; i++) {
      const top = ys[i - 1] ?? 0,
        bottom = ys[i] ?? top;
      const w = Math.max(
        0,
        ...group.filter((b) => b.top < bottom && b.bottom > top).map((b) => b.width),
      );
      const x = side === 'left' ? w : width - w;
      points.push(x + 'pt ' + top + 'pt', x + 'pt ' + bottom + 'pt');
    }
    points.push(edge + 'pt ' + height + 'pt');
    return (
      <span
        key={side}
        aria-hidden="true"
        contentEditable={false}
        data-wrap-space=""
        style={{
          float: side,
          width: width + 'pt',
          height: height + 'pt',
          maxWidth: '100%',
          shapeOutside: 'polygon(' + points.join(',') + ')',
          pointerEvents: 'none',
        }}
      />
    );
  });
}

/** The paragraph supplies the containing block. Resolve page offsets against its
 * physical paper before measuring and when building the print tree. */
export function positionDrawings(
  root: HTMLElement,
  page: DocPage,
  scale: number,
  printing = false,
) {
  const story = root.matches('.doc-text') ? root : root.querySelector<HTMLElement>('.doc-text');
  if (!story) return;
  const origin = story.getBoundingClientRect(),
    stride = parseFloat(getComputedStyle(story).getPropertyValue('--doc-page-stride'));
  const holes: DOMRect[] = [];
  for (const word of story.querySelectorAll<HTMLElement>('[data-wrap-gap]')) {
    word.style.removeProperty('--doc-wrap-gap');
    delete word.dataset['wrapGap'];
  }
  for (const el of story.querySelectorAll<HTMLElement>('[data-drawing-anchor]')) {
    const p = el.closest('p');
    const stored = el.dataset['drawingAnchor'];
    if (!p || !stored) continue;
    const a: DrawingAnchor = JSON.parse(stored);
    const bounds = p.getBoundingClientRect();
    const top = (printing ? 0 : Number(p.dataset['drawingPage'] ?? 0)) * stride;
    const localY = (bounds.top - origin.top) / scale - top;
    const box = drawingBounds(
      a,
      page,
      Number(el.dataset['drawingWidth']),
      Number(el.dataset['drawingHeight']),
      localY / pixels(1),
      {
        left: (bounds.left - origin.left) / (scale * pixels(1)),
        width: bounds.width / (scale * pixels(1)),
      },
    );
    el.style.left = pixels(box.x) - (bounds.left - origin.left) / scale + 'px';
    el.style.top = pixels(box.y) - localY + 'px';
    if (
      ['square', 'tight', 'through'].includes(a.wrap) &&
      !a.wrapSide &&
      p.hasAttribute('data-two-sided')
    ) {
      const b = el.getBoundingClientRect();
      const left = b.left - pixels(a.distance?.left ?? 0) * scale;
      const right = b.right + pixels(a.distance?.right ?? 0) * scale;
      if (left > bounds.left && right < bounds.right) {
        const y = b.top - pixels(a.distance?.top ?? 0) * scale;
        const bottom = b.bottom + pixels(a.distance?.bottom ?? 0) * scale;
        holes.push(new DOMRect(left, y, right - left, bottom - y));
      }
    }
  }
  if (holes.length)
    wrapBothSides(
      story,
      holes.toSorted((a, b) => a.left - b.left),
      scale,
    );
}

/** A CSS float can exclude only one edge of a line. For a hole in its middle,
 * insert measured inline space at the browser's word boundaries. The spans
 * retain their original model offsets for selection, typing and pagination. */
function wrapBothSides(story: HTMLElement, holes: DOMRect[], scale: number) {
  const range = document.createRange();
  for (const p of story.querySelectorAll<HTMLElement>('p[data-two-sided]')) {
    const bounds = p.getBoundingClientRect();
    const obstacles = holes.filter(
      (h) =>
        h.bottom > bounds.top &&
        h.top < bounds.bottom &&
        h.right > bounds.left &&
        h.left < bounds.right,
    );
    if (!obstacles.length) continue;
    for (const word of p.querySelectorAll<HTMLElement>(
      ':scope > [data-at]:not([data-doc-object])',
    )) {
      const node = word.firstChild;
      if (!(node instanceof Text)) continue;
      const length = node.length - (node.data.match(/\s+$/u)?.[0].length ?? 0);
      if (!length) continue;
      range.setStart(node, 0);
      range.setEnd(node, length);
      let gap = 0;
      for (const hole of obstacles) {
        const r = range.getBoundingClientRect();
        if (
          r.bottom <= hole.top ||
          r.top >= hole.bottom ||
          r.right <= hole.left ||
          r.left >= hole.right
        )
          continue;
        gap += (hole.right - r.left + 0.5) / scale;
        word.style.setProperty('--doc-wrap-gap', gap + 'px');
        word.dataset['wrapGap'] = '';
      }
    }
  }
}
