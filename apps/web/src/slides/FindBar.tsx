// Find and Replace (SLIDES-RIBBON-002): a bar over the slide that finds text in every slide's
// objects and notes, in order, selecting each match; Replace All is one undo step.
import type { ObjectView, Op } from '@usual-office/core/slides';
import { useState } from 'react';

import { showToast } from '../editor/toast.tsx';
import { run } from './commands.ts';
import { startEditing } from './textEdit.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

type Match = { slide: string; target: string; from: number; to: number };

function textObjects(objects: readonly ObjectView[]): ObjectView[] {
  return objects.flatMap((o) => (o.kind === 'group' ? textObjects(o.children) : o.text ? [o] : []));
}

/** Every match of `query` in the deck, case ignored: slides in order, each slide's objects back
 * to front, then its notes. */
export function findAll(book: SlidesBook, query: string): Match[] {
  if (!query) return [];
  const needle = query.toLocaleLowerCase();
  const out: Match[] = [];
  for (const { id: slide } of book.deck.summary().slides) {
    let objects: ObjectView[] = [];
    try {
      objects = textObjects(book.deck.slide(slide).shapes);
    } catch {
      continue;
    }
    for (const target of [...objects.map((o) => o.id), `${slide}:notes`]) {
      let text = '';
      try {
        text = book.deck.plainText(target).toLocaleLowerCase();
      } catch {
        continue;
      }
      for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length))
        out.push({ slide, target, from: at, to: at + needle.length });
    }
  }
  return out;
}

function show(view: SlidesView, m: Match): void {
  if (view.state.slide !== m.slide) view.show(m.slide);
  // A match in the notes is selected in the notes pane, as the pane edits its text.
  if (m.target.endsWith(':notes'))
    view.set({
      notes: true,
      objects: [],
      focus: 'notes',
      editing: { id: m.target, anchor: m.from, focus: m.to },
    });
  else startEditing(view, m.target, m.from, m.to);
}

export function FindBar({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const mode = useView(view, (s) => s.finding);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [index, setIndex] = useState(-1);
  if (!mode) return null;

  const go = (by: 1 | -1) => {
    const matches = findAll(book, query);
    if (!matches.length) {
      showToast('No matches');
      return;
    }
    const next = (index + by + matches.length) % matches.length;
    setIndex(next);
    const m = matches[next];
    if (m) show(view, m);
  };
  const replace = () => {
    const matches = findAll(book, query);
    const m = matches[index];
    const e = view.state.editing;
    if (m && e && e.id === m.target && Math.min(e.anchor, e.focus) === m.from) {
      run(book, [
        { type: 'replaceText', target: m.target, from: m.from, to: m.to, text: replacement },
      ]);
      setIndex(index - 1);
    }
    go(1);
  };
  const replaceAll = () => {
    const matches = findAll(book, query);
    if (!matches.length) {
      showToast('No matches');
      return;
    }
    // From the end of each body, so earlier offsets stay right.
    const ops: Op[] = matches.toReversed().map((m) => ({
      type: 'replaceText',
      target: m.target,
      from: m.from,
      to: m.to,
      text: replacement,
    }));
    view.set({ editing: undefined });
    if (run(book, ops))
      showToast(`Replaced ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`);
    setIndex(-1);
  };

  return (
    <div className="sl-find" role="search" aria-label="Find">
      <input
        className="sl-find-input"
        aria-label="Find what"
        placeholder="Find"
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setIndex(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go(e.shiftKey ? -1 : 1);
          if (e.key === 'Escape') view.set({ finding: undefined });
        }}
      />
      <button type="button" className="x-btn" aria-label="Previous" onClick={() => go(-1)}>
        ‹
      </button>
      <button type="button" className="x-btn" aria-label="Next" onClick={() => go(1)}>
        ›
      </button>
      {mode === 'replace' && (
        <>
          <input
            className="sl-find-input"
            aria-label="Replace with"
            placeholder="Replace"
            value={replacement}
            onChange={(e) => setReplacement(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') view.set({ finding: undefined });
            }}
          />
          <button type="button" className="x-btn-secondary" onClick={replace}>
            Replace
          </button>
          <button type="button" className="x-btn-secondary" onClick={replaceAll}>
            Replace All
          </button>
        </>
      )}
      <button
        type="button"
        className="x-btn"
        aria-label="Close"
        onClick={() => view.set({ finding: undefined })}
      >
        ✕
      </button>
    </div>
  );
}
