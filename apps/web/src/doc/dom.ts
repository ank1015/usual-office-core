// Between the document as drawn and its model: where a place in the DOM is in the text (a
// paragraph's ID and offset) and back, and where the browser put each line. Each piece of a
// paragraph is a `<p data-p="ID" data-from data-to>` (`DocEditor.tsx`), its text in
// elements with `data-at`, one a run (or the part of one in the piece), an empty one a `<br>`.

import type { DocSelection, Place } from './model.ts';

/** The pieces drawn of each paragraph, in order. */
export function piecesById(root: HTMLElement): Map<string, HTMLElement[]> {
  const pieces = new Map<string, HTMLElement[]>();
  for (const element of root.querySelectorAll<HTMLElement>('p[data-p]')) {
    const id = element.dataset['p'] ?? '';
    const list = pieces.get(id);
    if (list === undefined) pieces.set(id, [element]);
    else list.push(element);
  }
  return pieces;
}

const numberOf = (element: HTMLElement, key: string) => Number(element.dataset[key] ?? 0);
const isObject = (run: HTMLElement) => run.dataset['docObject'] !== undefined;
const runLength = (run: HTMLElement) => (isObject(run) ? 1 : (run.textContent?.length ?? 0));
const objectBox = (run: HTMLElement) => (run.firstElementChild ?? run).getBoundingClientRect();

function runOf(node: Node | null): HTMLElement | null {
  const element = node instanceof HTMLElement ? node : (node?.parentElement ?? null);
  return element?.closest<HTMLElement>('[data-at]') ?? null;
}

/** Where the text before a piece's `count` first children ends. */
function afterChildren(piece: HTMLElement, count: number): number {
  let at = numberOf(piece, 'from');
  for (const child of [...piece.childNodes].slice(0, count)) {
    if (child instanceof HTMLElement && child.dataset['at'] !== undefined) {
      at = numberOf(child, 'at') + runLength(child);
    }
  }
  return at;
}

/** The place in the text a DOM place is at, or undefined when it is not in the text. */
export function placeOf(root: HTMLElement, node: Node, offset: number): Place | undefined {
  if (node === root) {
    // Between pieces: at the start of the one after, or the end of the last.
    const pieces = [...root.querySelectorAll<HTMLElement>('p[data-p]')];
    const next = root.childNodes[offset];
    const piece =
      next instanceof HTMLElement
        ? (next.closest<HTMLElement>('p[data-p]') ?? next.querySelector<HTMLElement>('p[data-p]'))
        : null;
    if (piece !== null) return { paragraph: piece.dataset['p'] ?? '', at: numberOf(piece, 'from') };
    const last = pieces.at(-1);
    return last === undefined
      ? undefined
      : { paragraph: last.dataset['p'] ?? '', at: numberOf(last, 'to') };
  }
  const element = node instanceof HTMLElement ? node : node.parentElement;
  const piece = element?.closest<HTMLElement>('p[data-p]');
  if (piece === null || piece === undefined || !root.contains(piece)) return undefined;
  const paragraph = piece.dataset['p'] ?? '';
  if (node === piece) return { paragraph, at: afterChildren(piece, offset) };
  const run = runOf(node);
  if (run === null) return { paragraph, at: numberOf(piece, 'from') };
  const length = runLength(run);
  if (isObject(run)) return { paragraph, at: numberOf(run, 'at') + (offset > 0 ? 1 : 0) };
  if (node.nodeType === Node.TEXT_NODE) {
    // Only the run's own text counts: what a keyboard composing put beside it is not in it yet.
    let before = 0;
    for (const child of run.childNodes) {
      if (child === node) break;
      before += child.textContent?.length ?? 0;
    }
    return { paragraph, at: numberOf(run, 'at') + Math.min(length, before + offset) };
  }
  return { paragraph, at: numberOf(run, 'at') + (offset > 0 ? length : 0) };
}

/** The piece a place is drawn in: at a piece's end, the next one's start when it goes on there. */
function pieceAt(pieces: readonly HTMLElement[], at: number): HTMLElement | undefined {
  for (const [i, piece] of pieces.entries()) {
    const to = numberOf(piece, 'to');
    if (at < to || i === pieces.length - 1) return piece;
    if (at === to && numberOf(pieces[i + 1] as HTMLElement, 'from') > at) return piece;
  }
  return undefined;
}

/** The DOM place of a place in the text, or undefined when its paragraph is not drawn. */
export function domOf(
  pieces: ReadonlyMap<string, HTMLElement[]>,
  place: Place,
): { node: Node; offset: number } | undefined {
  const piece = pieceAt(pieces.get(place.paragraph) ?? [], place.at);
  if (piece === undefined) return undefined;
  for (const run of piece.querySelectorAll<HTMLElement>('[data-at]')) {
    const start = numberOf(run, 'at');
    const length = runLength(run);
    if (place.at < start || place.at > start + length) continue;
    if (run.hasAttribute('data-tab') && place.at === start + length && run.nextElementSibling)
      continue;
    if (isObject(run) || run.hasAttribute('data-tab')) {
      // A native caret can sit on either side of the non-editable object.
      const index = [...piece.childNodes].indexOf(run);
      return { node: piece, offset: index + place.at - start };
    }
    // After a line feed the new line belongs to the next run, including its empty placeholder.
    if (place.at === start + length && run.textContent?.endsWith('\n') && run.nextElementSibling)
      continue;
    const text = run.firstChild;
    if (text !== null) {
      return { node: text, offset: Math.min(place.at - start, text.textContent?.length ?? 0) };
    }
  }
  // At a noneditable block's edge Chromium accepts text inside the empty line's BR.
  const placeholder = piece.firstElementChild;
  return { node: placeholder?.tagName === 'BR' ? placeholder : piece, offset: 0 };
}

/** The document's selection as the DOM has it, or undefined when it is not in the text. */
export function readSelection(root: HTMLElement): DocSelection | undefined {
  const selection = root.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) return undefined;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  if (anchorNode === null || focusNode === null) return undefined;
  if (!root.contains(anchorNode) || !root.contains(focusNode)) return undefined;
  const anchor = placeOf(root, anchorNode, anchorOffset);
  const focus = placeOf(root, focusNode, focusOffset);
  return anchor === undefined || focus === undefined ? undefined : { anchor, focus };
}

/** A range of the DOM (the browser's target ranges) in the text. */
export function selectionOfRange(root: HTMLElement, range: StaticRange): DocSelection | undefined {
  const anchor = placeOf(root, range.startContainer, range.startOffset);
  const focus = placeOf(root, range.endContainer, range.endOffset);
  return anchor === undefined || focus === undefined ? undefined : { anchor, focus };
}

/** Puts the DOM's selection where the document's is; false when a paragraph is not drawn. */
export function writeSelection(root: HTMLElement, selection: DocSelection): boolean {
  const pieces = piecesById(root);
  const anchor = domOf(pieces, selection.anchor);
  const focus = domOf(pieces, selection.focus);
  if (anchor === undefined || focus === undefined) return false;
  const dom = root.ownerDocument.getSelection();
  if (dom === null) return false;
  if (
    dom.anchorNode === anchor.node &&
    dom.anchorOffset === anchor.offset &&
    dom.focusNode === focus.node &&
    dom.focusOffset === focus.offset
  ) {
    return true;
  }
  dom.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  return true;
}

/** A DOM range over the text from one place to another. */
export function rangeOf(
  pieces: ReadonlyMap<string, HTMLElement[]>,
  from: Place,
  to: Place,
): Range | undefined {
  const start = domOf(pieces, from);
  const end = domOf(pieces, to);
  if (start === undefined || end === undefined) return undefined;
  const range = new Range();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range;
}

/** The place nearest a point on the screen, in the text. */
export function placeAtPoint(root: HTMLElement, x: number, y: number): Place | undefined {
  const piece = nearestPiece(root, x, y);
  return piece && placeInPiece(root, piece, x, y);
}

function nearestPiece(root: HTMLElement, x: number, y: number, paper?: DOMRect) {
  let best: HTMLElement | undefined;
  let distance = Infinity;
  for (const piece of root.querySelectorAll<HTMLElement>('p[data-p]')) {
    const box = piece.getBoundingClientRect();
    if (paper && (box.bottom <= paper.top || box.top >= paper.bottom)) continue;
    const dy = Math.max(0, box.top - y, y - box.bottom);
    const dx = Math.max(0, box.left - x, x - box.right);
    const d = Math.hypot(dx, dy);
    if (d < distance) {
      distance = d;
      best = piece;
    }
    if (d === 0) break;
  }
  return best;
}

function placeInPiece(
  root: HTMLElement,
  best: HTMLElement,
  x: number,
  y: number,
): Place | undefined {
  const box = best.getBoundingClientRect();
  const inX = Math.min(Math.max(x, box.left + 1), box.right - 1);
  const inY = Math.min(Math.max(y, box.top + 1), box.bottom - 1);
  const doc = root.ownerDocument;
  const position = doc.caretPositionFromPoint?.(inX, inY);
  if (position !== null && position !== undefined && best.contains(position.offsetNode)) {
    return placeOf(root, position.offsetNode, position.offset);
  }
  const range = doc.caretRangeFromPoint?.(inX, inY);
  if (range !== null && range !== undefined && best.contains(range.startContainer)) {
    return placeOf(root, range.startContainer, range.startOffset);
  }
  return {
    paragraph: best.dataset['p'] ?? '',
    at: y > box.bottom ? numberOf(best, 'to') : numberOf(best, 'from'),
  };
}

/** Page chrome resolves only to text drawn on that documentId of paper. */
export function pageSelection(
  root: HTMLElement,
  paper: DOMRect,
  x: number,
  y: number,
  extend: boolean,
) {
  const piece = nearestPiece(root, x, y, paper);
  if (!piece) return;
  const box = piece.getBoundingClientRect();
  const paragraph = piece.dataset['p'] ?? '';
  const edge = (key: string) => ({ paragraph, at: numberOf(piece, key) });
  let focus: Place | undefined;
  if (y < box.top) focus = edge('from');
  else if (y >= box.bottom) focus = edge('to');
  else if (x < box.left) {
    const scale = box.width / (piece.offsetWidth || box.width);
    const lines = measureLines([piece], scale);
    let bottom = box.top;
    let line = 0;
    while (line < lines.heights.length - 1 && (bottom += (lines.heights[line] ?? 0) * scale) <= y)
      line++;
    focus = { paragraph, at: lines.start(line) ?? numberOf(piece, 'from') };
    if (!extend)
      return {
        anchor: focus,
        focus: { paragraph, at: lines.start(line + 1) ?? numberOf(piece, 'to') },
      };
  } else focus = placeInPiece(root, piece, x, y);
  return focus && { anchor: focus, focus };
}

type Box = { top: number; bottom: number };

function lineRects(piece: HTMLElement): DOMRect[] {
  const range = new Range();
  if (piece.dataset['hasObjects'] === undefined && !piece.querySelector('[data-wrap-space]')) {
    range.selectNodeContents(piece);
    return [...range.getClientRects()];
  }
  // A picture's frame contributes to its line, while its handles and drag outline do not.
  return [...piece.childNodes].flatMap((child) => {
    if (
      child instanceof HTMLElement &&
      (child.hasAttribute('data-wrap-space') || child.hasAttribute('data-drawing-anchor'))
    )
      return [];
    if (child instanceof HTMLElement && isObject(child)) return [objectBox(child)];
    range.selectNode(child);
    return [...range.getClientRects()];
  });
}

/** The lines of a piece, top to bottom, each as high as the text or objects on it reach. */
function linesOf(piece: HTMLElement): Box[] {
  const boxes = lineRects(piece)
    .filter((r) => r.height > 0 && r.width >= 0)
    .toSorted((a, b) => a.top - b.top);
  const lines: Box[] = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    // Glyph boxes can extend slightly into the next line at single spacing. Compare
    // the shared vertical extent to the smaller box so a superscript still joins its line.
    const overlap = last ? Math.min(last.bottom, box.bottom) - Math.max(last.top, box.top) : 0;
    if (last && overlap > Math.min(box.height, last.bottom - last.top) / 4) {
      last.bottom = Math.max(last.bottom, box.bottom);
      last.top = Math.min(last.top, box.top);
    } else {
      lines.push({ top: box.top, bottom: box.bottom });
    }
  }
  return lines;
}

/** Where each line of a piece starts and ends, its content's top to its bottom, on screen. */
export function lineBounds(piece: HTMLElement, scale: number): number[] {
  const box = piece.getBoundingClientRect();
  const style = getComputedStyle(piece);
  // The padding is in CSS pixels; the box is as shown, zoomed (`scale`).
  const top = box.top + Number.parseFloat(style.paddingTop) * scale;
  const bottom = box.bottom - Number.parseFloat(style.paddingBottom) * scale;
  const lines = linesOf(piece);
  if (lines.length <= 1) return [top, bottom];
  const bounds = [top];
  for (let i = 1; i < lines.length; i++) {
    bounds.push(((lines[i - 1]?.bottom ?? top) + (lines[i]?.top ?? bottom)) / 2);
  }
  bounds.push(bottom);
  return bounds;
}

/** Chromium's lineboundary navigation stops inside an inline-block tab. Use the same drawn lines as pagination. */
export function tabbedLineEdge(root: HTMLElement, place: Place, end: boolean): Place | undefined {
  const piece = pieceAt(piecesById(root).get(place.paragraph) ?? [], place.at);
  if (!piece?.querySelector('[data-tab]')) return;
  const scale = piece.getBoundingClientRect().width / (piece.offsetWidth || 1);
  const lines = measureLines([piece], scale);
  let from = numberOf(piece, 'from');
  for (let i = 1; i < lines.heights.length; i++) {
    const next = lines.start(i);
    if (next === undefined) continue;
    if (next > place.at) {
      const hardBreak = piece.textContent?.[next - 1 - numberOf(piece, 'from')] === '\n';
      return { paragraph: place.paragraph, at: end ? next - Number(hardBreak) : from };
    }
    from = next;
  }
  return { paragraph: place.paragraph, at: end ? numberOf(piece, 'to') : from };
}

/** Move to the neighboring drawn line in reading order, keeping x relative to the column. */
export function columnLine(root: HTMLElement, down: boolean, preferredX?: number) {
  const sel = root.ownerDocument.getSelection();
  const node = sel?.focusNode;
  if (!sel || !node) return;
  const el = node instanceof Element ? node : node.parentElement;
  const piece = el?.closest<HTMLElement>('p[data-column]');
  if (!piece || !root.contains(piece)) return;
  const range = new Range();
  range.setStart(node, sel.focusOffset);
  range.collapse(true);
  const box = piece.getBoundingClientRect();
  const scale = box.width / (piece.offsetWidth || box.width);
  const caret = range.getClientRects()[0] ?? el?.closest('.doc-break-end')?.getBoundingClientRect();
  const x = preferredX ?? (caret ? caret.left - box.left : 0);
  let bounds = lineBounds(piece, scale);
  const middle = caret ? (caret.top + caret.bottom) / 2 : box.top;
  const end = bounds.findIndex((y, i) => i > 0 && y > middle);
  let line = (end < 0 ? bounds.length - 2 : end - 1) + (down ? 1 : -1);
  let target = piece;
  if (line < 0 || line >= bounds.length - 1) {
    const pieces = [...root.querySelectorAll<HTMLElement>('p[data-p]')];
    const next = pieces[pieces.indexOf(piece) + (down ? 1 : -1)];
    if (!next?.hasAttribute('data-column')) return;
    target = next;
    bounds = lineBounds(next, scale);
    line = down ? 0 : bounds.length - 2;
  }
  const top = bounds[line];
  const bottom = bounds[line + 1];
  if (top === undefined || bottom === undefined) return;
  let y = (top + bottom) / 2;
  const canvas = root.closest('.doc-canvas');
  if (canvas) {
    // A column can start a screen above the caret. Point hit-testing requires a visible line.
    const viewport = canvas.getBoundingClientRect();
    const ruler = canvas.querySelector('.doc-ruler-bar')?.getBoundingClientRect().height ?? 0;
    const scroll = canvas.scrollTop;
    canvas.scrollTop +=
      Math.min(0, top - viewport.top - ruler) + Math.max(0, bottom - viewport.bottom);
    const targetBox = target.getBoundingClientRect();
    const hitX = Math.min(targetBox.right - 1, targetBox.left + x);
    canvas.scrollLeft +=
      Math.min(0, hitX - viewport.left - 1) + Math.max(0, hitX - viewport.right + 1);
    y -= canvas.scrollTop - scroll;
  }
  const place = placeInPiece(root, target, target.getBoundingClientRect().left + x, y);
  return place && { place, x };
}

/** Screen bounds are valid for this drawing only. Index the pieces by their cumulative
 * line counts so each page break searches only the piece containing that line. */
export function measureLines(pieces: readonly HTMLElement[], scale: number) {
  const heights: number[] = [];
  const measured = pieces.map((piece) => {
    const first = heights.length;
    const bounds = lineBounds(piece, scale);
    for (let i = 1; i < bounds.length; i++) {
      heights.push(((bounds[i] ?? 0) - (bounds[i - 1] ?? 0)) / scale);
    }
    return { first, piece, bounds };
  });
  function start(line: number): number | undefined {
    let left = 0;
    let right = measured.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if ((measured[mid]?.first ?? 0) <= line) left = mid + 1;
      else right = mid;
    }
    const found = measured[left - 1];
    if (found === undefined || line >= heights.length) return undefined;
    const { piece, first, bounds } = found;
    const local = line - first;
    if (local === 0) return numberOf(piece, 'from');
    const below = bounds[local] ?? 0;
    const range = new Range();
    for (const run of piece.querySelectorAll<HTMLElement>('[data-at]')) {
      if (run.classList.contains('doc-break-end') && run.getBoundingClientRect().top >= below - 1)
        return numberOf(run, 'at');
      if (run.hasAttribute('data-drawing-anchor')) continue;
      if (isObject(run)) {
        if (objectBox(run).top >= below - 1) return numberOf(run, 'at');
        continue;
      }
      const text = run.firstChild;
      if (text === null || text.nodeType !== Node.TEXT_NODE) continue;
      const length = text.textContent?.length ?? 0;
      range.selectNodeContents(text);
      const rects = range.getClientRects();
      const last = rects[rects.length - 1];
      if (last === undefined || last.bottom <= below) continue;
      // The first character below the line's top: where the line starts.
      let lo = 0;
      let hi = length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(text, mid);
        range.setEnd(text, Math.min(length, mid + 1));
        const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
        if (rect.top >= below - 1) hi = mid;
        else lo = mid + 1;
      }
      if (lo < length) {
        const code = text.textContent?.charCodeAt(lo) ?? 0;
        // Not between the two halves of a character.
        const at = code >= 0xdc00 && code <= 0xdfff ? lo - 1 : lo;
        return numberOf(run, 'at') + at;
      }
    }
    return undefined;
  }
  return { heights, start };
}

/** The boxes of the text from one place to another, or its caret's, on screen. */
export function boxesOf(
  pieces: ReadonlyMap<string, HTMLElement[]>,
  from: Place,
  to: Place,
  scale: number,
): DOMRect[] {
  const range = rangeOf(pieces, from, to);
  if (range === undefined) return [];
  if (range.collapsed) {
    const rect = range.getClientRects()[0];
    if (rect !== undefined) return [rect];
    const { startContainer, startOffset } = range;
    const next = startContainer.childNodes[startOffset];
    const before = startContainer.childNodes[startOffset - 1];
    if (next instanceof HTMLElement && isObject(next)) {
      const box = objectBox(next);
      return [new DOMRect(box.left, box.top, 0, box.height)];
    }
    if (before instanceof HTMLElement && isObject(before)) {
      const box = objectBox(before);
      return [new DOMRect(box.right, box.top, 0, box.height)];
    }
    // An empty paragraph's caret: at its start, its line's height.
    const piece = (pieces.get(to.paragraph) ?? [])[0];
    if (piece === undefined) return [];
    const box = piece.getBoundingClientRect();
    const bounds = lineBounds(piece, scale);
    const style = getComputedStyle(piece);
    const left =
      box.left +
      (Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.textIndent)) * scale;
    return [
      new DOMRect(
        left,
        bounds[0] ?? box.top,
        0,
        (bounds[1] ?? box.bottom) - (bounds[0] ?? box.top),
      ),
    ];
  }
  return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
}
