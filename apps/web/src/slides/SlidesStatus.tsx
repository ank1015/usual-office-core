// The status bar's slides part (SLIDES-TAB-007): "Slide 3 of 12", Notes, the views, and the
// zoom with Fit Slide to Current Window.
import { Icon } from '../editor/ribbon/Icon.tsx';
import { useDeckVersion } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { MAX_ZOOM, MIN_ZOOM, type SlidesView, useView } from './view.ts';

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

export function SlidesStatus({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const notes = useView(view, (s) => s.notes);
  const zoom = useView(view, (s) => s.zoom);
  const fitted = useView(view, (s) => s.fitted);
  const summary = book.deck.summary();
  const index = summary.slides.findIndex((s) => s.id === slide);
  const percent = zoom === 'fit' ? fitted : zoom;
  const set = (value: number) =>
    view.set({ zoom: Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))) });
  return (
    <>
      <span className="status-spacer" />
      <span className="x-status-text sl-slide-count">
        Slide {index + 1} of {summary.slideCount}
      </span>
      <button
        type="button"
        className="x-bar-button x-status-label sl-status-notes"
        aria-pressed={notes}
        onPointerDown={keep}
        onClick={() => view.set({ notes: !notes })}
      >
        <Icon icon="slides:notes" size={16} />
        Notes
      </button>
      <button
        type="button"
        className="x-bar-button"
        aria-label="Normal"
        data-tip="Normal"
        aria-pressed
        onPointerDown={keep}
      >
        <Icon icon="slides:normal" size={16} />
      </button>
      <div className="x-zoom sl-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom Out"
          data-tip="Zoom Out"
          disabled={percent <= MIN_ZOOM}
          onPointerDown={keep}
          onClick={() => set(percent - 10)}
        >
          <Icon icon="subtract" size={16} />
        </button>
        <input
          type="range"
          className="sl-zoom-slider"
          aria-label="Zoom"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          value={percent}
          onChange={(e) => set(Number(e.target.value))}
        />
        <button
          type="button"
          className="x-bar-button"
          aria-label="Zoom In"
          data-tip="Zoom In"
          disabled={percent >= MAX_ZOOM}
          onPointerDown={keep}
          onClick={() => set(percent + 10)}
        >
          <Icon icon="add" size={16} />
        </button>
        <span className="x-status-text sl-zoom-value">{percent}%</span>
        <button
          type="button"
          className="x-bar-button"
          aria-label="Fit Slide to Current Window"
          data-tip="Fit Slide to Current Window"
          aria-pressed={zoom === 'fit'}
          onPointerDown={keep}
          onClick={() => view.set({ zoom: 'fit' })}
        >
          <Icon icon="slides:fit-slide" size={16} />
        </button>
      </div>
    </>
  );
}
