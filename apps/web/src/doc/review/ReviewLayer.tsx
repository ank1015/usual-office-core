import { useContext, useLayoutEffect, useRef, type RefObject } from 'react';
import type { DocRange } from '@usual-office/core';
import { commentTime } from '../../editor/comments/time.ts';
import { usePaneId } from '../../editor/ribbon/hosts.tsx';
import { boxesOf, piecesById } from '../dom.ts';
import { setDocView } from '../docState.ts';
import type { DocIndex } from '../model.ts';
import { selectRange } from './actions.ts';
import { ReviewAppearance } from './appearance.ts';
import { DraftComment, ThreadBody } from './comments.tsx';
import { useReview } from './useReview.ts';
import './review.css';

export function ReviewLayer({
  content,
  index,
  scale,
}: {
  content: RefObject<HTMLDivElement | null>;
  index: DocIndex;
  scale: number;
}) {
  const { editor, changes, threads, thread, current, view, viewing, decide } = useReview();
  const { person, markup } = useContext(ReviewAppearance);
  const pane = usePaneId();
  const marks = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const draft = view.draft;
  const cards = markup === 'All Markup' ? changes : [];
  useLayoutEffect(() => {
    const root = content.current,
      layer = marks.current,
      side = rail.current;
    if (!root || !layer || !side) return;
    if (!draft && !threads.length && !changes.length) {
      layer.replaceChildren();
      return;
    }
    function draw() {
      if (!root || !layer || !side) return;
      const marginSurfaces = Array.from(root.querySelectorAll<HTMLElement>('.doc-margin-text'));
      const origin = root.getBoundingClientRect();
      const pieces = piecesById(root);
      const paint = document.createDocumentFragment();
      const tops = new Map<string, number>();
      function drawRange(key: string, range: DocRange, color: string, bar: boolean) {
        // Repeated headers and footers each have their own DOM ranges. The one
        // being edited owns the card; elsewhere the first copy does.
        const margin = index.doc.header?.some((p) => p.id === range.from.paragraph)
          ? 'header'
          : index.doc.footer?.some((p) => p.id === range.from.paragraph)
            ? 'footer'
            : undefined;
        const copies = margin
          ? marginSurfaces.filter(
              (el) => el.querySelector('p') && piecesById(el).has(range.from.paragraph),
            )
          : [];
        const maps = copies.length ? copies.map((el) => piecesById(el)) : [pieces];
        maps.forEach((map, i) => {
          const boxes = boxesOf(map, range.from, range.to, scale);
          const rect =
            boxes.find((box) => box.height > 0) ??
            map.get(range.from.paragraph)?.[0]?.getBoundingClientRect();
          if (!rect) return;
          const top = (rect.top - origin.top) / scale;
          if (!tops.has(key) || copies[i]?.hasAttribute('data-active-surface')) tops.set(key, top);
          if (bar && markup === 'No Markup') return;
          // A hidden deletion has no glyph boxes. Its bar belongs to the
          // adjacent caret line in Simple Markup.
          const caret = boxes.length || !bar ? [] : boxesOf(map, range.from, range.from, scale);
          const lines = boxes.length ? boxes : caret.length ? caret : [rect];
          for (const r of lines) {
            const mark = document.createElement('i');
            mark.className = bar ? 'doc-change-bar' : 'doc-comment-shade';
            mark.style.backgroundColor = color;
            mark.style.top = (r.top - origin.top) / scale + 'px';
            mark.style.height = r.height / scale + 'px';
            if (!bar) {
              mark.style.left = (r.left - origin.left) / scale + 'px';
              mark.style.width = Math.max(2, r.width / scale) + 'px';
            }
            paint.append(mark);
          }
        });
      }
      for (const t of threads)
        drawRange(
          'c' + t.id,
          t,
          thread?.id === t.id ? person(t.messages[0]?.author ?? '').color : '#ffd846',
          false,
        );
      if (draft) drawRange('draft', draft, '#0f6cbd', false);
      for (const change of changes)
        for (const piece of change.pieces)
          drawRange('s' + change.id, piece, person(change.author).color, true);
      layer.replaceChildren(paint);
      let bottom = 0;
      const children = Array.from(side.children).filter(
        (el): el is HTMLElement => el instanceof HTMLElement,
      );
      const top = (el: HTMLElement) => tops.get(el.dataset['key'] ?? '') ?? 0;
      for (const card of children.toSorted((a, b) => top(a) - top(b))) {
        const y = Math.max(top(card), bottom);
        card.style.top = y + 'px';
        bottom = y + card.offsetHeight + 8;
      }
    }
    draw();
    const observer = new ResizeObserver(draw);
    for (const child of side.children) observer.observe(child);
    observer.observe(root);
    return () => observer.disconnect();
  });

  return (
    <>
      <div ref={marks} className="doc-review-marks" aria-hidden="true" />
      <div ref={rail} className="doc-review-rail">
        {draft && (
          <div
            className="doc-review-card"
            data-key="draft"
            role="dialog"
            aria-label="Comment"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDocView({ draft: undefined });
                editor.focusEditor();
              }
            }}
          >
            <DraftComment range={draft} />
          </div>
        )}
        {pane !== 'comments' &&
          threads.map((t) => (
            <div
              key={t.id}
              data-key={'c' + t.id}
              className="doc-review-card"
              role="dialog"
              aria-label="Comment"
              aria-current={thread?.id === t.id || undefined}
              onFocus={() => setDocView({ activeThread: t.id })}
              onPointerDown={(e) => {
                if (
                  e.target instanceof Element &&
                  e.target.closest('button,textarea,input,select,a')
                )
                  return;
                e.preventDefault();
                selectRange(t);
                editor.focusEditor();
                setDocView({ activeThread: t.id });
              }}
            >
              <ThreadBody thread={t} />
            </div>
          ))}
        {cards.map((change) => (
          <article
            key={change.id}
            data-key={'s' + change.id}
            aria-label="Suggestion"
            className="doc-review-card doc-revision"
            aria-current={current?.id === change.id || undefined}
            onPointerDown={(e) => {
              if (e.target instanceof Element && e.target.closest('button')) return;
              e.preventDefault();
              selectRange(change);
              setDocView({ activeRevision: change.id });
              editor.focusEditor();
            }}
          >
            <div className="doc-revision-by">
              <strong style={{ color: person(change.author).color }}>
                {person(change.author).name}
              </strong>
              <time dateTime={new Date(change.time).toISOString()}>{commentTime(change.time)}</time>
            </div>
            {change.pieces.map((p, i) => (
              <p key={i}>
                {p.kind}: {p.text}
              </p>
            ))}
            <button type="button" disabled={viewing} onClick={() => decide(true, [change.id])}>
              Accept
            </button>
            <button type="button" disabled={viewing} onClick={() => decide(false, [change.id])}>
              Reject
            </button>
          </article>
        ))}
      </div>
    </>
  );
}
