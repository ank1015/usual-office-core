// The status bar's views (SLIDES-TAB-007), as PowerPoint for the web's: Normal and Slide Sorter,
// the one shown pressed, and Slide Show from the shown slide. Slide Master view turns them off.
import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView, ViewMode } from '../view.ts';
import { showView } from './mode.ts';

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

const BUTTONS: readonly { mode: ViewMode; label: string; tip: string; icon: string }[] = [
  { mode: 'normal', label: 'Normal', tip: 'Normal', icon: 'slides:normal' },
  { mode: 'sorter', label: 'Slide Sorter', tip: 'Slide Sorter', icon: 'slides:sorter' },
  {
    mode: 'show',
    label: 'Slide Show',
    tip: 'Start Slide Show from Current Slide',
    icon: 'slides:reading',
  },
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
      {BUTTONS.map((b) => (
        <button
          key={b.mode}
          type="button"
          className="x-bar-button"
          aria-label={b.label}
          data-tip={b.tip}
          aria-pressed={b.mode === 'show' ? undefined : mode === b.mode}
          disabled={mode === 'master'}
          onPointerDown={keep}
          onClick={() => showView(book, view, b.mode)}
        >
          <Icon icon={b.icon} size={16} />
        </button>
      ))}
    </>
  );
}
