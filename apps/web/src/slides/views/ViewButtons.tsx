// View › Presentation Views and Master Views (SLIDES-RIBBON-008): the view shown is pressed.
import { Button, Group } from '../../editor/ribbon/controls.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView, ViewMode } from '../view.ts';
import { showView } from './mode.ts';

export const VIEWS: readonly { mode: ViewMode; label: string; icon: string }[] = [
  { mode: 'normal', label: 'Normal', icon: 'slides:normal' },
  { mode: 'outline', label: 'Outline', icon: 'slideviews:outline' },
  { mode: 'sorter', label: 'Slide Sorter', icon: 'slides:sorter' },
  { mode: 'notesPage', label: 'Notes Page', icon: 'slideviews:notes-page' },
  { mode: 'reading', label: 'Reading View', icon: 'slides:reading' },
];

export function ViewButtons({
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
      <Group name="Presentation Views">
        {VIEWS.map((v) => (
          <Button
            key={v.mode}
            label={v.label}
            icon={v.icon}
            text
            pressed={mode === v.mode}
            onClick={() => showView(book, view, v.mode)}
          />
        ))}
      </Group>
      <Group name="Master Views">
        <Button
          label="Slide Master"
          icon="slideviews:slide-master"
          text
          pressed={mode === 'master'}
          onClick={() => showView(book, view, 'master')}
        />
      </Group>
    </>
  );
}
