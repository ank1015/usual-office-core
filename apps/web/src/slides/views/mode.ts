// Switching the editor's views (SLIDES-EDIT-009 to -011, -013, SLIDES-RIBBON-008, SLIDES-TAB-007):
// the tab's view says which is shown. Slide Master view edits layouts and masters with a view
// of its own, whose `slide` is the layout or master shown, so Normal view's slide and the
// address stay as they were.
import { setRibbonTab } from '../../editor/ribbon/commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { MAX_ZOOM, MIN_ZOOM, SlidesView, type ViewMode } from '../view.ts';

const children = new WeakMap<SlidesView, SlidesView>();
const parents = new WeakMap<SlidesView, SlidesView>();

/** Slide Master view's own view of the tab's view. */
export function masterViewOf(view: SlidesView): SlidesView {
  const main = mainView(view);
  let child = children.get(main);
  if (!child) {
    child = new SlidesView();
    child.set({ mode: 'master', notes: false });
    children.set(main, child);
    parents.set(child, main);
  }
  return child;
}

/** The tab's view, from it or from Slide Master view's. */
export function mainView(view: SlidesView): SlidesView {
  return parents.get(view) ?? view;
}

/** The view the stage and ribbon work on now: Slide Master view's while it is shown. */
export function activeView(view: SlidesView): SlidesView {
  const main = mainView(view);
  return main.state.mode === 'master' ? masterViewOf(main) : main;
}

/** Shows a view. Slide Master view opens at the shown slide's layout; leaving it goes back to
 * the slide shown before, with Home. */
export function showView(book: SlidesBook, view: SlidesView, mode: ViewMode): void {
  const main = mainView(view);
  const was = main.state.mode;
  if (was === mode) return;
  if (mode === 'master') {
    const child = masterViewOf(main);
    const slide = main.state.slide;
    let layout: string | undefined;
    try {
      layout = slide ? book.deck.slide(slide).layout : undefined;
    } catch {
      layout = undefined;
    }
    const first = book.deck.masters()[0];
    const shown = layout ?? first?.layouts[0]?.id ?? first?.id;
    if (shown) child.show(shown);
    child.set({ drawing: undefined, focus: 'slide' });
    setRibbonTab({ tab: 'Slide Master' });
  } else if (was === 'master') {
    setRibbonTab({ tab: 'Home' });
  }
  main.set({
    mode,
    back: mode === 'reading' ? (was === 'master' ? 'normal' : was) : main.state.back,
    ended: false,
    drawing: undefined,
    objects: mode === 'normal' || mode === 'outline' ? main.state.objects : [],
    focus: mode === 'normal' ? main.state.focus : 'slide',
  });
}

/** What the status bar's zoom sets in the view shown: Slide Sorter's thumbnails, Slide Master
 * view's stage, or Normal view's. */
export function zoomOf(view: SlidesView) {
  const main = mainView(view);
  if (main.state.mode === 'sorter')
    return {
      percent: main.state.sorterZoom,
      fit: main.state.sorterZoom === 100,
      set: (value: number) =>
        main.set({ sorterZoom: Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))) }),
      toFit: () => main.set({ sorterZoom: 100 }),
    };
  const target = activeView(main);
  return {
    percent: target.percent,
    fit: target.state.zoom === 'fit',
    set: (value: number) =>
      target.set({ zoom: Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))) }),
    toFit: () => target.set({ zoom: 'fit' }),
  };
}

/** Reading view's next or previous slide, skipping hidden ones; past the last, its end page;
 * past that, back to the view it was opened from. */
export function readingStep(book: SlidesBook, view: SlidesView, by: 1 | -1): void {
  const main = mainView(view);
  const slides = book.deck.summary().slides;
  const shown = slides.filter((s) => !s.hidden || s.id === main.state.slide);
  const at = shown.findIndex((s) => s.id === main.state.slide);
  if (main.state.ended) {
    if (by > 0) leaveReading(book, main);
    else main.set({ ended: false });
    return;
  }
  const next = shown[at + by];
  if (next) main.show(next.id);
  else if (by > 0) main.set({ ended: true });
}

/** Reading view's first or last slide that is not hidden. */
export function readingEdge(book: SlidesBook, view: SlidesView, last: boolean): void {
  const main = mainView(view);
  const slides = book.deck.summary().slides.filter((s) => !s.hidden);
  const target = last ? slides.at(-1) : slides[0];
  if (target) main.show(target.id);
  main.set({ ended: false });
}

export function leaveReading(book: SlidesBook, view: SlidesView): void {
  const main = mainView(view);
  showView(book, main, main.state.back === 'reading' ? 'normal' : main.state.back);
}
