// Outline view's pane (SLIDES-EDIT-010): each slide's number, icon and title, then its body's
// lines by level, each a field whose typing, Enter, Tab, Shift-Tab and Backspace are engine
// operations on the slide.
import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useDeckVersion } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import {
  backspace,
  changeLevel,
  enter,
  type Focus,
  type OutlineLine,
  outlineLines,
  typeInLine,
} from './outline.ts';
import './views.css';

const lineKey = (l: { slide: string; kind: string; paragraph: number }) =>
  `${l.slide}:${l.kind}:${l.paragraph}`;

export function Outline({ book, view }: { book: SlidesBook; view: SlidesView }) {
  useDeckVersion(book);
  const shown = useView(view, (s) => s.slide);
  const lines = outlineLines(book);
  const pane = useRef<HTMLDivElement>(null);
  const focusNext = useRef<Focus | undefined>(undefined);

  // After an edit, the caret goes where it said.
  useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = undefined;
    const field = pane.current?.querySelector<HTMLInputElement>(
      `[data-line="${CSS.escape(lineKey(want))}"]`,
    );
    if (!field) return;
    field.focus();
    const at = want.caret < 0 ? field.value.length : Math.min(want.caret, field.value.length);
    field.setSelectionRange(at, at);
  });

  function go(to: Focus | undefined) {
    focusNext.current = to;
  }

  function key(e: KeyboardEvent<HTMLInputElement>, line: OutlineLine, i: number) {
    const field = e.currentTarget;
    const caret = field.selectionStart ?? 0;
    const collapsed = field.selectionStart === field.selectionEnd;
    if (e.nativeEvent.isComposing) return;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Enter') {
      done();
      book.seal();
      go(enter(book, line, caret));
    } else if (e.key === 'Tab') {
      done();
      book.seal();
      go(changeLevel(book, lines, line, e.shiftKey ? -1 : 1) ?? undefined);
      if (!focusNext.current) field.focus();
    } else if (e.key === 'Backspace' && caret === 0 && collapsed && line.kind === 'body') {
      const to = backspace(book, lines, line);
      if (to) {
        done();
        book.seal();
        go(to);
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const next = lines[i + (e.key === 'ArrowUp' ? -1 : 1)];
      if (!next) return;
      done();
      go({ ...next, caret: Math.min(caret, next.text.length) });
      const field2 = pane.current?.querySelector<HTMLInputElement>(
        `[data-line="${CSS.escape(lineKey(next))}"]`,
      );
      field2?.focus();
      field2?.setSelectionRange(caret, caret);
      focusNext.current = undefined;
    }
  }

  return (
    <div ref={pane} className="sl-outline" role="tree" aria-label="Outline">
      {lines.map((line, i) => {
        const title = line.kind === 'title';
        return (
          <div
            key={lineKey(line)}
            className={title ? 'sl-outline-title' : 'sl-outline-line'}
            role="treeitem"
            aria-level={title ? 1 : line.level + 2}
            aria-selected={line.slide === shown}
            style={title ? undefined : { paddingLeft: 48 + line.level * 24 }}
          >
            {title && (
              <>
                <span className="sl-outline-number">{line.index + 1}</span>
                <Icon icon="slides:normal" size={16} />
              </>
            )}
            {!title && <span className="sl-outline-bullet" aria-hidden="true" />}
            <input
              className="sl-outline-text"
              data-line={lineKey(line)}
              aria-label={title ? `Slide ${line.index + 1} title` : `Slide ${line.index + 1} text`}
              value={line.text}
              readOnly={!line.target}
              spellCheck
              onFocus={() => {
                if (view.state.slide !== line.slide)
                  view.set({ slide: line.slide, slides: [line.slide], objects: [] });
              }}
              onChange={(e) => typeInLine(book, line, e.target.value)}
              onBlur={() => book.seal()}
              onKeyDown={(e) => key(e, line, i)}
            />
          </div>
        );
      })}
    </div>
  );
}
