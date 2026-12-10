// The editor's body in the views other than Normal (SLIDES-EDIT-009 to -011, -013).
import { Notes } from '../Notes.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { Stage } from '../Stage.tsx';
import { type SlidesView, type ViewMode, useView } from '../view.ts';
import { masterViewOf } from './mode.ts';
import { NotesPageView } from './NotesPageView.tsx';
import { Outline } from './Outline.tsx';
import { MasterView } from './MasterView.tsx';
import { Reading } from './Reading.tsx';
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
  const notes = useView(view, (s) => s.notes);
  const drawing = useView(view, (s) => s.drawing);
  switch (mode) {
    case 'sorter':
      return (
        <div className="sl-body">
          <Sorter book={book} view={view} />
        </div>
      );
    case 'outline':
      return (
        <div className="sl-body" data-drawing={drawing ? '' : undefined}>
          <div className="sl-outline-pane">
            <Outline book={book} view={view} />
          </div>
          <div className="sl-main">
            <Stage book={book} view={view} />
            {notes && <Notes book={book} view={view} />}
          </div>
        </div>
      );
    case 'notesPage':
      return (
        <div className="sl-body">
          <NotesPageView book={book} view={view} />
        </div>
      );
    case 'reading':
      return (
        <div className="sl-body">
          <Reading book={book} view={view} />
        </div>
      );
    case 'master':
      return <MasterView book={book} view={masterViewOf(view)} />;
  }
}
