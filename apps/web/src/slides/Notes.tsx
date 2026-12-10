// The notes pane (SLIDES-EDIT-001): the shown slide's notes as plain text under the slide,
// resizable. Typing is one undo step per pause, as a word's keys are.
import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { run } from './commands.ts';
import { useDeckVersion } from './hooks.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

function notesOf(book: SlidesBook, slide: string): string {
  try {
    return book.deck.plainText(`${slide}:notes`);
  } catch {
    return '';
  }
}

export function Notes({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const [height, setHeight] = useState(96);
  const [text, setText] = useState('');
  const editing = useRef(false);
  const saved = slide ? notesOf(book, slide) : '';

  // Follows the deck unless this field is being typed in.
  useEffect(() => {
    if (!editing.current) setText(saved);
  }, [saved]);

  function commit(value: string) {
    if (!slide || value === notesOf(book, slide)) return;
    run(book, [{ type: 'setPlainText', target: `${slide}:notes`, text: value }], `notes:${slide}`);
  }

  function resize(e: PointerEvent<HTMLDivElement>) {
    const startY = e.clientY;
    const start = height;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) =>
      setHeight(Math.max(40, Math.min(480, start - (m.clientY - startY))));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  }

  return (
    <div className="sl-notes" style={{ height }}>
      <div
        className="sl-notes-grip"
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={resize}
      />
      <textarea
        className="sl-notes-text"
        aria-label="Notes"
        placeholder="Click to add notes"
        value={text}
        onFocus={() => {
          editing.current = true;
          view.set({ focus: 'notes' });
        }}
        onChange={(e) => {
          setText(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => {
          editing.current = false;
          book.seal();
        }}
      />
    </div>
  );
}
