// What the slides editor shows, outside the deck (SLIDES-EDIT-001): the slide being edited, the
// slides and objects selected, the zoom, and which panes are open. The browser owns it; the
// engine owns the deck.
import type { RunSet } from '@usual-office/core/slides';

import { currentEditor, type EditorHost, type EditorInstance } from '../host.tsx';

import type { Pasted } from './paste.ts';
import { useContext, useState, useSyncExternalStore } from 'react';
import { TabActiveContext } from '../editor/ribbon/tabActive.ts';
import { changeStarts } from './perf.ts';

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
  /** The section whose name is being edited in place. */
  renaming: string | undefined;
  /** Where the keyboard is: the thumbnails pane or the slide. */
  focus: 'thumbnails' | 'slide' | 'notes';
  /** A shape to draw with the next drag on the slide (Insert › Shapes, Text Box). */
  drawing: string | undefined;
  editing: Editing | undefined;
  /** Character formatting the next typing at the caret takes (Bold with no selection). */
  pending: RunSet | undefined;
  /** What was just pasted from another app, while Paste Options shows. */
  pasted: Pasted | undefined;
  /** The find bar, with Replace or without. */
  finding: 'find' | 'replace' | undefined;
  /** The view shown (SLIDES-EDIT-009, -011, -013), and the one the slide show goes back to. */
  mode: ViewMode;
  back: ViewMode;
  /** The slide show is past the last slide, on its end page. */
  ended: boolean;
  /** Format Painter is on: for one selection, or until it is turned off. */
  painting: 'once' | 'sticky' | undefined;
  /** The ruler above and beside the slide (View › Ruler). */
  ruler: boolean;
};

export type ViewMode = 'normal' | 'sorter' | 'show' | 'master';

export const MIN_ZOOM = 10;
export const MAX_ZOOM = 400;

export class SlidesView {
  #host: EditorHost | undefined;
  /** The host of the editor the view is shown in: its route and how it makes links (host.tsx).
   * None until it is shown. */
  get host(): EditorHost | undefined {
    return this.#host;
  }
  /** The editor the view is shown in: where its dialogs, panes and toasts show. Until it is
   * shown, the one the person works in. */
  get editor(): EditorInstance {
    return this.#host ?? currentEditor();
  }
  /** The editor showing the view gives its host. */
  setHost(host: EditorHost | undefined): void {
    this.#host = host;
  }
  #state: ViewState = {
    slide: undefined,
    slides: [],
    objects: [],
    zoom: 'fit',
    fitted: 100,
    notes: true,
    thumbnails: true,
    renaming: undefined,
    focus: 'slide',
    drawing: undefined,
    editing: undefined,
    pending: undefined,
    pasted: undefined,
    finding: undefined,
    mode: 'normal',
    back: 'normal',
    ended: false,
    painting: undefined,
    ruler: false,
  };
  #listeners = new Set<() => void>();

  get state(): ViewState {
    return this.#state;
  }

  set(next: Partial<ViewState>): void {
    const merged = { ...this.#state, ...next };
    // Editing ends with its object's selection or slide (a table cell's object is its table);
    // the notes' with the keyboard leaving the notes pane.
    const notes = merged.editing?.id === `${merged.slide}:notes`;
    if (
      merged.editing &&
      (merged.slide !== this.#state.slide ||
        (notes
          ? merged.focus !== 'notes'
          : !merged.objects.includes(merged.editing.id.split(':')[0] ?? '')))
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
    // Another slide shown: the slide's next paint ends its frame (SLIDES-RENDER-005).
    if (merged.slide !== this.#state.slide) changeStarts();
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

const noopUnsubscribe = () => undefined;
const frozenSubscribe = () => noopUnsubscribe;

function createViewReader<T>() {
  let cache:
    { view: SlidesView; state: ViewState; pick: (state: ViewState) => T; value: T } | undefined;
  return (view: SlidesView, pick: (state: ViewState) => T, active: boolean): T => {
    if (!active && cache !== undefined && cache.view === view) return cache.value;
    const state = view.state;
    if (
      cache !== undefined &&
      cache.view === view &&
      cache.state === state &&
      cache.pick === pick
    ) {
      return cache.value;
    }
    const next = pick(state);
    if (cache !== undefined && cache.view === view && Object.is(cache.value, next)) {
      cache.state = state;
      cache.pick = pick;
      return cache.value;
    }
    cache = { view, state, pick, value: next };
    return next;
  };
}

export function useView<T>(view: SlidesView, pick: (state: ViewState) => T): T {
  const active = useContext(TabActiveContext);
  const [read] = useState(() => createViewReader<T>());
  return useSyncExternalStore(active ? view.subscribe : frozenSubscribe, () =>
    read(view, pick, active),
  );
}
