// The thumbnails pane (SLIDES-EDIT-002): each slide's number and picture, selected by click,
// Shift-click and ⌘-click, moved by dragging, with PowerPoint's keys and right-click menu.
import type { Deck, Summary } from '@usual-office/core/slides';
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useLayoutEffect,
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
  hasClip,
  layoutsFor,
  moveSlides,
  newSlide,
  paste,
  selectedSlides,
  setHidden,
  setLayout,
} from './commands.ts';
import { imageOf } from './images.ts';
import { addSection, renameSection, sectionEntries } from './sections.ts';
import { measure } from './measure.ts';
import { paintSlide } from './paint.ts';
import { useDeckVersion, useRepaint } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

/** A short hash of a text. */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i);
  return (h >>> 0).toString(36);
}

/** The thumbnail's width, in CSS px. */
const WIDTH = 172;

export function Thumbnails({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const repaint = useRepaint();
  const shown = useView(view, (s) => s.slide);
  const chosen = useView(view, (s) => s.slides);
  const open = useView(view, (s) => s.thumbnails);
  const summary = book.deck.summary();
  // The themes every slide draws with: a change of them draws every thumbnail again.
  const design = hash(JSON.stringify(book.deck.designContext().themes));
  const list = useRef<HTMLDivElement>(null);
  const menu = useDropdown();
  const sectionMenu = useDropdown();
  const sections = book.deck.sections();
  const collapsed = useView(view, (s) => s.collapsed);
  const [section, setSection] = useState<string>();
  const sizeOf = (id: string) => summary.slides.filter((x) => x.section === id).length;
  const [drag, setDrag] = useState<{
    from: number;
    to: number | undefined;
    line: number | undefined;
  }>();

  // The shown slide stays in view.
  useLayoutEffect(() => {
    list.current
      ?.querySelector(`[data-slide="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown]);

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

  function pick(e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, id: string) {
    const ids = summary.slides.map((s) => s.id);
    if (e.shiftKey && shown) {
      const a = ids.indexOf(shown);
      const b = ids.indexOf(id);
      const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      view.set({ slides: range, focus: 'thumbnails' });
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const next = chosen.includes(id) ? chosen.filter((s) => s !== id) : [...chosen, id];
      if (next.length) view.set({ slides: next, slide: id, objects: [], focus: 'thumbnails' });
      return;
    }
    view.set({ slide: id, slides: [id], objects: [], focus: 'thumbnails' });
  }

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

  // Dragging slides: where they would go, as an index among the slides not dragged.
  function dropIndex(clientY: number): number {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? [])];
    const moving = new Set(selectedSlides(book, view));
    let to = 0;
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (clientY > r.top + r.height / 2 && !moving.has(item.dataset['slide'] ?? '')) to++;
    }
    return to;
  }
  function lineAt(to: number): number | undefined {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[data-slide]') ?? [])];
    const moving = new Set(selectedSlides(book, view));
    const rest = items.filter((i) => !moving.has(i.dataset['slide'] ?? ''));
    const box = list.current?.getBoundingClientRect();
    if (!box) return undefined;
    const before = rest[to];
    const after = rest[to - 1];
    const y = before
      ? before.getBoundingClientRect().top - 4
      : after
        ? after.getBoundingClientRect().bottom + 4
        : undefined;
    return y === undefined ? undefined : y - box.top + (list.current?.scrollTop ?? 0);
  }

  const contextEntries = (): MenuEntry[] => {
    const slides = selectedSlides(book, view);
    const allHidden = slides.every((id) => summary.slides.find((s) => s.id === id)?.hidden);
    return [
      { label: 'Cut', icon: 'cut', shortcut: 'mod+x', run: () => cutSelection(book, view) },
      { label: 'Copy', icon: 'copy', shortcut: 'mod+c', run: () => copySelection(book, view) },
      {
        label: 'Paste',
        icon: 'paste',
        shortcut: 'mod+v',
        disabled: !hasClip(),
        run: () => paste(book, view),
      },
      { type: 'divider' },
      { label: 'New Slide', icon: 'slides:new-slide', run: () => newSlide(book, view) },
      {
        label: 'Duplicate Slide',
        icon: 'slides:duplicate-slide',
        shortcut: 'mod+d',
        run: () => duplicateSlides(book, view),
      },
      {
        label: 'Delete Slide',
        icon: 'slides:delete-slide',
        disabled: slides.length >= summary.slideCount,
        run: () => deleteSlides(book, view),
      },
      { type: 'divider' },
      {
        label: 'Slide Layout',
        icon: 'slides:layout',
        submenu: () =>
          layoutsFor(book, shown).map((l) => ({
            label: l.name,
            checked: slides.every((id) => summary.slides.find((s) => s.id === id)?.layout === l.id),
            run: () => setLayout(book, view, l.id),
          })),
      },
      { label: 'Add Section', run: () => addSection(book, view) },
      { type: 'divider' },
      {
        label: allHidden ? 'Show Slide' : 'Hide Slide',
        icon: 'slides:hide-slide',
        run: () => setHidden(book, view, !allHidden),
      },
    ];
  };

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
                  onDoubleClick={() => {
                    setSection(x.id);
                    renameSection(book, x);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSection(x.id);
                    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
                    sectionMenu.show({ getBoundingClientRect: () => at });
                  }}
                >
                  <button
                    type="button"
                    className="sl-section-toggle"
                    aria-expanded={!collapsed.includes(x.id)}
                    aria-label={`${collapsed.includes(x.id) ? 'Expand' : 'Collapse'} ${x.name}`}
                    onClick={() =>
                      view.set({
                        collapsed: collapsed.includes(x.id)
                          ? collapsed.filter((c) => c !== x.id)
                          : [...collapsed, x.id],
                      })
                    }
                  >
                    <Icon
                      icon={collapsed.includes(x.id) ? 'chevron-right' : 'chevron-down'}
                      size={12}
                    />
                  </button>
                  <span className="sl-section-name">{x.name}</span>
                  {collapsed.includes(x.id) && (
                    <span className="sl-section-count">({sizeOf(x.id)})</span>
                  )}
                </div>
              ))}
            {!collapsed.includes(s.section ?? '') && (
              <ThumbItem
                key={s.id}
                deck={book.deck}
                slide={s}
                width={WIDTH}
                height={(WIDTH * summary.height) / summary.width}
                repaint={repaint}
                design={design}
                shown={s.id === shown}
                selected={chosen.includes(s.id)}
                onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
                  if (e.button === 2) {
                    if (!chosen.includes(s.id)) pick(e, s.id);
                    return;
                  }
                  if (e.button !== 0) return;
                  if (!chosen.includes(s.id) || e.shiftKey || e.metaKey || e.ctrlKey) pick(e, s.id);
                  else view.set({ slide: s.id, objects: [], focus: 'thumbnails' });
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ from: e.clientY, to: undefined, line: undefined });
                }}
                onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
                  if (!drag) return;
                  if (drag.to === undefined && Math.abs(e.clientY - drag.from) < 6) return;
                  const to = dropIndex(e.clientY);
                  setDrag({ ...drag, to, line: lineAt(to) });
                }}
                onPointerUp={() => {
                  if (drag?.to !== undefined) moveSlides(book, view, drag.to);
                  setDrag(undefined);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const at = new DOMRect(e.clientX, e.clientY, 0, 0);
                  menu.show({ getBoundingClientRect: () => at });
                }}
              />
            )}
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
}

function ThumbItem({
  deck,
  slide,
  width,
  height,
  repaint,
  design,
  shown,
  selected,
  ...handlers
}: {
  deck: Deck;
  slide: Summary['slides'][number];
  width: number;
  height: number;
  repaint: number;
  design: string;
  shown: boolean;
  selected: boolean;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onContextMenu: (e: MouseEvent<HTMLDivElement>) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Drawn again when the slide, its layout or master, or a measure or picture changes.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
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
  }, [deck, slide.id, slide.revision, slide.layout, width, height, repaint, design]);
  return (
    <div
      className="sl-thumb"
      role="option"
      aria-selected={selected}
      aria-current={shown || undefined}
      aria-label={`Slide ${slide.index + 1}${slide.title ? `: ${slide.title}` : ''}`}
      data-slide={slide.id}
      {...handlers}
    >
      <span className="sl-thumb-number" data-hidden={slide.hidden || undefined}>
        {slide.index + 1}
      </span>
      <canvas
        ref={canvas}
        className="sl-thumb-canvas"
        style={{ width, height }}
        data-hidden={slide.hidden || undefined}
      />
    </div>
  );
}
