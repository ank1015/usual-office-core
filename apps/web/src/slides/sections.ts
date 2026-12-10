// Sections of slides (SLIDES-MODEL-011): added, renamed, moved and removed from the thumbnails
// pane and Home › Section.
import type { SectionView } from '@usual-office/core/slides';

import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { run } from './commands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

/** The section the shown slide is in. */
export function currentSection(book: SlidesBook, view: SlidesView): SectionView | undefined {
  const index = book.deck.summary().slides.findIndex((s) => s.id === view.state.slide);
  return book.deck
    .sections()
    .toReversed()
    .find((s) => s.start <= index);
}

export function renameSection(book: SlidesBook, section: SectionView): void {
  const name = window.prompt('Section name', section.name)?.trim();
  if (name && name !== section.name)
    run(book, [{ type: 'renameSection', section: section.id, name }]);
}

/** A new section starting at the shown slide, named by the user. */
export function addSection(book: SlidesBook, view: SlidesView): void {
  const at = Math.max(
    0,
    book.deck.summary().slides.findIndex((s) => s.id === view.state.slide),
  );
  const name = window.prompt('Section name', 'Untitled Section')?.trim();
  if (!name) return;
  const taken = new Set(book.deck.sections().map((s) => s.id));
  let n = 1;
  while (taken.has(`sec${n}`)) n++;
  const ops = [];
  // Slides before the first section would be in none: the first section starts the deck.
  if (at > 0 && !book.deck.sections().length) {
    let first = n + 1;
    while (taken.has(`sec${first}`)) first++;
    ops.push({ type: 'addSection' as const, id: `sec${first}`, name: 'Default Section', at: 0 });
  }
  ops.push({ type: 'addSection' as const, id: `sec${n}`, name, at });
  run(book, ops);
}

/** What a section's header (and Home › Section) can do. */
export function sectionEntries(
  book: SlidesBook,
  view: SlidesView,
  section: SectionView | undefined,
): MenuEntry[] {
  const sections = book.deck.sections();
  const index = section ? sections.findIndex((s) => s.id === section.id) : -1;
  const move = (to: number) =>
    section && run(book, [{ type: 'moveSection', section: section.id, to }]);
  return [
    {
      label: 'Rename Section',
      disabled: !section,
      run: () => section && renameSection(book, section),
    },
    {
      label: 'Remove Section',
      disabled: !section,
      run: () =>
        section && run(book, [{ type: 'deleteSection', section: section.id, slides: 'keep' }]),
    },
    {
      label: 'Remove Section & Slides',
      disabled: !section || sections.length < 2,
      run: () =>
        section && run(book, [{ type: 'deleteSection', section: section.id, slides: 'delete' }]),
    },
    {
      label: 'Remove All Sections',
      disabled: !sections.length,
      run: () =>
        run(
          book,
          sections.map((s) => ({ type: 'deleteSection', section: s.id, slides: 'keep' })),
        ),
    },
    { type: 'divider' },
    { label: 'Move Section Up', disabled: index <= 0, run: () => move(index - 1) },
    {
      label: 'Move Section Down',
      disabled: index < 0 || index >= sections.length - 1,
      run: () => move(index + 1),
    },
    { type: 'divider' },
    {
      label: 'Collapse All',
      disabled: !sections.length,
      run: () => view.set({ collapsed: sections.map((s) => s.id) }),
    },
    { label: 'Expand All', disabled: !sections.length, run: () => view.set({ collapsed: [] }) },
  ];
}
