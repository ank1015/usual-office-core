// View's views (SLIDES-RIBBON-008), as PowerPoint for the web's: Slide Master, Slide Sorter and
// Normal, the view shown pressed.
import { Button, Group } from '../../editor/ribbon/controls.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView, ViewMode } from '../view.ts';
import { showView } from './mode.ts';

export const VIEWS: readonly { mode: ViewMode; label: string; icon: string }[] = [
  { mode: 'master', label: 'Slide Master', icon: 'slideviews:slide-master' },
  { mode: 'sorter', label: 'Slide Sorter', icon: 'slides:sorter' },
  { mode: 'normal', label: 'Normal', icon: 'slides:normal' },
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
    <Group name="Views">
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
  );
}
