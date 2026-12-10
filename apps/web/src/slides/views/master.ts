// Slide Master view's commands (SLIDES-EDIT-013), as PowerPoint for the web has them: the
// master or layout shown, its pane's tooltip, and Insert Placeholder on a layout.
import type { MasterView } from '@usual-office/core/slides';

import { idMaker, run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';

export type Chosen = {
  master: MasterView;
  /** The chosen layout, or none when the master itself is chosen. */
  layout: MasterView['layouts'][number] | undefined;
};

/** The master or layout Slide Master view shows. */
export function chosenOf(book: SlidesBook, id: string | undefined): Chosen | undefined {
  const masters = book.deck.masters();
  for (const master of masters) {
    if (master.id === id) return { master, layout: undefined };
    const layout = master.layouts.find((l) => l.id === id);
    if (layout) return { master, layout };
  }
  return undefined;
}

/** The pane's tooltip: "Title and Content Layout, Layout 2 of 11". */
export function paneTip(name: string, kind: 'Layout' | 'Slide Master', n: number, of: number) {
  return `${name} ${kind}, ${kind} ${n} of ${of}`;
}

/** Insert Placeholder › Content or Text: a placeholder in the middle of the shown layout,
 * selected. */
export function insertPlaceholder(
  book: SlidesBook,
  view: SlidesView,
  layout: string,
  kind: 'content' | 'text',
): void {
  const { width, height } = book.deck.summary();
  const id = idMaker(book).object(layout);
  const w = Math.round(width / 2);
  const h = Math.round(height / 2);
  if (
    run(book, [
      {
        type: 'addShape',
        id,
        on: layout,
        kind: 'placeholder',
        placeholder: kind,
        x: Math.round((width - w) / 2),
        y: Math.round((height - h) / 2),
        width: w,
        height: h,
      },
    ])
  )
    view.set({ objects: [id], focus: 'slide' });
}
