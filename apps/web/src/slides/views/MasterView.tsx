// Slide Master view (SLIDES-EDIT-013): the masters and their layouts in the left pane, and the
// chosen one on Normal view's stage, edited with the same tools.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react';

import { useDeckVersion, useRepaint } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { Stage } from '../Stage.tsx';
import { type SlidesView, useView } from '../view.ts';
import { chosenOf, deleteChosen, masterSlides, usedBy } from './master.ts';
import { SlideCanvas } from './SlideCanvas.tsx';
import './views.css';

const MASTER_WIDTH = 180;
const LAYOUT_WIDTH = 148;

export function MasterView({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const shown = useView(view, (s) => s.slide);

  // What is shown follows the deck: a layout or master that went is let go.
  useEffect(() => {
    const follow = () => {
      if (chosenOf(book, view.state.slide)) return;
      const first = book.deck.masters()[0];
      const next = first?.layouts[0]?.id ?? first?.id;
      if (next) view.show(next);
    };
    follow();
    return book.subscribe(follow);
  }, [book, view]);

  if (!shown) return null;
  return (
    <div className="sl-body">
      <MasterPane book={book} view={view} />
      <div className="sl-main">
        <Stage book={book} view={view} />
      </div>
    </div>
  );
}

function MasterPane({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const version = useDeckVersion(book);
  const repaint = useRepaint();
  const shown = useView(view, (s) => s.slide);
  const list = useRef<HTMLDivElement>(null);
  const masters = book.deck.masters();
  const { width, height } = book.deck.summary();
  const order = masters.flatMap((m) => [m.id, ...m.layouts.map((l) => l.id)]);

  useLayoutEffect(() => {
    list.current
      ?.querySelector(`[data-page="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown]);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const at = order.indexOf(shown ?? '');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next =
        order[Math.min(order.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) view.set({ slide: next, slides: [next], objects: [], focus: 'thumbnails' });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      const chosen = chosenOf(book, shown);
      if (chosen) deleteChosen(book, view, chosen);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const item = (id: string, label: string, tip: string, w: number, layout: boolean) => (
    <div
      key={id}
      className={layout ? 'sl-master-item sl-master-layout' : 'sl-master-item'}
      role="option"
      aria-selected={id === shown}
      aria-label={label}
      data-tip={tip}
      data-page={id}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        view.set({ slide: id, slides: [id], objects: [], focus: 'thumbnails' });
      }}
    >
      <SlideCanvas
        book={book}
        slide={id}
        width={w}
        height={Math.round((w * height) / width)}
        version={version}
        repaint={repaint}
        className="sl-master-canvas"
      />
    </div>
  );

  return (
    <div className="sl-thumbs sl-master-pane">
      <div
        ref={list}
        className="sl-thumb-list sl-master-list"
        role="listbox"
        aria-label="Slide Masters and Layouts"
        tabIndex={0}
        onKeyDown={key}
        onFocus={() => view.set({ focus: 'thumbnails' })}
      >
        {masters.map((m, i) => (
          <div key={m.id} className="sl-master-group">
            <div className="sl-master-row">
              <span className="sl-thumb-number">{i + 1}</span>
              {item(
                m.id,
                m.name || 'Slide Master',
                usedBy(m.name || 'Office Theme', 'Slide Master', masterSlides(m)),
                MASTER_WIDTH,
                false,
              )}
            </div>
            {m.layouts.map((l) =>
              item(l.id, l.name, usedBy(l.name, 'Layout', l.slides), LAYOUT_WIDTH, true),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
