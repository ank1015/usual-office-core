// The find box (Ctrl+F): at the grid's top right, it finds the open sheet's cells that show the
// text typed, ignoring case, and selects them one after another. Its matches are highlighted.

import { toA1 } from '@usual-office/core/sheets';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useEditor } from '../editor.tsx';
import { closePanel, lastQuery, openPanel, panelOfKeys, rememberQuery } from '../panels.ts';
import { PanelIcon } from './icons.tsx';
import { makeMatcher, type Match, PLAIN, sheetMatches, step } from './search.ts';

/** How many matches are highlighted at most: past it, the grid's styles would slow it. */
const MAX_HIGHLIGHTS = 5000;

/** Keeps the box at the grid's top right, wherever the toolbar and the formula bar leave it. */
function useGridCorner() {
  const box = useRef<HTMLDivElement>(null);
  const place = useCallback(() => {
    // The grid is made afresh on each sheet opening: it is looked for each time.
    const grid = document.querySelector<HTMLElement>('[role="grid"]');
    if (grid === null || box.current === null) return;
    const rect = grid.getBoundingClientRect();
    box.current.style.top = `${rect.top + 8}px`;
    box.current.style.right = `${document.documentElement.clientWidth - rect.right + 20}px`;
  }, [box]);
  // After each render of the editor, which showing or hiding the toolbar is.
  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [place]);
  return box;
}

/** Tints the matching cells of the grid, which draws each cell named by its address. */
function Highlights({ matches }: { matches: Match[] }) {
  if (matches.length === 0) return null;
  const selectors = matches
    .slice(0, MAX_HIGHLIGHTS)
    .map(({ row, col }) => `.grid [role='gridcell'][aria-label='${toA1(row, col)}']::before`);
  return (
    <style>{`${selectors.join(',\n')} {
  content: '';
  position: absolute;
  inset: 0;
  background: rgb(30 107 69 / 16%);
  pointer-events: none;
}`}</style>
  );
}

const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

/** Made afresh on each opening (Ctrl+F again): it then takes the keyboard. */
export function FindBox() {
  const editor = useEditor();
  const { sheet, selection } = editor;
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(lastQuery);
  const box = useGridCorner();

  const matches = useMemo(() => {
    const matcher = makeMatcher({ query, ...PLAIN });
    if (matcher === undefined || 'error' in matcher) return [];
    return sheetMatches(sheet, editor.view.cells, matcher);
  }, [query, sheet, editor.view.cells]);
  const { active } = selection;
  const current = matches.findIndex((m) => m.row === active.row && m.col === active.col);

  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  function go(found: Match[], direction: 1 | -1, inclusive = false) {
    const places = found.map(({ row, col }) => ({ sheet: 0, row, col }));
    const match = found[step(places, { sheet: 0, ...active }, direction, inclusive)];
    if (match !== undefined) editor.goToCell.current?.(match);
  }

  function search(text: string) {
    setQuery(text);
    rememberQuery(text);
    const matcher = makeMatcher({ query: text, ...PLAIN });
    if (matcher === undefined || 'error' in matcher) return;
    // As it is typed: the active cell, if it still matches, else the next one that does.
    go(sheetMatches(sheet, editor.view.cells, matcher), 1, true);
  }

  function close() {
    closePanel();
    editor.focusGrid();
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      go(matches, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else {
      const panel = panelOfKeys(e.nativeEvent);
      if (panel === undefined) return;
      e.preventDefault();
      if (panel === 'find') input.current?.select();
      else openPanel(panel);
    }
  }

  return (
    <div className="find-box" role="search" aria-label="Find" ref={box}>
      <div className="find-field">
        <input
          ref={input}
          aria-label="Find in sheet"
          placeholder="Find in sheet"
          spellCheck={false}
          value={query}
          onChange={(e) => search(e.currentTarget.value)}
          onKeyDown={onKey}
        />
        {query === '' ? null : (
          <span className="find-count" aria-live="polite">
            {current + 1} of {matches.length}
          </span>
        )}
      </div>
      <button
        type="button"
        className="sheet-tool"
        aria-label="Previous match"
        disabled={matches.length === 0}
        onPointerDown={keepFocus}
        onClick={() => go(matches, -1)}
      >
        <PanelIcon name="up" />
      </button>
      <button
        type="button"
        className="sheet-tool"
        aria-label="Next match"
        disabled={matches.length === 0}
        onPointerDown={keepFocus}
        onClick={() => go(matches, 1)}
      >
        <PanelIcon name="down" />
      </button>
      <span className="find-divider" />
      <button
        type="button"
        className="sheet-tool"
        aria-label="More options"
        onPointerDown={keepFocus}
        onClick={() => openPanel('replace')}
      >
        <PanelIcon name="more" />
      </button>
      <Highlights matches={matches} />
    </div>
  );
}
