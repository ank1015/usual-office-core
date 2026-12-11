// The thumbnails pane (SLIDES-EDIT-002): each slide's number and picture, selected by click,
// Shift-click and ⌘-click, moved by dragging, with PowerPoint's keys and right-click menu.
import type { Deck, Summary } from '@usual-office/core/slides';
import {
  Fragment,
  type KeyboardEvent,
  memo,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, type MenuEntry, useDropdown } from '../editor/ribbon/menu.tsx';
import {
  copySelection,
  cutSelection,
  deleteSlides,
  duplicateSlides,
  moveSlides,
  newSlide,
  paste,
  selectedSlides,
} from './commands.ts';
import { imageOf } from './images.ts';
import { SectionName } from './SectionName.tsx';
import { renameSection } from './sections.ts';
import { sectionMenu as sectionEntries, slideMenu } from './views/slideMenu.ts';
import { measure } from './measure.ts';
import { paintSlide } from './paint.ts';
import { drawThumb, watchThumb } from './thumbDraw.ts';
import { ThumbComments } from './comments/Comments.tsx';
import { useCommentsVersion, useDeckVersion, useRepaint, useThemeVersion } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

/** Cached DOM geometry captured once on `pointerdown` to avoid layout thrash during drag. */
type CachedDragGeometry = {
  boxTop: number;
  items: { mid: number; top: number; bottom: number }[];
  headers: { id: string; top: number; bottom: number; to: number }[];
};

/** The thumbnail's width, in CSS px. */
const WIDTH = 172;

export const Thumbnails = memo(function Thumbnails({
  book,
  view,
}: {
  book: SlidesBook;
  view: SlidesView;
}) {
  useDeckVersion(book);
  const themeVersion = useThemeVersion(book);
  useCommentsVersion(book);
  const repaint = useRepaint();
  const shown = useView(view, (s) => s.slide);
  const chosen = useView(view, (s) => s.slides);
  const open = useView(view, (s) => s.thumbnails);
  const summary = book.deck.summary();
  // Theme/master revision: changes only when themes, masters, or layouts change — zero
  // `JSON.stringify(book.deck.themes())` per keystroke!
  const design = String(themeVersion);
  const list = useRef<HTMLDivElement>(null);
  const menu = useDropdown();
  const sectionMenu = useDropdown();
  const sections = book.deck.sections();
  const [section, setSection] = useState<string>();
  const [drag, setDrag] = useState<{
    from: number;
    to: number | undefined;
    line: number | undefined;
    /** Dropped under a section's header: the section the slides join. */
    section?: string | undefined;
    /** A selected slide pressed without a modifier: it alone is selected if not dragged. */
    alone?: string | undefined;
  }>();
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dragGeometry = useRef<CachedDragGeometry | undefined>(undefined);
  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const menuRef = useRef(menu);
  menuRef.current = menu;

  // The shown slide stays in view.
  useLayoutEffect(() => {
    list.current
      ?.querySelector(`[data-slide="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown]);

  const pick = useCallback(
    (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, id: string) => {
      const ids = summaryRef.current.slides.map((s) => s.id);
      const currentShown = shownRef.current;
      const currentChosen = chosenRef.current;
      if (e.shiftKey && currentShown) {
        const a = ids.indexOf(currentShown);
        const b = ids.indexOf(id);
        const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
        view.set({ slides: range, focus: 'thumbnails' });
        return;
      }
      if (e.metaKey || e.ctrlKey) {
        const next = currentChosen.includes(id)
          ? currentChosen.filter((s) => s !== id)
          : [...currentChosen, id];
        if (next.length) view.set({ slides: next, slide: id, objects: [], focus: 'thumbnails' });
        return;
      }
      view.set({ slide: id, slides: [id], objects: [], focus: 'thumbnails' });
    },
    [view],
  );

  /** Capture slide & section header rects once at drag start so `pointermove` does zero DOM reads. */
  const captureDragGeometry = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const scrollTop = el.scrollTop;
    const moving = new Set(selectedSlides(book, view));
    const items: CachedDragGeometry['items'] = [];
    for (const item of el.querySelectorAll<HTMLElement>('[data-slide]')) {
      if (moving.has(item.dataset['slide'] ?? '')) continue;
      const r = item.getBoundingClientRect();
      const top = r.top - box.top + scrollTop;
      const bottom = r.bottom - box.top + scrollTop;
      items.push({ top, bottom, mid: (top + bottom) / 2 });
    }
    const headers: CachedDragGeometry['headers'] = [];
    const curSections = sectionsRef.current;
    const curSlides = summaryRef.current.slides;
    for (const head of el.querySelectorAll<HTMLElement>('[data-section]')) {
      const id = head.dataset['section'];
      const found = curSections.find((x) => x.id === id);
      if (!found) continue;
      const r = head.getBoundingClientRect();
      const to = curSlides.filter((x) => x.index < found.start && !moving.has(x.id)).length;
      headers.push({
        id: found.id,
        top: r.top - box.top + scrollTop,
        bottom: r.bottom - box.top + scrollTop,
        to,
      });
    }
    dragGeometry.current = { boxTop: box.top, items, headers };
  }, [book, view]);

  const onThumbPointerDown = useCallback(
    (slideId: string, e: PointerEvent<HTMLDivElement>) => {
      const currentChosen = chosenRef.current;
      if (e.button === 2) {
        if (!currentChosen.includes(slideId)) pick(e, slideId);
        return;
      }
      if (e.button !== 0) return;
      const modified = e.shiftKey || e.metaKey || e.ctrlKey;
      if (!currentChosen.includes(slideId) || modified) pick(e, slideId);
      else view.set({ slide: slideId, objects: [], focus: 'thumbnails' });
      e.currentTarget.setPointerCapture(e.pointerId);
      captureDragGeometry();
      const alone = currentChosen.includes(slideId) && !modified ? slideId : undefined;
      setDrag({ from: e.clientY, to: undefined, line: undefined, alone });
    },
    [pick, view, captureDragGeometry],
  );

  const onThumbPointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const cur = dragRef.current;
    if (!cur) return;
    if (cur.to === undefined && Math.abs(e.clientY - cur.from) < 6) return;
    const geom = dragGeometry.current;
    const el = list.current;
    if (!geom || !el) return;
    const contentY = e.clientY - geom.boxTop + el.scrollTop;
    const header = geom.headers.find((h) => contentY >= h.top && contentY <= h.bottom);
    if (header) {
      setDrag({ ...cur, to: header.to, line: header.bottom + 2, section: header.id });
      return;
    }
    let to = 0;
    for (const item of geom.items) {
      if (contentY > item.mid) to++;
    }
    const before = geom.items[to];
    const after = geom.items[to - 1];
    const line = before ? before.top - 4 : after ? after.bottom + 4 : undefined;
    setDrag({ ...cur, to, line, section: undefined });
  }, []);

  const onThumbPointerUp = useCallback(() => {
    const cur = dragRef.current;
    dragGeometry.current = undefined;
    if (cur?.to !== undefined) moveSlides(book, view, cur.to, cur.section);
    // A click on one of several selected slides selects it alone, as PowerPoint.
    else if (cur?.alone) view.set({ slides: [cur.alone], slide: cur.alone });
    setDrag(undefined);
  }, [book, view]);

  const onThumbContextMenu = useCallback((e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    menuRef.current.show({ getBoundingClientRect: () => at });
  }, []);

  const thumbHeight = (WIDTH * summary.height) / summary.width;
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);

  if (!open)
    return (
      <div className="sl-thumbs sl-thumbs-closed">
        <button
          type="button"
          className="x-bar-button sl-pane-toggle"
          aria-label="Show Thumbnails"
          data-tip="Show Thumbnails"
          onClick={() => view.set({ thumbnails: true })}
        >
          <Icon icon="slides:expand-pane" size={16} />
        </button>
      </div>
    );

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const mod = e.metaKey || e.ctrlKey;
    const ids = summary.slides.map((s) => s.id);
    const at = shown ? ids.indexOf(shown) : -1;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next =
        ids[Math.min(ids.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) pick({ shiftKey: e.shiftKey, metaKey: false, ctrlKey: false }, next);
      if (next && !e.shiftKey) view.set({ slide: next });
      done();
    } else if (e.key === 'Home' || e.key === 'End') {
      const next = e.key === 'Home' ? ids[0] : ids.at(-1);
      if (next) view.show(next);
      done();
    } else if (e.key === 'Enter') {
      newSlide(book, view);
      view.set({ focus: 'thumbnails' });
      done();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      deleteSlides(book, view);
      done();
    } else if (mod && e.key.toLowerCase() === 'd') {
      duplicateSlides(book, view);
      done();
    } else if (mod && e.key.toLowerCase() === 'c') {
      view.set({ focus: 'thumbnails' });
      copySelection(book, view);
      done();
    } else if (mod && e.key.toLowerCase() === 'x') {
      view.set({ focus: 'thumbnails' });
      cutSelection(book, view);
      done();
    } else if (mod && e.key.toLowerCase() === 'v') {
      paste(book, view);
      done();
    } else if (mod && e.key.toLowerCase() === 'a') {
      view.set({ slides: ids });
      done();
    }
  }

  const contextEntries = (): MenuEntry[] => slideMenu(book, view, false, { thumbnails: true });

  return (
    <div className="sl-thumbs">
      <button
        type="button"
        className="x-bar-button sl-pane-toggle"
        aria-label="Hide Thumbnails"
        data-tip="Hide Thumbnails"
        onClick={() => view.set({ thumbnails: false })}
      >
        <Icon icon="slides:collapse-pane" size={16} />
      </button>
      <div
        ref={list}
        className="sl-thumb-list"
        role="listbox"
        aria-label="Slides"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={key}
        onFocus={() => view.set({ focus: 'thumbnails' })}
      >
        {summary.slides.map((s) => (
          <Fragment key={s.id}>
            {sections
              .filter((x) => x.start === s.index)
              .map((x) => (
                <div
                  key={x.id}
                  className="sl-section"
                  data-section={x.id}
                  onClick={(e) => {
                    if ((e.target as Element).closest('button')) return;
                    const ids = summary.slides.filter((y) => y.section === x.id).map((y) => y.id);
                    if (ids[0]) view.set({ slides: ids, slide: ids[0], objects: [] });
                  }}
                  onDoubleClick={() => renameSection(view, x)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSection(x.id);
                    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
                    sectionMenu.show({ getBoundingClientRect: () => at });
                  }}
                >
                  <SectionName book={book} view={view} section={x} />
                </div>
              ))}
            {
              <ThumbItem
                key={s.id}
                deck={book.deck}
                slide={s}
                number={summary.firstSlideNumber + s.index}
                width={WIDTH}
                height={thumbHeight}
                repaint={repaint}
                design={design}
                commentCount={book.openCommentCount(s.id)}
                shown={s.id === shown}
                selected={chosenSet.has(s.id)}
                onPointerDown={onThumbPointerDown}
                onPointerMove={onThumbPointerMove}
                onPointerUp={onThumbPointerUp}
                onContextMenu={onThumbContextMenu}
              />
            }
          </Fragment>
        ))}
        {drag?.to !== undefined && <div className="sl-drop-line" style={{ top: drag.line ?? 0 }} />}
      </div>
      <Dropdown state={menu} label="Slide">
        {() => <MenuEntries entries={contextEntries()} />}
      </Dropdown>
      <Dropdown state={sectionMenu} label="Section">
        {() => (
          <MenuEntries
            entries={sectionEntries(
              book,
              view,
              sections.find((x) => x.id === section),
            )}
          />
        )}
      </Dropdown>
    </div>
  );
});

type ThumbItemProps = {
  deck: Deck;
  slide: Summary['slides'][number];
  /** The slide's number, from the deck's first slide number. */
  number: number;
  width: number;
  height: number;
  repaint: number;
  design: string;
  commentCount: number;
  shown: boolean;
  selected: boolean;
  onPointerDown: (slideId: string, e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onContextMenu: (e: MouseEvent<HTMLDivElement>) => void;
};

function sameThumbItem(a: ThumbItemProps, b: ThumbItemProps): boolean {
  return (
    a.deck === b.deck &&
    a.slide.id === b.slide.id &&
    a.slide.revision === b.slide.revision &&
    a.slide.layout === b.slide.layout &&
    a.slide.index === b.slide.index &&
    a.slide.title === b.slide.title &&
    a.slide.hidden === b.slide.hidden &&
    a.number === b.number &&
    a.width === b.width &&
    a.height === b.height &&
    a.repaint === b.repaint &&
    a.design === b.design &&
    a.commentCount === b.commentCount &&
    a.shown === b.shown &&
    a.selected === b.selected &&
    a.onPointerDown === b.onPointerDown &&
    a.onPointerMove === b.onPointerMove &&
    a.onPointerUp === b.onPointerUp &&
    a.onContextMenu === b.onContextMenu
  );
}

const ThumbItem = memo(function ThumbItem({
  deck,
  slide,
  number,
  width,
  height,
  repaint,
  design,
  commentCount,
  shown,
  selected,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onContextMenu,
}: ThumbItemProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Only a thumbnail in the pane's view is drawn (SLIDES-RENDER-005).
  useLayoutEffect(() => {
    const el = canvas.current;
    return el ? watchThumb(el, el.closest('.sl-thumb-list')) : undefined;
  }, []);
  // Drawn again when the slide, its layout or master, or a measure or picture changes.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.round(width * dpr);
      el.height = Math.round(height * dpr);
      const ctx = el.getContext('2d');
      if (!ctx) return;
      let list;
      try {
        list = deck.displayList(slide.id, measure);
      } catch {
        return;
      }
      paintSlide(ctx, list, {
        scale: (width * dpr) / deck.summary().width,
        image: (asset) => imageOf(deck, asset),
      });
      // What it shows: drawn again when the slide, a face or a picture changed.
      el.dataset['drawn'] = `${slide.revision}:${slide.layout}:${repaint}:${design}`;
    };
    return drawThumb(el, el.closest('.sl-thumb-list'), draw);
  }, [deck, slide.id, slide.revision, slide.layout, width, height, repaint, design]);
  return (
    <div
      className="sl-thumb"
      role="option"
      aria-selected={selected}
      aria-current={shown || undefined}
      aria-label={`Slide ${slide.index + 1}${slide.title ? `: ${slide.title}` : ''}`}
      data-slide={slide.id}
      onPointerDown={(e) => onPointerDown(slide.id, e)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContextMenu}
    >
      <span className="sl-thumb-number" data-hidden={slide.hidden || undefined}>
        {number}
        <ThumbComments slide={slide.id} count={commentCount} />
      </span>
      <canvas
        ref={canvas}
        className="sl-thumb-canvas"
        style={{ width, height }}
        data-hidden={slide.hidden || undefined}
      />
    </div>
  );
}, sameThumbItem);
