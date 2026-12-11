// Normal view (SLIDES-EDIT-001): the ribbon, then the thumbnails pane, the slide and the notes
// pane. Undo and redo go through the tab's history.
import { keymapOf } from '../keymap/keymap.ts';
import { slideKeyBlocked, slidesKeyCommands } from './shortcuts.ts';
import type { KeyboardEvent, RefObject } from 'react';
import { memo, useEffect } from 'react';

import { closePane, TaskPaneHost } from '../editor/ribbon/hosts.tsx';
import { useFileInfo } from '../editor/fileInfo.ts';
import { flatObjects, travel } from './commands.ts';
import { FindBar } from './FindBar.tsx';
import { Notes } from './Notes.tsx';
import { SlidesRibbon } from './SlidesRibbon.tsx';
import { Stage } from './Stage.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { Thumbnails } from './Thumbnails.tsx';
import { type SlidesView, useView } from './view.ts';
import { masterViewOf } from './views/mode.ts';
import { ViewingGuard } from './viewing.tsx';
import { ViewBody } from './views/ViewBody.tsx';
import { useLinkFields } from './links/linkFields.ts';
import { useEditorInstance } from '../host.tsx';
import { isBuiltIn } from '../extensions/registry.ts';
import { useSlidesSelection } from './presence.tsx';

export const SlidesEditor = memo(function SlidesEditor({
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
  const mode = useView(view, (s) => s.mode);
  const fileInfo = useFileInfo();
  useSlidesSelection(book, view);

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

  // A pane belongs to this deck: it closes with the tab, in its own editor.
  const editor = useEditorInstance();
  useEffect(() => () => closePane(editor), [editor]);
  // Its shortcuts, as commands the editor lists and a host may give other keys.
  useEffect(() => keymapOf(editor).provide('slides', { commands: slidesKeyCommands }), [editor]);
  // Link fields follow their sheets (SLIDES-TAB-006).
  useLinkFields(book);

  useEffect(() => {
    focusRef.current = () => {
      const target =
        view.state.mode !== 'normal'
          ? '.sl-editor .sl-body [tabindex="0"], .sl-overlay'
          : view.state.focus === 'thumbnails'
            ? '.sl-thumb-list'
            : view.state.focus === 'notes'
              ? '.sl-notes-text'
              : '.sl-overlay';
      // This editor's own, not another's on the page.
      const page = editor.root.current ?? document;
      // While a slide's text is edited, its field has the keyboard back after a menu or dialog.
      const field =
        target === '.sl-overlay' && view.state.editing
          ? page.querySelector<HTMLElement>('.sl-overlay .sl-text-field')
          : null;
      (field ?? page.querySelector<HTMLElement>(target))?.focus({ preventScroll: true });
    };
  }, [focusRef, view, editor]);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    // Find is a built-in a host may replace (extensions/builtIns.ts): its keys are the host's then.
    const finding = k === 'f' && !e.shiftKey ? 'home.find' : 'home.replace';
    if ((k === 'f' || k === 'h') && isBuiltIn(editor, 'usual-office.find')) {
      if (slideKeyBlocked(e, finding)) return;
      e.preventDefault();
      view.set({ finding: (k === 'f' && !e.shiftKey) || book.viewing ? 'find' : 'replace' });
      return;
    }
    if (k === 'p' && !e.shiftKey && !slideKeyBlocked(e, 'file.print')) {
      // ⌘P: Print full page slides (SLIDES-TAB-005).
      e.preventDefault();
      e.stopPropagation();
      fileInfo?.slidesExport?.print();
      return;
    }
    if (
      (k === 'z' || k === 'y') &&
      !slideKeyBlocked(e, k === 'y' || e.shiftKey ? 'home.redo' : 'home.undo')
    ) {
      e.preventDefault();
      if (!book.viewing) travel(book, view, !(k === 'y' || e.shiftKey));
    }
  }

  return (
    <div className="sl-editor" onKeyDownCapture={key}>
      <SlidesRibbon book={book} view={mode === 'master' ? masterViewOf(view) : view} />
      {mode === 'normal' ? (
        <div className="sl-body" data-drawing={drawing ? '' : undefined}>
          <ViewingGuard book={book} view={view} part="slides">
            <Thumbnails book={book} view={view} />
          </ViewingGuard>
          <div className="sl-main">
            <FindBar book={book} view={view} />
            <ViewingGuard book={book} view={view} part="slide">
              <Stage book={book} view={view} />
            </ViewingGuard>
            {notes && <Notes book={book} view={view} />}
          </div>
          <TaskPaneHost />
        </div>
      ) : (
        <ViewBody book={book} view={view} mode={mode} />
      )}
    </div>
  );
});
