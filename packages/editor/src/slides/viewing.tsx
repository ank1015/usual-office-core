// Editing or Viewing (SLIDES-EDIT-015), as PowerPoint for the web's mode menu at the tab row's
// end (`190-mode-menu.png`). While Viewing, the deck takes no change (`SlidesBook.apply`), the
// ribbon's commands are off, the slide takes no click or key, the notes are read only, and the
// thumbnails and Slide Sorter show slides without moving them; the show, the exports and the
// views work.
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

import { MenuButton } from '../editor/ribbon/controls.tsx';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';
import { mainView, showView } from './views/mode.ts';
import './viewing.css';

const MODES = [
  { label: 'Editing', icon: 'review:editing', note: 'Make any changes' },
  { label: 'Viewing', icon: 'review:viewing', note: 'View the file, but make no changes' },
] as const;

export function useViewing(book: SlidesBook): boolean {
  return useSyncExternalStore(book.subscribe, () => book.viewing);
}

/** Viewing leaves Slide Master view and Replace, which change the deck. */
export function setViewing(book: SlidesBook, view: SlidesView, viewing: boolean): void {
  book.setViewing(viewing);
  if (!viewing) return;
  const main = mainView(view);
  if (main.state.mode === 'master') showView(book, main, 'normal');
  main.set({
    drawing: undefined,
    objects: [],
    ...(main.state.finding === 'replace' && { finding: 'find' }),
  });
}

export function ModeMenu({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const viewing = useViewing(book);
  const mode = MODES[viewing ? 1 : 0];
  return (
    <div className="sl-mode">
      <MenuButton
        label={mode.label}
        text
        icon={mode.icon}
        menu={() =>
          MODES.filter((choice) => !book.viewOnly || choice.label === 'Viewing').map((choice) => ({
            label: choice.label,
            icon: choice.icon,
            preview: choice.note,
            checked: choice === mode,
            run: () => setViewing(book, view, choice.label === 'Viewing'),
          }))
        }
      />
    </div>
  );
}

const MOVING = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Tab',
  'Escape',
]);

const slideOf = (e: { target: EventTarget }): string | undefined =>
  e.target instanceof Element
    ? e.target.closest<HTMLElement>('[data-slide]')?.dataset['slide']
    : undefined;
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * What a part of the editor takes while Viewing. `slide`: nothing (the stage). `slides`: a
 * click shows the slide clicked, keys move between slides, ⌘C copies, and a double-click on a
 * slide opens it (the thumbnails and Slide Sorter); no drag, Enter, Delete or renaming.
 */
export function ViewingGuard({
  book,
  view,
  part,
  children,
}: {
  book: SlidesBook;
  view: SlidesView;
  part: 'slide' | 'slides';
  children: ReactNode;
}) {
  const viewing = useViewing(book);
  // Always there, so that the parts inside keep their state across a change of mode.
  if (!viewing) return <div className="sl-viewing">{children}</div>;
  return (
    <div
      className="sl-viewing"
      onPointerDownCapture={(e: PointerEvent) => {
        if (part === 'slides' && e.button === 2) return;
        stop(e);
        const slide = part === 'slides' && e.button === 0 ? slideOf(e) : undefined;
        if (slide) view.set({ slide, slides: [slide], objects: [], focus: 'thumbnails' });
      }}
      onDoubleClickCapture={(e: MouseEvent) => {
        if (part === 'slide' || !slideOf(e)) stop(e);
      }}
      onContextMenuCapture={(e: MouseEvent) => {
        if (part === 'slides') return;
        e.preventDefault();
        stop(e);
      }}
      onKeyDownCapture={(e: KeyboardEvent) => {
        const copy = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c';
        if (part === 'slides' && (MOVING.has(e.key) || copy)) return;
        if (e.key === 'Tab') return;
        stop(e);
      }}
      onPasteCapture={stop}
      onCutCapture={stop}
      onDropCapture={(e) => {
        e.preventDefault();
        stop(e);
      }}
    >
      {children}
    </div>
  );
}
