// The editor's body in the views other than Normal (SLIDES-EDIT-009, -013), and the slide show
// (SLIDES-TAB-007).
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView, ViewMode } from '../view.ts';
import { ViewingGuard } from '../viewing.tsx';
import { masterViewOf } from './mode.ts';
import { MasterView } from './MasterView.tsx';
import { Show } from './Show.tsx';
import { Sorter } from './Sorter.tsx';

export function ViewBody({
  book,
  view,
  mode,
}: {
  book: SlidesBook;
  view: SlidesView;
  mode: Exclude<ViewMode, 'normal'>;
}) {
  switch (mode) {
    case 'sorter':
      return (
        <div className="sl-body">
          <ViewingGuard book={book} view={view} part="slides">
            <Sorter book={book} view={view} />
          </ViewingGuard>
        </div>
      );
    case 'show':
      return (
        <div className="sl-body">
          <Show book={book} view={view} />
        </div>
      );
    case 'master':
      return <MasterView book={book} view={masterViewOf(view)} />;
  }
}
