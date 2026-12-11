// Find and Find & Replace (SLIDES-RIBBON-002), PowerPoint for the web's dialogs
// (`64-find-dialog.png`, `63-find-replace-dialog.png`): not modal, so each match it selects is
// seen. Find Next finds text in every slide's objects and notes, in order, selecting each match;
// Replace replaces it, and Replace All every match, as one undo step.
import type { ObjectView, Op } from '@usual-office/core/slides';
import { useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { RibbonField } from '../editor/ribbon/controls.tsx';
import { showToast } from '../editor/toast.tsx';
import { run } from './commands.ts';
import { startEditing } from './textEdit.ts';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';
import { useViewing } from './viewing.tsx';
import { useBuiltIn } from '../extensions/registry.ts';

type Match = { slide: string; target: string; from: number; to: number };

function textObjects(objects: readonly ObjectView[]): ObjectView[] {
  return objects.flatMap((o) => (o.kind === 'group' ? textObjects(o.children) : o.text ? [o] : []));
}

/** Every match of `query` in the deck, case ignored unless `matchCase`: slides in order, each
 * slide's objects back to front, then its notes. */
export function findAll(book: SlidesBook, query: string, matchCase = false): Match[] {
  if (!query) return [];
  const fold = (t: string) => (matchCase ? t : t.toLocaleLowerCase());
  const needle = fold(query);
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
        text = fold(book.deck.plainText(target));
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
  // Find is a built-in a host may replace (extensions/builtIns.ts).
  const searching = useBuiltIn('usual-office.find');
  if (!mode || !searching) return null;
  return <FindDialog book={book} view={view} replacing={mode === 'replace'} />;
}

function FindDialog({
  book,
  view,
  replacing,
}: {
  book: SlidesBook;
  view: SlidesView;
  replacing: boolean;
}) {
  const viewing = useViewing(book);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(-1);
  const ref = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.show();
    field.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  const close = () => view.set({ finding: undefined });
  const none = query === '';

  const findNext = () => {
    const matches = findAll(book, query, matchCase);
    if (!matches.length) {
      showToast('No matches', view.editor);
      return;
    }
    const next = (index + 1) % matches.length;
    setIndex(next);
    const m = matches[next];
    if (m) show(view, m);
  };
  const replace = () => {
    const matches = findAll(book, query, matchCase);
    const m = matches[index];
    const e = view.state.editing;
    if (m && e && e.id === m.target && Math.min(e.anchor, e.focus) === m.from) {
      run(book, [
        { type: 'replaceText', target: m.target, from: m.from, to: m.to, text: replacement },
      ]);
      setIndex(index - 1);
    }
    findNext();
  };
  const replaceAll = () => {
    const matches = findAll(book, query, matchCase);
    if (!matches.length) {
      showToast('No matches', view.editor);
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
      showToast(
        `Replaced ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`,
        view.editor,
      );
    setIndex(-1);
  };

  return (
    <dialog
      ref={ref}
      className="editor-dialog ribbon-dialog x-dialog sl-find"
      aria-label={replacing ? 'Find & Replace' : 'Find'}
      data-modeless
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!none) findNext();
        }}
      >
        <header className="x-dialog-header">
          <h2>{replacing ? 'Find & Replace' : 'Find'}</h2>
          <button type="button" className="x-dialog-close" aria-label="Close" onClick={close}>
            <Icon icon="dismiss" />
          </button>
        </header>
        <div className="ribbon-dialog-fields">
          <RibbonField label="Find what">
            <input
              ref={field}
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.currentTarget.value);
                setIndex(-1);
              }}
            />
          </RibbonField>
          {replacing && (
            <RibbonField label="Replace with">
              <input
                spellCheck={false}
                value={replacement}
                onChange={(e) => setReplacement(e.currentTarget.value)}
              />
            </RibbonField>
          )}
          <label className="x-check">
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(e) => {
                setMatchCase(e.currentTarget.checked);
                setIndex(-1);
              }}
            />
            Match case
          </label>
        </div>
        <div className="editor-dialog-buttons ribbon-dialog-actions">
          <div className="ribbon-dialog-main">
            <button type="submit" className="primary" disabled={none}>
              Find Next
            </button>
            {replacing ? (
              <>
                <button type="button" disabled={none || viewing} onClick={replace}>
                  Replace
                </button>
                <button type="button" disabled={none || viewing} onClick={replaceAll}>
                  Replace All
                </button>
              </>
            ) : (
              // In Find, Replace turns the dialog into Find & Replace.
              <button
                type="button"
                disabled={viewing}
                onClick={() => view.set({ finding: 'replace' })}
              >
                Replace
              </button>
            )}
          </div>
        </div>
      </form>
    </dialog>
  );
}
