// The status bar's Slide Show (SLIDES-TAB-007, SLIDES-SHOW-002): the deck shown full screen
// from the shown slide; clicks and keys move through the slides that are not hidden, then the
// end page. Its bar gives the previous and next slide and where the show is, a grey pill 8 px in
// from the slide's bottom left corner as PowerPoint for the web's (`216-slide-show-bar.png`),
// with its tools (ShowTools.tsx).
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useDeckVersion, useRepaint } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { endShow, showEdge, showStep } from './mode.ts';
import { AllSlides, InkLayer, ShowButtons, useShowTools } from './ShowTools.tsx';
import { SlideCanvas } from './SlideCanvas.tsx';
import './views.css';
import { treeOf } from '../../shadow.ts';

const NEXT = new Set([' ', 'Enter', 'ArrowRight', 'ArrowDown', 'PageDown', 'n', 'N']);
const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P']);

export function Show({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const version = useDeckVersion(book);
  const repaint = useRepaint();
  const slide = useView(view, (s) => s.slide);
  const ended = useView(view, (s) => s.ended);
  const area = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const summary = book.deck.summary();
  const { width: sw, height: sh } = summary;
  const index = summary.slides.findIndex((s) => s.id === slide);
  const tools = useShowTools();

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    fit();
    el.focus({ preventScroll: true });
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Full screen while it plays, where the browser lets it; leaving full screen ends the show.
  useEffect(() => {
    const el = area.current;
    if (!el?.requestFullscreen || !document.fullscreenEnabled) return;
    let entered = false;
    const change = () => {
      if (treeOf(el).fullscreenElement === el) entered = true;
      else if (entered) endShow(book, view);
    };
    document.addEventListener('fullscreenchange', change);
    el.requestFullscreen().catch(() => undefined);
    return () => {
      document.removeEventListener('fullscreenchange', change);
      if (treeOf(el).fullscreenElement === el)
        void document.exitFullscreen().catch(() => undefined);
    };
  }, [book, view]);

  const scale = Math.min(room.width / sw, room.height / sh);
  const width = Math.floor(sw * scale);
  const height = Math.floor(sh * scale);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || tools.all) return;
    if (NEXT.has(e.key)) showStep(book, view, 1);
    else if (BACK.has(e.key)) showStep(book, view, -1);
    else if (e.key === 'Home' || e.key === 'End') showEdge(book, view, e.key === 'End');
    else if (e.key === 'Escape') endShow(book, view);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const step = (by: 1 | -1) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    showStep(book, view, by);
  };

  return (
    <div
      ref={area}
      className="sl-show"
      role="application"
      aria-label="Slide Show"
      tabIndex={0}
      onKeyDown={key}
      onClick={() => (tools.menu ? tools.setMenu(false) : showStep(book, view, 1))}
    >
      {ended ? (
        <p className="sl-show-end">End of slide show, click to exit.</p>
      ) : (
        slide &&
        width > 0 &&
        height > 0 && (
          <SlideCanvas
            book={book}
            slide={slide}
            width={width}
            height={height}
            version={version}
            repaint={repaint}
            className="sl-show-slide"
            label="Slide"
          />
        )
      )}
      {!ended && slide && width > 0 && (
        <InkLayer
          slide={slide}
          tools={tools}
          left={(room.width - width) / 2}
          top={(room.height - height) / 2}
          width={width}
          height={height}
          slideWidth={sw}
        />
      )}
      <div
        className="sl-show-bar"
        role="toolbar"
        aria-label="Slide Show"
        style={{
          left: Math.max(0, (room.width - width) / 2) + 8,
          bottom: Math.max(0, (room.height - height) / 2) + 8,
        }}
      >
        <button
          type="button"
          className="sl-show-button"
          aria-label="Previous"
          data-tip="Previous"
          onClick={step(-1)}
        >
          <Icon icon="chevron-left" size={16} />
        </button>
        <span className="sl-show-place">
          {ended ? summary.slideCount : index + 1} of {summary.slideCount}
        </span>
        <button
          type="button"
          className="sl-show-button"
          aria-label="Next"
          data-tip="Next"
          onClick={step(1)}
        >
          <Icon icon="chevron-right" size={16} />
        </button>
        <ShowButtons book={book} view={view} tools={tools} />
      </div>
      {tools.all && (
        <AllSlides book={book} view={view} tools={tools} version={version} repaint={repaint} />
      )}
    </div>
  );
}
