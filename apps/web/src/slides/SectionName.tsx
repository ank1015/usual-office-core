// A section's name in the thumbnails pane and Slide Sorter, or the field it is renamed in.
import type { SectionView } from '@usual-office/core/slides';

import { run } from './commands.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

export function SectionName({
  book,
  view,
  section,
}: {
  book: SlidesBook;
  view: SlidesView;
  section: SectionView;
}) {
  const renaming = useView(view, (s) => s.renaming) === section.id;
  if (!renaming) return <span className="sl-section-name">{section.name}</span>;
  const done = (name: string | undefined) => {
    view.set({ renaming: undefined });
    const next = name?.trim();
    if (next && next !== section.name)
      run(book, [{ type: 'renameSection', section: section.id, name: next }]);
  };
  return (
    <input
      className="sl-section-rename"
      aria-label="Section name"
      defaultValue={section.name}
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- renaming starts in the field
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(e.currentTarget.value);
        if (e.key === 'Escape') done(undefined);
      }}
      onBlur={(e) => done(e.currentTarget.value)}
    />
  );
}
