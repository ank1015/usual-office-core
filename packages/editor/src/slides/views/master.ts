// Slide Master view's commands (SLIDES-EDIT-013), as PowerPoint for the web has them: the
// master or layout shown, its pane's tooltip, and Insert Placeholder on a layout.
import type { MasterView } from '@usual-office/core/slides';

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

/** Insert Placeholder › Content or Text: the next drag on the shown layout draws the
 * placeholder; a click puts one 2 inches square there, as PowerPoint for the web does. */
export function insertPlaceholder(view: SlidesView, kind: 'content' | 'text'): void {
  view.set({ drawing: `placeholder:${kind}`, objects: [], focus: 'slide' });
}
