// The status bar's views (SLIDES-TAB-007): Normal, Slide Sorter and Reading View, the one
// shown pressed; in Reading view, Previous and Next before them.
import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView, ViewMode } from '../view.ts';
import { readingStep, showView } from './mode.ts';

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

function button(label: string, icon: string, run: () => void, pressed?: boolean) {
  return (
    <button
      key={label}
      type="button"
      className="x-bar-button"
      aria-label={label}
      data-tip={label}
      aria-pressed={pressed}
      onPointerDown={keep}
      onClick={run}
    >
      <Icon icon={icon} size={16} />
    </button>
  );
}

const BUTTONS: readonly { mode: ViewMode; label: string; icon: string }[] = [
  { mode: 'normal', label: 'Normal', icon: 'slides:normal' },
  { mode: 'sorter', label: 'Slide Sorter', icon: 'slides:sorter' },
  { mode: 'reading', label: 'Reading View', icon: 'slides:reading' },
];

export function StatusViews({
  book,
  view,
  mode,
}: {
  book: SlidesBook;
  view: SlidesView;
  mode: ViewMode;
}) {
  return (
    <>
      {mode === 'reading' && (
        <span className="sl-status-views" role="group" aria-label="Reading">
          {button('Previous', 'slideviews:previous', () => readingStep(book, view, -1))}
          {button('Next', 'slideviews:next', () => readingStep(book, view, 1))}
        </span>
      )}
      {BUTTONS.map((b) =>
        button(b.label, b.icon, () => showView(book, view, b.mode), mode === b.mode),
      )}
    </>
  );
}
