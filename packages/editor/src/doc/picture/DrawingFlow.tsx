import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DocPage, DrawingAxis, DrawingAnchor } from '@usual-office/core/docs';
import type { DocIndex } from '../model.ts';
import { pageOf, type PageLayout } from '../Piece.tsx';
import { textColumns } from '../columns.ts';
import { pageOfParagraph, sectionsOf } from '../sections.ts';
import { pixels } from '../pages.ts';

type Bounds = { x: number; y: number; width: number; height: number };
type Band = { side: 'left' | 'right'; width: number; top: number; bottom: number };
// Never changed: what a part with no drawings reads.
const noBands = new Map<string, Band[]>();
const noTwoSidedPages = new Set<number>();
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
    const positioned = new Map<
      number,
      { id: string; left: number; width: number; top: number }[]
    >();
    for (const block of body.paragraphs) {
      if (body.cells.has(block.id)) continue;
      for (const piece of layout.pieces.get(block.id) ?? []) {
        if (piece.columnTop === undefined) continue;
        const page = pageOfParagraph(body.doc, block.id);
        const col = textColumns(page)[piece.column ?? 0];
        if (!col) continue;
        const onPage = positioned.get(piece.page) ?? [];
        onPage.push({
          id: key(block.id, piece.from),
          left: page.margins.left + col.left,
          width: col.width,
          top: page.margins.top + piece.columnTop / pixels(1),
        });
        positioned.set(piece.page, onPage);
      }
    }
    for (const block of body.paragraphs) {
      const cell = body.cells.get(block.id);
      const pieces = layout.pieces.get(block.id) ?? [
        { page: 0, from: 0, column: 0, columnTop: undefined },
      ];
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
        const page = pageOfParagraph(body.doc, block.id);
        const col = textColumns(page)[piece?.column ?? 0];
        const available = cell
          ? cell.grid.table.columns
              .slice(cell.position.col, cell.position.right)
              .reduce((sum, width) => sum + width, 0)
          : (col?.width ?? page.width - page.margins.left - page.margins.right);
        const rect = drawingBounds(a, page, object.width, object.height, 0, {
          left: col?.left ?? 0,
          width: available,
        });
        const locations =
          cell || piece?.columnTop === undefined ? undefined : positioned.get(number);
        if (locations) {
          // Positioned paragraphs cannot inherit a float from their predecessor.
          // Intersect on physical paper so drawings can straddle unequal columns
          // or a continuous section boundary with different margins.
          const x = rect.x + page.margins.left;
          const y = rect.y + page.margins.top + (local ? (piece?.columnTop ?? 0) / pixels(1) : 0);
          for (const target of locations) {
            reserve(
              target.id,
              number,
              a,
              { ...rect, x: x - target.left, y: y - target.top },
              target.width,
            );
          }
        } else {
          reserve(host, number, a, { ...rect, x: rect.x - (col?.left ?? 0) }, available);
        }
      }
    }
    function reserve(
      id: string,
      number: number,
      anchor: DrawingAnchor,
      rect: Bounds,
      available: number,
    ) {
      const left = rect.x - (anchor.distance?.left ?? 0);
      const right = rect.x + rect.width + (anchor.distance?.right ?? 0);
      const bottom = rect.y + rect.height + (anchor.distance?.bottom ?? 0);
      if (bottom <= 0 || right <= 0 || left >= available) return;
      const full = anchor.wrap === 'topAndBottom';
      if (!full && !anchor.wrapSide && left > 0 && right < available) {
        both.add(number);
        return;
      }
      const atRight =
        !full &&
        (anchor.wrapSide === 'left' ||
          (anchor.wrapSide !== 'right' && (left + right) / 2 > available / 2));
      const bands = byPiece.get(id) ?? [];
      bands.push({
        side: atRight ? 'right' : 'left',
        width: full ? available : Math.min(available, atRight ? available - left : right),
        top: Math.max(0, rect.y - (anchor.distance?.top ?? 0)),
        bottom,
      });
      byPiece.set(id, bands);
    }
    return { byPiece, both };
  }, [body, layout]);
  return (
    <TwoSidedPages value={reservations.both.size ? reservations.both : noTwoSidedPages}>
      <Reservations value={reservations.byPiece.size ? reservations.byPiece : noBands}>
        {children}
      </Reservations>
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
export function positionDrawings(root: HTMLElement, body: DocIndex, scale: number) {
  const scope = root.closest('.doc-content') ?? root;
  for (const story of scope.querySelectorAll<HTMLElement>('.doc-text,.doc-margin-text')) {
    if (story.querySelector('[data-drawing-anchor]')) positionStory(story, body, scale);
  }
}

function positionStory(story: HTMLElement, body: DocIndex, scale: number) {
  const margin = story.dataset['marginSection'];
  const setup = margin === undefined ? undefined : sectionsOf(body.doc)[Number(margin)]?.page;
  const printSheet = story.closest<HTMLElement>('.doc-print-page');
  const sheets = story.closest('.doc-pages')?.querySelectorAll<HTMLElement>(':scope > .doc-page');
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
    const paper = printSheet ?? sheets?.item(Number(p.dataset['drawingPage'] ?? 0));
    if (!paper) continue;
    const page = setup ?? pageOfParagraph(body.doc, p.dataset['p']);
    const sheet = paper.getBoundingClientRect();
    const origin = {
      left: sheet.left + scale * pixels(page.margins.left),
      top: sheet.top + scale * pixels(page.margins.top),
    };
    const localY = (bounds.top - origin.top) / scale;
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
      const y = b.top - pixels(a.distance?.top ?? 0) * scale;
      const bottom = b.bottom + pixels(a.distance?.bottom ?? 0) * scale;
      holes.push(new DOMRect(left, y, right - left, bottom - y));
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
