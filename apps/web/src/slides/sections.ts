// Sections of slides (SLIDES-MODEL-011): added and renamed in place from the thumbnails pane and
// Slide Sorter, as PowerPoint for the web does.
import type { SectionView } from '@usual-office/core/slides';

import { run } from './commands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

/** Rename Section: the section's name becomes a field. */
export function renameSection(view: SlidesView, section: SectionView): void {
  view.set({ renaming: section.id });
}

/** Add Section: "Untitled Section" from the shown slide, its name a field to type over. Slides
 * before it go in a "Default Section" when the deck has no sections yet. */
export function addSection(book: SlidesBook, view: SlidesView): void {
  const at = Math.max(
    0,
    book.deck.summary().slides.findIndex((s) => s.id === view.state.slide),
  );
  const taken = new Set(book.deck.sections().map((s) => s.id));
  let n = 1;
  while (taken.has(`sec${n}`)) n++;
  const ops = [];
  if (at > 0 && !book.deck.sections().length) {
    let first = n + 1;
    while (taken.has(`sec${first}`)) first++;
    ops.push({ type: 'addSection' as const, id: `sec${first}`, name: 'Default Section', at: 0 });
  }
  ops.push({ type: 'addSection' as const, id: `sec${n}`, name: 'Untitled Section', at });
  if (run(book, ops)) view.set({ renaming: `sec${n}` });
}
