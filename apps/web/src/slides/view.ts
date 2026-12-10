// What the slides editor shows, outside the deck (SLIDES-EDIT-001): the slide being edited, the
// slides and objects selected, the zoom, and which panes are open. The browser owns it; the
// engine owns the deck.
import { useSyncExternalStore } from 'react';

export type ViewState = {
  /** The slide shown in Normal view. */
  slide: string | undefined;
  /** The slides selected in the thumbnails pane (the shown one among them). */
  slides: readonly string[];
  /** The objects selected on the shown slide, by id. */
  objects: readonly string[];
  /** In percent, or `fit` to fit the slide to the window. */
  zoom: number | 'fit';
  /** The zoom `fit` works out to, in percent. */
  fitted: number;
  notes: boolean;
  thumbnails: boolean;
  /** Where the keyboard is: the thumbnails pane or the slide. */
  focus: 'thumbnails' | 'slide' | 'notes';
  /** A shape to draw with the next drag on the slide (Insert › Shapes, Text Box). */
  drawing: string | undefined;
  /** The view shown (SLIDES-EDIT-009 to -011, -013), and the one Reading view goes back to. */
  mode: ViewMode;
  back: ViewMode;
  /** Slide Sorter's zoom, in percent. */
  sorterZoom: number;
  /** Reading view is past the last slide, on its end page. */
  ended: boolean;
};

export type ViewMode = 'normal' | 'outline' | 'sorter' | 'notesPage' | 'reading' | 'master';

export const MIN_ZOOM = 10;
export const MAX_ZOOM = 400;

export class SlidesView {
  #state: ViewState = {
    slide: undefined,
    slides: [],
    objects: [],
    zoom: 'fit',
    fitted: 100,
    notes: true,
    thumbnails: true,
    focus: 'slide',
    drawing: undefined,
    mode: 'normal',
    back: 'normal',
    sorterZoom: 100,
    ended: false,
  };
  #listeners = new Set<() => void>();

  get state(): ViewState {
    return this.#state;
  }

  set(next: Partial<ViewState>): void {
    const merged = { ...this.#state, ...next };
    if (
      Object.keys(next).every(
        (k) => merged[k as keyof ViewState] === this.#state[k as keyof ViewState],
      )
    )
      return;
    this.#state = merged;
    for (const listener of this.#listeners) listener();
  }

  /** Shows a slide alone, selected, with nothing on it selected. */
  show(slide: string): void {
    this.set({ slide, slides: [slide], objects: [] });
  }

  /** The zoom in percent, as it is now. */
  get percent(): number {
    const { zoom, fitted } = this.#state;
    return zoom === 'fit' ? fitted : zoom;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

export function useView<T>(view: SlidesView, pick: (state: ViewState) => T): T {
  return useSyncExternalStore(view.subscribe, () => pick(view.state));
}
