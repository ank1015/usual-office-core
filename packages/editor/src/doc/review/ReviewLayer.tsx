import { memo, useContext, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { DocRange } from '@usual-office/core/docs';
import { Byline } from '../../editor/comments/CommentCard.tsx';
import { commentTime } from '../../editor/comments/time.ts';
import { usePaneId } from '../../editor/ribbon/hosts.tsx';
import { boxesOf, piecesById } from '../dom.ts';
import { useDocState } from '../docState.ts';
import type { DocIndex } from '../model.ts';
import { selectRange } from './actions.ts';
import { ReviewAppearance } from './appearance.ts';
import { DraftComment, ThreadBody } from './comments.tsx';
import { useReview } from './useReview.ts';
import './review.css';
import { useBuiltIn } from '../../extensions/registry.ts';

export const ReviewLayer = memo(function ReviewLayer({
  content,
  index,
  scale,
}: {
  content: RefObject<HTMLDivElement | null>;
  index: DocIndex;
  scale: number;
}) {
  const docState = useDocState();
  const {
    editor,
    shown,
    threads: allThreads,
    thread,
    current,
    view,
    viewing,
    decide,
  } = useReview();
  const { person, markup } = useContext(ReviewAppearance);
  const pane = usePaneId();
  const marks = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const draft = view.draft;
  const withMarkup = markup === 'All Markup' || markup === 'Simple Markup';
  const comments = useBuiltIn('usual-office.comments');
  const hideComments = view.hiddenMarkup.includes('Comments') || !comments;
  const changes = useMemo(() => (withMarkup ? shown : []), [withMarkup, shown]);
  const threads = useMemo(
    () => (withMarkup && !hideComments ? allThreads : []),
    [withMarkup, hideComments, allThreads],
  );
  const cards = changes;
  const activeChange = !view.activeThread && !draft ? current : undefined;
  const activeThread =
    !view.activeRevision && !draft && (view.activeThread || !activeChange) ? thread : undefined;
  // One drawing after the commits of an edit, and when a card or the text changes size.
  const drawing = useRef<() => void>(() => undefined);
  const queued = useRef(false);
  const observed = useRef<{ observer: ResizeObserver; targets: Set<Element> }>(undefined);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => drawing.current());
    observed.current = { observer, targets: new Set() };
    return () => {
      observer.disconnect();
      observed.current = undefined;
      drawing.current = () => undefined;
    };
  }, []);
  useLayoutEffect(() => {
    const root = content.current,
      layer = marks.current,
      side = rail.current;
    if (!root || !layer || !side) return;
    if (!draft && !threads.length && !changes.length) {
      drawing.current = () => undefined;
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
          if (
            !bar &&
            !draft &&
            (markup === 'Simple Markup' || threads.find((t) => 'c' + t.id === key)?.resolved)
          )
            return;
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

      const children = Array.from(side.children).filter(
        (el): el is HTMLElement => el instanceof HTMLElement,
      );
      const heights = new Map(children.map((el) => [el, el.offsetHeight]));
      layer.replaceChildren(paint);
      const top = (el: HTMLElement) => tops.get(el.dataset['key'] ?? '') ?? 0;
      const sorted = children.toSorted((a, b) => top(a) - top(b));
      const activeKey = draft
        ? 'draft'
        : view.activeThread
          ? 'c' + view.activeThread
          : current
            ? 's' + current.id
            : thread
              ? 'c' + thread.id
              : '';
      const activeAt = sorted.findIndex((el) => el.dataset['key'] === activeKey);
      const active = sorted[activeAt];
      let bottom = 0;
      if (active) {
        // Reserve the anchor line for the open card. Fit earlier summaries above it,
        // spilling those nearest the page top underneath when there is no room.
        const y = top(active);
        active.style.top = y + 'px';
        bottom = y + (heights.get(active) ?? 0) + 8;
        let above = y;
        const earlier = sorted.splice(0, activeAt + 1).slice(0, -1);
        while (earlier.length) {
          const card = earlier.at(-1);
          if (!card || above - (heights.get(card) ?? 0) - 8 < 0) break;
          above = Math.min(top(card), above - (heights.get(card) ?? 0) - 8);
          card.style.top = above + 'px';
          earlier.pop();
        }
        sorted.unshift(...earlier);
      }
      for (const card of sorted) {
        const y = Math.max(top(card), bottom);
        card.style.top = y + 'px';
        bottom = y + (heights.get(card) ?? 0) + 8;
      }
    }
    drawing.current = draw;
    // An edit commits up to three times before it is painted. The pages and cards are drawn
    // once, after the last of them and before the paint.
    if (!queued.current) {
      queued.current = true;
      queueMicrotask(() => {
        queued.current = false;
        drawing.current();
      });
    }
    // Watched once each: observing again would report each size again, and draw again.
    const watch = observed.current;
    if (!watch) return;
    const now = new Set<Element>([root, ...side.children]);
    for (const target of watch.targets)
      if (!now.has(target)) {
        watch.observer.unobserve(target);
        watch.targets.delete(target);
      }
    for (const target of now)
      if (!watch.targets.has(target)) {
        watch.observer.observe(target);
        watch.targets.add(target);
      }
  }, [
    content,
    index,
    scale,
    draft,
    threads,
    changes,
    thread,
    current,
    markup,
    person,
    view.activeThread,
    pane,
  ]);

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
                docState.set({ draft: undefined });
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
              aria-current={activeThread?.id === t.id || undefined}
              onFocus={() => docState.set({ activeThread: t.id })}
              onPointerDown={(e) => {
                if (
                  e.target instanceof Element &&
                  e.target.closest('button,textarea,input,select,a')
                )
                  return;
                e.preventDefault();
                selectRange(t);
                editor.focusEditor();
                docState.set({ activeThread: t.id });
              }}
            >
              <ThreadBody thread={t} active={activeThread?.id === t.id} />
            </div>
          ))}
        {cards.map((change) => (
          <article
            key={change.id}
            data-key={'s' + change.id}
            aria-label="Suggestion"
            className="doc-review-card doc-revision"
            aria-current={activeChange?.id === change.id || undefined}
            onPointerDown={(e) => {
              if (e.target instanceof Element && e.target.closest('button')) return;
              e.preventDefault();
              selectRange(change);
              docState.set({ activeRevision: change.id });
              editor.focusEditor();
            }}
          >
            <button
              type="button"
              className="doc-review-summary"
              onPointerDown={(e) => e.preventDefault()}
              aria-expanded={activeChange?.id === change.id}
              onClick={() => {
                selectRange(change);
                docState.set({ activeRevision: change.id, activeThread: undefined });
                editor.focusEditor();
              }}
            >
              <Byline author={person(change.author).name}>
                <time dateTime={new Date(change.time).toISOString()}>
                  {commentTime(change.time)}
                </time>
              </Byline>
              {change.pieces
                .slice(0, activeChange?.id === change.id ? undefined : 1)
                .map((p, i) => (
                  <span key={i}>{p.kind === 'Table' ? p.text : p.kind + ': ' + p.text}</span>
                ))}
            </button>
            {activeChange?.id === change.id && (
              <>
                <button type="button" disabled={viewing} onClick={() => decide(true, [change.id])}>
                  Accept
                </button>
                <button type="button" disabled={viewing} onClick={() => decide(false, [change.id])}>
                  Reject
                </button>
              </>
            )}
          </article>
        ))}
      </div>
    </>
  );
});
