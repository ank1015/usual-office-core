// Normal view (SLIDES-EDIT-001): the ribbon, then the thumbnails pane, the slide and the notes
// pane. Undo and redo go through the tab's history.
import type { KeyboardEvent, RefObject } from 'react';
import { useEffect } from 'react';

import { closePane, TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { flatObjects, travel } from './commands.ts';
import { FindBar } from './FindBar.tsx';
import { Notes } from './Notes.tsx';
import { SlidesRibbon } from './SlidesRibbon.tsx';
import { Stage } from './Stage.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { Thumbnails } from './Thumbnails.tsx';
import { type SlidesView, useView } from './view.ts';

export function SlidesEditor({
  book,
  view,
  focusRef,
}: {
  book: SlidesBook;
  view: SlidesView;
  focusRef: RefObject<() => void>;
}) {
  const notes = useView(view, (s) => s.notes);
  const drawing = useView(view, (s) => s.drawing);

  // The shown slide and selection follow the deck: a slide or object that went is let go.
  useEffect(() => {
    const follow = () => {
      const summary = book.deck.summary();
      const ids = new Set(summary.slides.map((s) => s.id));
      const { slide, slides } = view.state;
      const shown = slide && ids.has(slide) ? slide : summary.slides[0]?.id;
      const kept = slides.filter((s) => ids.has(s));
      if (shown !== slide || kept.length !== slides.length)
        view.set({ slide: shown, slides: kept.length ? kept : shown ? [shown] : [] });
      if (!shown) return;
      try {
        const objects = new Set(flatObjects(book.deck.slide(shown).shapes).map((o) => o.id));
        const chosen = view.state.objects.filter((id) => objects.has(id));
        if (chosen.length !== view.state.objects.length) view.set({ objects: chosen });
      } catch {
        // The slide went.
      }
    };
    follow();
    return book.subscribe(follow);
  }, [book, view]);

  // A pane belongs to this deck: it closes with the tab.
  useEffect(() => closePane, []);

  useEffect(() => {
    focusRef.current = () => {
      const target =
        view.state.focus === 'thumbnails'
          ? '.sl-thumb-list'
          : view.state.focus === 'notes'
            ? '.sl-notes-text'
            : '.sl-overlay';
      document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    };
  }, [focusRef, view]);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'f' || k === 'h') {
      e.preventDefault();
      view.set({ finding: k === 'f' && !e.shiftKey ? 'find' : 'replace' });
      return;
    }
    if (k === 'z' || k === 'y') {
      e.preventDefault();
      travel(book, view, !(k === 'y' || e.shiftKey));
    }
  }

  return (
    <div className="sl-editor" onKeyDownCapture={key}>
      <SlidesRibbon book={book} view={view} />
      <div className="sl-body" data-drawing={drawing ? '' : undefined}>
        <Thumbnails book={book} view={view} />
        <div className="sl-main">
          <FindBar book={book} view={view} />
          <Stage book={book} view={view} />
          {notes && <Notes book={book} view={view} />}
        </div>
        <TaskPaneHost />
      </div>
    </div>
  );
}
