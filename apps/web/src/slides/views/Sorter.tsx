// Slide Sorter (SLIDES-EDIT-009): every slide as a grid of thumbnails by section, sized by the
// status bar's zoom; selected, moved, and changed with the thumbnails pane's keys and menu.
import type { Summary } from '@usual-office/core/slides';
import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import {
  copySelection,
  cutSelection,
  deleteSlides,
  duplicateSlides,
  moveSlides,
  paste,
  selectedSlides,
} from '../commands.ts';
import { useDeckVersion, useRepaint } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { showView } from './mode.ts';
import { SlideCanvas } from './SlideCanvas.tsx';
import { slideMenu } from './slideMenu.ts';
import './views.css';

/** A thumbnail's width at 100%, in CSS px, and the least. */
const BASE = 240;
const LEAST = 60;
/** The gap between thumbnails. */
const GAP = 24;

type Slide = Summary['slides'][number];
type Block = { id: string; name: string | undefined; slides: Slide[] };

/** The slides by section: one block without a name when the deck has no sections. */
export function sectionBlocks(book: SlidesBook): Block[] {
  const slides = book.deck.summary().slides;
  const sections = book.deck.sections();
  if (!sections.length) return [{ id: '', name: undefined, slides }];
  const blocks: Block[] = [];
  const first = sections[0]?.start ?? 0;
  if (first > 0) blocks.push({ id: '', name: 'Default Section', slides: slides.slice(0, first) });
  for (const s of sections)
    blocks.push({ id: s.id, name: s.name, slides: slides.slice(s.start, s.start + s.count) });
  return blocks;
}

/** What a slide's picture shows besides itself: its layout's and master's revisions. */
export function layerRevisions(book: SlidesBook): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of book.deck.masters()) {
    let master = 0;
    try {
      master = book.deck.slide(m.id).revision;
    } catch {
      // Read as it goes.
    }
    for (const l of m.layouts) {
      let own = 0;
      try {
        own = book.deck.slide(l.id).revision;
      } catch {
        // Read as it goes.
      }
      out.set(l.id, `${own}.${master}`);
    }
  }
  return out;
}

export function Sorter({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const repaint = useRepaint();
  const shown = useView(view, (s) => s.slide);
  const chosen = useView(view, (s) => s.slides);
  const zoom = useView(view, (s) => s.sorterZoom);
  const summary = book.deck.summary();
  const blocks = sectionBlocks(book);
  const layers = layerRevisions(book);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const menu = useDropdown();
  const [drag, setDrag] = useState<{
    from: { x: number; y: number };
    to: number | undefined;
    line: { x: number; y: number; height: number } | undefined;
  }>();
  const width = Math.max(LEAST, Math.round((BASE * zoom) / 100));
  const height = Math.round((width * summary.height) / summary.width);
  const ids = summary.slides.map((s) => s.id);

  // The shown slide stays in view.
  useLayoutEffect(() => {
    if (!width) return;
    list.current
      ?.querySelector(`[data-slide="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown, width]);

  useLayoutEffect(() => {
    list.current?.focus({ preventScroll: true });
  }, []);

  function pick(e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, id: string) {
    if (e.shiftKey && shown) {
      const a = ids.indexOf(shown);
      const b = ids.indexOf(id);
      view.set({ slides: ids.slice(Math.min(a, b), Math.max(a, b) + 1), focus: 'thumbnails' });
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const next = chosen.includes(id) ? chosen.filter((s) => s !== id) : [...chosen, id];
      if (next.length) view.set({ slides: next, slide: id, objects: [], focus: 'thumbnails' });
      return;
    }
    view.set({ slide: id, slides: [id], objects: [], focus: 'thumbnails' });
  }

  /** How many thumbnails a row of the grid has, as laid out. */
  function columns(): number {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? [])];
    const top = items[0]?.offsetTop;
    const n = items.findIndex((i) => i.offsetTop !== top);
    return n <= 0 ? Math.max(1, items.length) : n;
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const mod = e.metaKey || e.ctrlKey;
    const at = shown ? ids.indexOf(shown) : -1;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const step =
      e.key === 'ArrowRight'
        ? 1
        : e.key === 'ArrowLeft'
          ? -1
          : e.key === 'ArrowDown'
            ? columns()
            : e.key === 'ArrowUp'
              ? -columns()
              : 0;
    if (step) {
      const next = ids[Math.min(ids.length - 1, Math.max(0, at + step))];
      if (next) pick({ shiftKey: e.shiftKey, metaKey: false, ctrlKey: false }, next);
      if (next && e.shiftKey) view.set({ slide: next });
      done();
    } else if (e.key === 'Home' || e.key === 'End') {
      const next = e.key === 'Home' ? ids[0] : ids.at(-1);
      if (next) view.show(next);
      done();
    } else if (e.key === 'Enter') {
      showView(book, view, 'normal');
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

  /** Where dragged slides would go, as an index among the slides not dragged, and the line
   * that shows it, in the list's own px. */
  function dropAt(x: number, y: number) {
    const el = list.current;
    if (!el) return { to: 0, line: undefined };
    const moving = new Set(selectedSlides(book, view));
    const items = [...el.querySelectorAll<HTMLElement>('[data-slide]')].filter(
      (i) => !moving.has(i.dataset['slide'] ?? ''),
    );
    const box = el.getBoundingClientRect();
    const place = (r: DOMRect, after: boolean) => ({
      x: (after ? r.right + GAP / 2 : r.left - GAP / 2) - box.left + el.scrollLeft,
      y: r.top - box.top + el.scrollTop,
      height: r.height,
    });
    for (const [i, item] of items.entries()) {
      const r = item.getBoundingClientRect();
      if (y < r.top - GAP / 2 || (y <= r.bottom + GAP / 2 && x < r.left + r.width / 2))
        return { to: i, line: place(r, false) };
    }
    const last = items.at(-1);
    return { to: items.length, line: last ? place(last.getBoundingClientRect(), true) : undefined };
  }

  return (
    <div
      ref={list}
      className="sl-sorter"
      role="listbox"
      aria-label="Slide Sorter"
      aria-multiselectable="true"
      tabIndex={0}
      onKeyDown={key}
    >
      {blocks.map((block) => {
        const closed = collapsed.has(block.id);
        return (
          <section key={block.id || 'default'} className="sl-sorter-section">
            {block.name !== undefined && (
              <div className="sl-section-head">
                <button
                  type="button"
                  className="x-bar-button sl-section-arrow"
                  aria-label={closed ? 'Expand Section' : 'Collapse Section'}
                  aria-expanded={!closed}
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (closed) next.delete(block.id);
                    else next.add(block.id);
                    setCollapsed(next);
                  }}
                >
                  <Icon icon={closed ? 'chevron-right' : 'chevron-down'} size={16} />
                </button>
                <button
                  type="button"
                  className="sl-section-name"
                  onClick={() => {
                    const first = block.slides[0];
                    if (first)
                      view.set({
                        slide: first.id,
                        slides: block.slides.map((s) => s.id),
                        objects: [],
                        focus: 'thumbnails',
                      });
                  }}
                >
                  {block.name} ({block.slides.length})
                </button>
              </div>
            )}
            {!closed && (
              <div className="sl-sorter-grid" style={{ gap: GAP }}>
                {block.slides.map((s) => (
                  <div
                    key={s.id}
                    className="sl-sorter-item"
                    role="option"
                    aria-selected={chosen.includes(s.id)}
                    aria-current={s.id === shown || undefined}
                    aria-label={`Slide ${s.index + 1}${s.title ? `: ${s.title}` : ''}`}
                    data-slide={s.id}
                    onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
                      if (e.button === 2) {
                        if (!chosen.includes(s.id)) pick(e, s.id);
                        return;
                      }
                      if (e.button !== 0) return;
                      if (!chosen.includes(s.id) || e.shiftKey || e.metaKey || e.ctrlKey)
                        pick(e, s.id);
                      else view.set({ slide: s.id, objects: [], focus: 'thumbnails' });
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDrag({
                        from: { x: e.clientX, y: e.clientY },
                        to: undefined,
                        line: undefined,
                      });
                    }}
                    onPointerMove={(e) => {
                      if (!drag) return;
                      if (
                        drag.to === undefined &&
                        Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) < 6
                      )
                        return;
                      setDrag({ ...drag, ...dropAt(e.clientX, e.clientY) });
                    }}
                    onPointerUp={() => {
                      if (drag?.to !== undefined) moveSlides(book, view, drag.to);
                      setDrag(undefined);
                    }}
                    onDoubleClick={() => {
                      view.show(s.id);
                      showView(book, view, 'normal');
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const at = new DOMRect(e.clientX, e.clientY, 0, 0);
                      menu.show({ getBoundingClientRect: () => at });
                    }}
                  >
                    <SlideCanvas
                      book={book}
                      slide={s.id}
                      width={width}
                      height={height}
                      version={`${s.revision}:${s.layout}:${layers.get(s.layout) ?? ''}`}
                      repaint={repaint}
                      className="sl-sorter-canvas"
                      style={s.hidden ? { opacity: 0.5 } : undefined}
                    />
                    <span className="sl-sorter-number" data-hidden={s.hidden || undefined}>
                      {s.index + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {drag?.line && (
        <div
          className="sl-sorter-drop"
          style={{ left: drag.line.x - 1, top: drag.line.y, height: drag.line.height }}
        />
      )}
      <Dropdown state={menu} label="Slide">
        {() => <MenuEntries entries={slideMenu(book, view)} />}
      </Dropdown>
    </div>
  );
}
