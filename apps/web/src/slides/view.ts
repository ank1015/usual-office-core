// What the slides editor shows, outside the deck (SLIDES-EDIT-001): the slide being edited, the
// slides and objects selected, the zoom, and which panes are open. The browser owns it; the
// engine owns the deck.
import type { RunSet } from '@usual-office/core/slides';
import { useSyncExternalStore } from 'react';

/** Text being edited in place (SLIDES-EDIT-007): its object, and the selection's ends as
 * UTF-16 offsets into its plain text (equal for a caret). */
export type Editing = { id: string; anchor: number; focus: number };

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
  /** Sections collapsed in the thumbnails pane. */
  collapsed: string[];
  /** Where the keyboard is: the thumbnails pane or the slide. */
  focus: 'thumbnails' | 'slide' | 'notes';
  /** A shape to draw with the next drag on the slide (Insert › Shapes, Text Box). */
  drawing: string | undefined;
  editing: Editing | undefined;
  /** Character formatting the next typing at the caret takes (Bold with no selection). */
  pending: RunSet | undefined;
  /** The find bar, with Replace or without. */
  finding: 'find' | 'replace' | undefined;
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
    collapsed: [],
    focus: 'slide',
    drawing: undefined,
    editing: undefined,
    pending: undefined,
    finding: undefined,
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
    // Editing ends with its object's selection or slide.
    if (
      merged.editing &&
      (merged.slide !== this.#state.slide || !merged.objects.includes(merged.editing.id))
    ) {
      merged.editing = undefined;
      merged.pending = undefined;
    }
    if (merged.editing !== this.#state.editing && 'editing' in next && !('pending' in next))
      merged.pending = undefined;
    if (
      (Object.keys(this.#state) as (keyof ViewState)[]).every((k) => merged[k] === this.#state[k])
    )
      return;
    this.#state = merged;
    for (const listener of this.#listeners) listener();
  }

  /** Shows a slide alone, selected, with nothing on it selected. */
  show(slide: string): void {
    this.set({ slide, slides: [slide], objects: [], editing: undefined, pending: undefined });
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
