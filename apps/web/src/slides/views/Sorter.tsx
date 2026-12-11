// Slide Sorter (SLIDES-EDIT-009), as PowerPoint for the web's: every slide as a grid of
// thumbnails under its section's name, numbered from the deck's first slide number; selected,
// moved, and changed with the thumbnails pane's keys and PowerPoint's menus.
import type { Summary } from '@usual-office/core/slides';
import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';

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
import { SectionName } from '../SectionName.tsx';
import { renameSection } from '../sections.ts';
import { sectionMenu, slideMenu } from './slideMenu.ts';
import './views.css';

/** A thumbnail's width, in CSS px, and the gap between thumbnails. */
const WIDTH = 248;
const GAP = 32;

type SorterRect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
};

type CachedSorterGeometry = {
  boxLeft: number;
  boxTop: number;
  items: SorterRect[];
  headers: {
    id: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
    to: number;
  }[];
};

function placeSorterLine(r: SorterRect, after: boolean) {
  return {
    x: after ? r.right + GAP / 2 : r.left - GAP / 2,
    y: r.top,
    height: r.height,
  };
}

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
  const summary = book.deck.summary();
  const blocks = sectionBlocks(book);
  const layers = layerRevisions(book);
  const list = useRef<HTMLDivElement>(null);
  const menu = useDropdown();
  const headMenu = useDropdown();
  const [section, setSection] = useState<string>();
  const [drag, setDrag] = useState<{
    from: { x: number; y: number };
    to: number | undefined;
    line: { x: number; y: number; height: number } | undefined;
    /** Dropped on a section's name: the section the slides join, at its top. */
    section?: string | undefined;
  }>();
  const width = WIDTH;
  const height = Math.round((width * summary.height) / summary.width);
  const ids = summary.slides.map((s) => s.id);

  // The shown slide stays in view.
  useLayoutEffect(() => {
    list.current
      ?.querySelector(`[data-slide="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown]);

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

  const dragGeometry = useRef<CachedSorterGeometry | undefined>(undefined);

  /** Capture all non-moving slide and section header rects once on `pointerdown`. */
  function captureSorterGeometry() {
    const el = list.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const scrollLeft = el.scrollLeft;
    const scrollTop = el.scrollTop;
    const moving = new Set(selectedSlides(book, view));
    const items: CachedSorterGeometry['items'] = [];
    for (const item of el.querySelectorAll<HTMLElement>('[data-slide]')) {
      if (moving.has(item.dataset['slide'] ?? '')) continue;
      const r = item.getBoundingClientRect();
      items.push({
        left: r.left - box.left + scrollLeft,
        right: r.right - box.left + scrollLeft,
        top: r.top - box.top + scrollTop,
        bottom: r.bottom - box.top + scrollTop,
        width: r.width,
        height: r.height,
      });
    }
    const headers: CachedSorterGeometry['headers'] = [];
    const sections = book.deck.sections();
    for (const head of el.querySelectorAll<HTMLElement>('.sl-sorter-head[data-section]')) {
      const id = head.dataset['section'];
      const found = sections.find((s) => s.id === id);
      if (!found) continue;
      const r = head.getBoundingClientRect();
      const to = summary.slides.filter((s) => s.index < found.start && !moving.has(s.id)).length;
      headers.push({
        id: found.id,
        left: r.left - box.left + scrollLeft,
        right: r.right - box.left + scrollLeft,
        top: r.top - box.top + scrollTop,
        bottom: r.bottom - box.top + scrollTop,
        to,
      });
    }
    dragGeometry.current = { boxLeft: box.left, boxTop: box.top, items, headers };
  }

  /** Where dragged slides would go, as an index among the slides not dragged, and the line
   * that shows it, in the list's own px (purely from rects cached on `pointerdown`). */
  function dropAt(x: number, y: number) {
    const el = list.current;
    const geom = dragGeometry.current;
    if (!el || !geom) return { to: 0, line: undefined };
    const cx = x - geom.boxLeft + el.scrollLeft;
    const cy = y - geom.boxTop + el.scrollTop;
    const header = geom.headers.find(
      (h) => cx >= h.left && cx <= h.right && cy >= h.top && cy <= h.bottom,
    );
    if (header) {
      return {
        to: header.to,
        section: header.id,
        line: { x: header.left, y: header.bottom, height: 2 },
      };
    }
    for (const [i, r] of geom.items.entries()) {
      if (cy < r.top - GAP / 2 || (cy <= r.bottom + GAP / 2 && cx < r.left + r.width / 2))
        return { to: i, line: placeSorterLine(r, false), section: undefined };
    }
    const last = geom.items.at(-1);
    return {
      to: geom.items.length,
      line: last ? placeSorterLine(last, true) : undefined,
      section: undefined,
    };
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
        const chooseAll = () => {
          const first = block.slides[0];
          if (first)
            view.set({
              slide: first.id,
              slides: block.slides.map((s) => s.id),
              objects: [],
              focus: 'thumbnails',
            });
        };
        const head = book.deck.sections().find((x) => x.id === block.id);
        return (
          <section key={block.id || 'default'} className="sl-sorter-section">
            {block.name !== undefined && (
              <div
                className="sl-sorter-head"
                data-section={block.id || undefined}
                role="button"
                tabIndex={-1}
                data-chosen={
                  (block.slides.length > 0 &&
                    chosen.length === block.slides.length &&
                    block.slides.every((s) => chosen.includes(s.id))) ||
                  undefined
                }
                onClick={chooseAll}
                onDoubleClick={() => head && renameSection(view, head)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  chooseAll();
                  setSection(block.id);
                  const at = new DOMRect(e.clientX, e.clientY, 0, 0);
                  headMenu.show({ getBoundingClientRect: () => at });
                }}
              >
                {head ? <SectionName book={book} view={view} section={head} /> : block.name}
              </div>
            )}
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
                    captureSorterGeometry();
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
                    dragGeometry.current = undefined;
                    if (drag?.to !== undefined) moveSlides(book, view, drag.to, drag.section);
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
                  <span className="sl-sorter-number">{summary.firstSlideNumber + s.index}</span>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {drag?.line && (
        <div
          className="sl-sorter-drop"
          style={
            drag.section
              ? { left: drag.line.x, top: drag.line.y, height: 2, width }
              : { left: drag.line.x - 1, top: drag.line.y, height: drag.line.height }
          }
        />
      )}
      <Dropdown state={menu} label="Slide">
        {() => <MenuEntries entries={slideMenu(book, view)} />}
      </Dropdown>
      <Dropdown state={headMenu} label="Section">
        {() => (
          <MenuEntries
            entries={sectionMenu(
              book,
              view,
              book.deck.sections().find((x) => x.id === section),
            )}
          />
        )}
      </Dropdown>
    </div>
  );
}
