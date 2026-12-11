import { pageOfParagraph } from './sections.ts';
import type { DrawingAnchor } from '@usual-office/core';
import { boxesOf, piecesById, placeAtPoint, placeOf, readSelection } from './dom.ts';
import {
  caretAt,
  collapsed,
  lengthOf,
  textOf,
  type DocIndex,
  type DocSelection,
  type Place,
} from './model.ts';
import { pictureSelection } from './picture/edits.ts';
import { cellSelection } from './table/commands.ts';

type MouseHost = {
  current: () => DocIndex | undefined;
  selection: () => DocSelection | undefined;
  select: (at: DocSelection) => void;
  drop: (
    source: DocSelection,
    target: Place,
    copy: boolean,
    table?: string,
    anchor?: DrawingAnchor,
  ) => void;
  external: (data: DataTransfer, place: Place) => void;
};
type Press = {
  x: number;
  y: number;
  source: DocSelection;
  index: DocIndex;
  table?: string;
  floating?: { anchor: DrawingAnchor; dx: number; dy: number };
  object: boolean;
  moved: boolean;
};
const copyDrag = (e: MouseEvent) => e.altKey || e.ctrlKey;

function hitSelection(root: HTMLElement, e: MouseEvent) {
  const dom = root.ownerDocument.getSelection();
  if (!dom?.rangeCount || dom.isCollapsed || !root.contains(dom.anchorNode)) return false;
  return [...dom.getRangeAt(0).getClientRects()].some(
    (r) => e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom,
  );
}

export function mouseEditing(root: HTMLElement, content: HTMLElement, host: MouseHost) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let marker: HTMLDivElement | undefined;
  let press: Press | undefined;
  let margin: { start: DocSelection; x: number; y: number; moved: boolean } | undefined;
  let frame = 0;
  function clear() {
    press = undefined;
    margin = undefined;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    marker?.remove();
    content.removeAttribute('data-drag-cursor');
  }
  function show(x: number, y: number) {
    const place = placeAtPoint(root, x, y);
    const box = place && boxesOf(piecesById(root), place, place, 1)[0];
    if (!box) {
      marker?.remove();
      return;
    }
    if (!marker) {
      marker = document.createElement('div');
      marker.className = 'doc-drop-caret';
      marker.setAttribute('aria-hidden', 'true');
    }
    Object.assign(marker.style, {
      left: box.left + 'px',
      top: box.top + 'px',
      height: box.height + 'px',
    });
    if (!marker.isConnected) document.body.append(marker);
    return place;
  }
  function line(y: number) {
    const box = root.getBoundingClientRect();
    const anchor = placeAtPoint(root, box.left + 1, y),
      focus = placeAtPoint(root, box.right - 1, y);
    return anchor && focus && { anchor, focus };
  }
  function marginRange(y: number) {
    const last = line(y);
    if (!margin || !last) return;
    const backwards = (host.current()?.compare(last.anchor, margin.start.anchor) ?? 0) < 0;
    host.select(
      backwards
        ? { anchor: margin.start.focus, focus: last.anchor }
        : { anchor: margin.start.anchor, focus: last.focus },
    );
  }
  function scrollMargin() {
    const canvas = content.closest<HTMLElement>('.doc-canvas');
    if (!margin || !canvas) return;
    const b = canvas.getBoundingClientRect();
    const dy = Math.min(0, margin.y - b.top - 12) + Math.max(0, margin.y - b.bottom + 12);
    if (dy) {
      canvas.scrollTop += Math.sign(dy) * Math.min(40, Math.abs(dy));
      marginRange(Math.max(b.top + 1, Math.min(b.bottom - 1, margin.y)));
    }
    frame = requestAnimationFrame(scrollMargin);
  }

  const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  function selectSentence(index: DocIndex, e: MouseEvent) {
    const place = placeAtPoint(root, e.clientX, e.clientY);
    const p = place && index.paragraph(place.paragraph);
    if (!place || !p) return;
    const segments = sentences.segment(textOf(p));
    const sentence = segments.containing(Math.min(place.at, Math.max(0, lengthOf(p) - 1)));
    if (!sentence) return;
    host.select({
      anchor: { ...place, at: sentence.index },
      focus: { ...place, at: sentence.index + sentence.segment.trimEnd().length },
    });
  }
  content.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0 || !(e.target instanceof Element) || e.shiftKey) return;
      const index = host.current();
      if (!index) return;
      if (!root.contains(e.target)) {
        if (
          !root.matches('.doc-body-input') ||
          e.target.closest('button,.doc-margin,.doc-note') ||
          e.clientX >= root.getBoundingClientRect().left
        )
          return;
        const first = line(e.clientY);
        if (!first) return;
        if (e.detail === 1) {
          margin = { start: first, x: e.clientX, y: e.clientY, moved: false };
          return;
        }
        const p = index.paragraph(first.anchor.paragraph);
        if (!p) return;
        e.preventDefault();
        host.select(
          e.detail >= 3
            ? { anchor: index.start(), focus: index.end(), throughMark: true }
            : {
                anchor: { paragraph: p.id, at: 0 },
                focus: { paragraph: p.id, at: lengthOf(p) },
                throughMark: true,
              },
        );
        return;
      }
      const sentenceClick = (e.metaKey || e.ctrlKey) && !e.target.closest('a');
      if (e.detail !== 1) {
        if (sentenceClick && !e.target.closest('button,[role=separator],[data-doc-object]')) {
          e.preventDefault();
          selectSentence(index, e);
        }
        return;
      }
      const table = e.target.closest<HTMLElement>('[data-drag-table]')?.dataset['dragTable'];
      if (!table && e.target.closest('button,[role=separator]')) return;
      const grid = table && index.tables.get(table);
      const run = e.target.closest<HTMLElement>('[data-doc-object="picture"]');
      const object = run && placeOf(root, run, 0);
      const selected = host.selection();
      const source = grid
        ? cellSelection(grid.cells[0]?.cell, grid.cells.at(-1)?.cell)
        : object
          ? pictureSelection(object)
          : selected && !collapsed(selected) && hitSelection(root, e)
            ? selected
            : undefined;
      if (source) {
        e.preventDefault();
        host.select(source);
        press = {
          source,
          index,
          x: e.clientX,
          y: e.clientY,
          moved: false,
          ...(run?.dataset['drawingAnchor'] && {
            floating: {
              anchor: JSON.parse(run.dataset['drawingAnchor']),
              dx: e.clientX - run.getBoundingClientRect().left,
              dy: e.clientY - run.getBoundingClientRect().top,
            },
          }),
          object: !!object || !!grid,
          ...(table && { table }),
        };
        return;
      }
      if (sentenceClick && !object && !grid) {
        e.preventDefault();
        selectSentence(index, e);
      }
    },
    options,
  );
  root.ownerDocument.addEventListener(
    'mousemove',
    (e) => {
      if (!press && !margin) {
        if (e.buttons || !(e.target instanceof Node) || !content.contains(e.target)) {
          delete content.dataset['dragCursor'];
        } else if (e.clientX < root.getBoundingClientRect().left)
          content.dataset['dragCursor'] = 'margin';
        else if (hitSelection(root, e)) content.dataset['dragCursor'] = 'move';
        else delete content.dataset['dragCursor'];
        return;
      }
      if (!e.buttons) {
        clear();
        return;
      }
      if (margin) {
        if (!margin.moved && Math.hypot(e.clientX - margin.x, e.clientY - margin.y) < 4) return;
        if (!margin.moved) frame = requestAnimationFrame(scrollMargin);
        margin.moved = true;
        margin.y = e.clientY;
        marginRange(e.clientY);
      }
      if (press) {
        if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
        press.moved = true;
        content.dataset['dragCursor'] = copyDrag(e) ? 'copy' : 'move';
        show(e.clientX, e.clientY);
      }
    },
    options,
  );
  root.ownerDocument.addEventListener(
    'mouseup',
    (e) => {
      const drag = press;
      const target = drag && placeAtPoint(root, e.clientX, e.clientY);
      clear();
      if (!drag) {
        const object =
          e.target instanceof Element &&
          e.target.closest<HTMLElement>('[data-doc-object="picture"]');
        const at = object && placeOf(root, object, 0),
          sel = at && readSelection(root);
        const index = host.current();
        if (sel && at && index && !collapsed(sel))
          host.select({
            anchor: sel.anchor,
            focus: { ...at, at: at.at + (index.compare(sel.anchor, at) <= 0 ? 1 : 0) },
          });
        return;
      }
      if (e.button !== 0 || drag.index !== host.current()) return;
      if (!target) return;
      if (drag.moved) {
        if (!content.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
        let anchor: DrawingAnchor | undefined;
        if (drag.floating) {
          const { anchor: was, dx, dy } = drag.floating;
          const p = piecesById(root)
            .get(target.paragraph)
            ?.findLast((piece) => Number(piece.dataset['from']) <= target.at);
          const page = content
            .closest('.doc-pages')
            ?.querySelectorAll('.doc-page')
            .item(Number(p?.dataset['drawingPage'] ?? 0))
            ?.getBoundingClientRect();
          if (!page || !p) return;
          const points = pageOfParagraph(drag.index.doc, target.paragraph).width / page.width;
          const fixed =
            was.vertical.relativeFrom === 'page' || was.vertical.relativeFrom === 'margin';
          anchor = {
            ...was,
            horizontal: { relativeFrom: 'page', offset: (e.clientX - dx - page.left) * points },
            vertical: {
              relativeFrom: fixed ? 'page' : 'paragraph',
              offset:
                (e.clientY - dy - (fixed ? page.top : p.getBoundingClientRect().top)) * points,
            },
          };
        }
        host.drop(drag.source, target, copyDrag(e), drag.table, anchor);
      } else if (!drag.object) {
        if (e.metaKey || e.ctrlKey) selectSentence(drag.index, e);
        else host.select(caretAt(target));
      }
    },
    options,
  );
  // Chromium can include the next paragraph's start in a double-click at line end.
  // Limit the completed word gesture to its paragraph, preserving native word dragging.
  root.addEventListener(
    'dblclick',
    (event) => {
      const range = readSelection(root);
      if (!range || range.anchor.paragraph === range.focus.paragraph) return;
      const hit = placeAtPoint(root, event.clientX, event.clientY);
      const p = hit && host.current()?.paragraph(hit.paragraph);
      if (p && p.id === range.anchor.paragraph && range.focus.at === 0)
        host.select({ anchor: range.anchor, focus: { paragraph: p.id, at: lengthOf(p) } });
    },
    options,
  );
  root.ownerDocument.defaultView?.addEventListener('blur', clear, options);
  root.ownerDocument.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') clear();
    },
    options,
  );
  content.addEventListener(
    'dragover',
    (e) => {
      if (!e.dataTransfer?.types.some((t) => ['Files', 'text/html', 'text/plain'].includes(t)))
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      show(e.clientX, e.clientY);
    },
    options,
  );
  content.addEventListener(
    'dragleave',
    (e) => {
      if (!(e.relatedTarget instanceof Node) || !content.contains(e.relatedTarget))
        marker?.remove();
    },
    options,
  );
  content.addEventListener(
    'drop',
    (e) => {
      e.preventDefault();
      clear();
      const place = placeAtPoint(root, e.clientX, e.clientY);
      if (place && e.dataTransfer) host.external(e.dataTransfer, place);
    },
    options,
  );
  return () => {
    listeners.abort();
    if (press || margin || marker || content.dataset?.['dragCursor']) clear();
  };
}
