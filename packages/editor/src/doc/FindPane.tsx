// Find (DOCS-FIND-002): Word's Navigation pane, at the pages' left. What is typed in its box is
// found as it is typed, the match at or after the selection selected; Enter and the arrows go
// to the next and previous, round the document; its results are listed, each in its words.
// The keyboard stays in the pane: the selection is put on the match, shown, and is in the text
// when the keyboard goes back to it (Escape, ✕).

import { useId, useLayoutEffect, useMemo, useRef } from 'react';

import { useEditor } from '../editor/editor.tsx';
import { PanelIcon } from '../editor/find/icons.tsx';
import { TaskPane } from '../editor/ribbon/hosts.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { useDocView } from './docState.ts';
import {
  contextOf,
  findAll,
  type FindOptions,
  type Found,
  matchAt,
  resultsText,
  selectionOf,
  stepMatch,
} from './find.ts';
import { useFind, useFinding } from './findState.ts';
import { caretAt, type DocIndex } from './model.ts';
import { allParagraphs } from './parts/indexes.ts';
import { documentOutline } from './headings.ts';
import { useBuiltIn } from '../extensions/registry.ts';
import { byId } from '../shadow.ts';

/** Past it, the list would take long to draw: the count still has them all. */
const MOST_LISTED = 500;

const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

export function FindPane() {
  const finding = useFinding();
  const editor = useEditor();
  const find = useFind();
  const { body, finder, selection } = useDocView();
  const index = useMemo(() => body && allParagraphs(body), [body]);
  // While a host replaces Find (extensions/builtIns.ts), the pane is Navigation's headings alone.
  const searching = useBuiltIn('usual-office.find');
  const { query, matchCase, wholeWord, opened } = find;
  const tab = searching ? find.tab : 'Headings';
  const id = useId();
  const outline = useMemo(() => documentOutline(body), [body]);
  const options: FindOptions = { matchCase, wholeWord };

  const matches = useMemo(
    () => (index === undefined ? [] : findAll(index, query, { matchCase, wholeWord })),
    [index, query, matchCase, wholeWord],
  );
  const current =
    index === undefined || selection === undefined ? -1 : matchAt(index, matches, selection);

  /** Selects the next match (or the previous), from the selection as it is now. */
  function go(direction: 1 | -1, inclusive = false, found: readonly Found[] = matches) {
    const at = finder?.selection();
    if (index === undefined || at === undefined || finder === undefined) return;
    const i = stepMatch(index, found, index.ordered(at).start, direction, inclusive);
    const match = found[i];
    if (match !== undefined) finder.select(selectionOf(match));
  }

  /** Searched as it is typed, or as an option changes. */
  function search(next: { query?: string; tab?: 'Results' } & Partial<FindOptions>) {
    finding.set(next);
    if (index === undefined) return;
    const found = findAll(index, next.query ?? query, { ...options, ...next });
    go(1, true, found);
  }

  function close() {
    finding.set({ pane: false });
    editor.focusEditor();
  }

  return (
    <TaskPane title="Navigation" close={close} back>
      <div className="doc-find">
        <div className="doc-nav-tabs" role="tablist" aria-label="Navigation views">
          {(searching ? (['Headings', 'Results'] as const) : (['Headings'] as const)).map(
            (name) => (
              <button
                key={name}
                id={`${id}-${name}`}
                type="button"
                role="tab"
                aria-selected={tab === name}
                aria-controls={`${id}-panel`}
                tabIndex={tab === name ? 0 : -1}
                onClick={() => finding.set({ tab: name })}
                onKeyDown={(e) => {
                  if (!searching || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
                  e.preventDefault();
                  const next = name === 'Headings' ? 'Results' : 'Headings';
                  finding.set({ tab: next });
                  byId(e.currentTarget, `${id}-${next}`)?.focus();
                }}
              >
                {name}
              </button>
            ),
          )}
        </div>
        {searching ? (
          <SearchBox
            // Made again at each opening (Ctrl+F again), it takes the keyboard.
            key={opened}
            autoFocus={opened > 0}
            query={query}
            search={(text) => search({ query: text, ...(text === '' ? {} : { tab: 'Results' }) })}
            go={go}
          />
        ) : null}
        <div
          id={`${id}-panel`}
          className="doc-nav-content"
          role="tabpanel"
          aria-labelledby={`${id}-${tab}`}
        >
          {tab === 'Headings' && outline.length === 0 ? (
            <p className="doc-nav-empty">
              This document doesn't have any headings. To add headings for creating an interactive
              outline, go to <strong>Home</strong> &gt; <strong>Styles</strong>.
            </p>
          ) : tab === 'Headings' ? (
            // As Word's, the bookmarks are listed with the headings, where each starts.
            <ul className="doc-find-results" aria-label="Headings">
              {outline.map((item) =>
                item.kind === 'heading' ? (
                  <li key={item.paragraph}>
                    <button
                      type="button"
                      aria-current={
                        item.paragraph === selection?.focus.paragraph ? 'location' : undefined
                      }
                      style={{ paddingInlineStart: 8 + (item.level - 1) * 16 }}
                      onClick={() => {
                        finder?.select(caretAt({ paragraph: item.paragraph, at: 0 }));
                        editor.focusEditor();
                      }}
                    >
                      {item.text}
                    </button>
                  </li>
                ) : (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="doc-nav-bookmark"
                      onClick={() => {
                        finder?.select({ anchor: item.from, focus: item.to });
                        editor.focusEditor();
                      }}
                    >
                      <Icon icon="parts:bookmark" />
                      {item.name}
                    </button>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <>
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={matchCase}
                  onChange={(e) => search({ matchCase: e.currentTarget.checked })}
                />
                Match case
              </label>
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={wholeWord}
                  onChange={(e) => search({ wholeWord: e.currentTarget.checked })}
                />
                Whole words only
              </label>
              {query === '' ? null : (
                <div className="doc-find-count">
                  <span role="status">{resultsText(current, matches.length)}</span>
                  <button
                    type="button"
                    className="x-pane-button"
                    aria-label="Previous result"
                    disabled={matches.length === 0}
                    onPointerDown={keepFocus}
                    onClick={() => go(-1)}
                  >
                    <PanelIcon name="up" />
                  </button>
                  <button
                    type="button"
                    className="x-pane-button"
                    aria-label="Next result"
                    disabled={matches.length === 0}
                    onPointerDown={keepFocus}
                    onClick={() => go(1)}
                  >
                    <PanelIcon name="down" />
                  </button>
                </div>
              )}
              {index === undefined || matches.length === 0 ? null : (
                <Results
                  index={index}
                  matches={matches}
                  current={current}
                  choose={(m) => finder?.select(selectionOf(m))}
                />
              )}
            </>
          )}
        </div>
      </div>
    </TaskPane>
  );
}

function SearchBox({
  query,
  autoFocus,
  search,
  go,
}: {
  query: string;
  autoFocus: boolean;
  search: (text: string) => void;
  go: (direction: 1 | -1) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!autoFocus) return;
    input.current?.focus();
    input.current?.select();
  }, [autoFocus]);
  return (
    <div className="doc-find-box">
      <Icon icon="find" />
      <input
        ref={input}
        role="searchbox"
        aria-label="Search document"
        placeholder="Search in document"
        spellCheck={false}
        value={query}
        onChange={(e) => search(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          go(e.shiftKey ? -1 : 1);
        }}
      />
    </div>
  );
}

function Results({
  index,
  matches,
  current,
  choose,
}: {
  index: DocIndex;
  matches: readonly Found[];
  current: number;
  choose: (match: Found) => void;
}) {
  return (
    <ul className="doc-find-results" aria-label="Results">
      {matches.slice(0, MOST_LISTED).map((m, i) => {
        const { before, match, after } = contextOf(index, m);
        return (
          <li key={`${m.paragraph}:${m.from}`} aria-current={i === current || undefined}>
            <button type="button" onPointerDown={keepFocus} onClick={() => choose(m)}>
              {before}
              <strong>{match}</strong>
              {after}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
