// Slide Master view's commands (SLIDES-EDIT-013): masters and layouts added, renamed, deleted
// and kept through the engine's operations on them, each one undo step.
import type { MasterView } from '@usual-office/core/slides';

import { run, treeIds } from '../commands.ts';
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

/** Slide numbers as PowerPoint lists them: "1", "1-3, 5". */
export function slideRanges(indexes: readonly number[]): string {
  const sorted = [...indexes].toSorted((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && (sorted[j + 1] ?? 0) === (sorted[j] ?? 0) + 1) j++;
    const a = (sorted[i] ?? 0) + 1;
    const b = (sorted[j] ?? 0) + 1;
    out.push(a === b ? `${a}` : `${a}-${b}`);
    i = j + 1;
  }
  return out.join(', ');
}

/** "Title Slide Layout: used by slide 1". */
export function usedBy(name: string, kind: 'Layout' | 'Slide Master', slides: readonly number[]) {
  const who = slides.length
    ? `used by slide${slides.length > 1 ? 's' : ''} ${slideRanges(slides)}`
    : 'used by no slides';
  return `${name} ${kind}: ${who}`;
}

export const masterSlides = (m: MasterView) => m.layouts.flatMap((l) => l.slides);

/** Why Delete is off, or nothing when it is on. */
export function deleteRefusal(book: SlidesBook, chosen: Chosen): string | undefined {
  if (chosen.layout) {
    if (chosen.layout.slides.length) return 'A slide uses this layout.';
    if (chosen.master.layouts.length <= 1) return 'A master keeps at least one layout.';
    return undefined;
  }
  if (masterSlides(chosen.master).length) return 'Slides use this master.';
  if (book.deck.masters().length <= 1) return 'A presentation keeps at least one master.';
  return undefined;
}

/** Free ids for masters and layouts, as the engine names them: `m<n>`, `l<n>`, the smallest
 * that no slide, layout, master or object has. */
function freeIds(book: SlidesBook) {
  const taken = new Set<string>();
  const pages = [
    ...book.deck.summary().slides.map((s) => s.id),
    ...book.deck.masters().flatMap((m) => [m.id, ...m.layouts.map((l) => l.id)]),
  ];
  for (const page of pages) {
    taken.add(page);
    for (const id of treeIds(book.deck.slide(page).shapes)) taken.add(id);
  }
  const next = (prefix: string) => {
    let n = 1;
    while (taken.has(prefix + n)) n++;
    taken.add(prefix + n);
    return prefix + n;
  };
  return { master: () => next('m'), layout: () => next('l') };
}

export function insertMaster(book: SlidesBook, view: SlidesView): void {
  const ids = freeIds(book);
  const id = ids.master();
  // A new deck's master has its eleven layouts (SLIDES-MODEL-005).
  const layoutIds = Array.from({ length: 11 }, () => ids.layout());
  if (run(book, [{ type: 'addMaster', id, name: 'Custom Design', layoutIds }])) view.show(id);
}

export function insertLayout(book: SlidesBook, view: SlidesView, chosen: Chosen): void {
  const id = freeIds(book).layout();
  const { master } = chosen;
  const at = chosen.layout ? master.layouts.findIndex((l) => l.id === chosen.layout?.id) + 1 : 0;
  const from = master.layouts.find((l) => l.type === 'titleOnly')?.id;
  if (
    run(book, [
      {
        type: 'addLayout',
        id,
        master: master.id,
        name: 'Custom Layout',
        kind: 'cust',
        at,
        ...(from ? { from } : {}),
      },
    ])
  )
    view.show(id);
}

export function deleteChosen(book: SlidesBook, view: SlidesView, chosen: Chosen): void {
  if (deleteRefusal(book, chosen)) return;
  const masters = book.deck.masters();
  if (chosen.layout) {
    const list = chosen.master.layouts;
    const at = list.findIndex((l) => l.id === chosen.layout?.id);
    const next = list[at + 1] ?? list[at - 1];
    if (run(book, [{ type: 'deleteLayout', layout: chosen.layout.id }]) && next) view.show(next.id);
    return;
  }
  const at = masters.findIndex((m) => m.id === chosen.master.id);
  const next = masters[at - 1] ?? masters[at + 1];
  if (run(book, [{ type: 'deleteMaster', master: chosen.master.id }]) && next) view.show(next.id);
}

export function rename(book: SlidesBook, chosen: Chosen, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  if (chosen.layout)
    run(book, [{ type: 'updateLayout', layout: chosen.layout.id, set: { name: trimmed } }]);
  else run(book, [{ type: 'updateMaster', master: chosen.master.id, set: { name: trimmed } }]);
}

export function setPreserve(book: SlidesBook, chosen: Chosen, preserve: boolean): void {
  run(book, [{ type: 'updateMaster', master: chosen.master.id, set: { preserve } }]);
}

export function setBackgroundGraphics(book: SlidesBook, chosen: Chosen, hidden: boolean): void {
  if (!chosen.layout) return;
  run(book, [
    { type: 'updateLayout', layout: chosen.layout.id, set: { showMasterShapes: !hidden } },
  ]);
}
