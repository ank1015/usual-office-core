// The find and replace dialog (Ctrl+H, ⌘+Shift+H on a Mac), as Sheets has it: in all sheets,
// this sheet or a range, with its options; Replace all is one change, undone as one.

import { type CellView, type Op, type Range, toA1 } from '@usual-office/core/sheets';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { parseSelection, single } from '../gridSelection.ts';
import { closePanel, lastQuery, rememberQuery } from '../panels.ts';
import { PanelIcon } from './icons.tsx';
import { makeMatcher, type Match, type Matcher, type Place, sheetMatches, step } from './search.ts';
import { Select } from '../ribbon/Select.tsx';

type Scope = 'all' | 'sheet' | 'range';

/** A sheet's name as a range names it: quoted when it is not one word. */
function quoted(name: string) {
  return /^[A-Za-z_][\w.]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

function rangeText(range: Range) {
  const first = toA1(range.startRow, range.startCol);
  const last = toA1(range.endRow, range.endCol);
  return first === last ? first : `${first}:${last}`;
}

export function FindReplaceDialog() {
  const editor = useEditor();
  const { workbook, sheets, sheet } = editor;
  const dialog = useRef<HTMLDialogElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(lastQuery);
  const [replacement, setReplacement] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [range, setRange] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [entireCell, setEntireCell] = useState(false);
  const [regex, setRegex] = useState(false);
  const [formulas, setFormulas] = useState(false);
  const [message, setMessage] = useState('');
  // A match on another sheet is shown once that sheet's grid is there.
  const pending = useRef<Match>(undefined);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (el !== null && !el.open) el.showModal();
    findInput.current?.focus();
    findInput.current?.select();
  }, []);

  useEffect(() => {
    const match = pending.current;
    if (match === undefined || match.sheet !== sheet) return;
    pending.current = undefined;
    editor.goToCell.current?.(match);
  }, [sheet, editor.goToCell]);

  const shown = sheets.filter((s) => !s.hidden);
  // Read afresh: Replace searches again right after its change, before the editor re-renders.
  const cellsOf = (id: string): CellView[] => workbook.cells(id);

  /** The sheets searched and the range in them, or why there are none. */
  function where(): { sheets: string[]; range?: Range } | string {
    if (scope === 'all') return { sheets: shown.map((s) => s.id) };
    if (scope === 'sheet') return { sheets: [sheet] };
    const text = range.trim();
    const bang = text.lastIndexOf('!');
    let target = sheet;
    if (bang !== -1) {
      const name = text
        .slice(0, bang)
        .replace(/^'(.*)'$/, '$1')
        .replaceAll("''", "'");
      const found = sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (found === undefined) return 'Invalid range';
      target = found.id;
    }
    const { rowCount, columnCount } = workbook.layout(target);
    const parsed = parseSelection(text.slice(bang + 1), rowCount, columnCount);
    return parsed === undefined ? 'Invalid range' : { sheets: [target], range: parsed };
  }

  /** Every match in what is searched, in the order of the search, or why there are none. */
  function search(): { matcher: Matcher; matches: Match[] } | string {
    const matcher = makeMatcher({ query, matchCase, entireCell, regex, formulas });
    if (matcher === undefined) return '';
    if ('error' in matcher) return matcher.error;
    const scoped = where();
    if (typeof scoped === 'string') return scoped;
    const matches = scoped.sheets.flatMap((id) =>
      sheetMatches(id, cellsOf(id), matcher, scoped.range),
    );
    return { matcher, matches };
  }

  const placeOf = (m: { sheet: string; row: number; col: number }): Place => ({
    sheet: sheets.findIndex((s) => s.id === m.sheet),
    row: m.row,
    col: m.col,
  });
  const here = () => placeOf({ sheet, ...editor.selection.active });
  const notFound = () => `No results found for "${query}"`;

  function show(match: Match) {
    if (match.sheet === sheet) {
      editor.goToCell.current?.(match);
      return;
    }
    pending.current = match;
    editor.openSheet(match.sheet);
    editor.setSelection(single(match));
  }

  function find() {
    const found = search();
    if (typeof found === 'string') return setMessage(found);
    const { matches } = found;
    const next = matches[step(matches.map(placeOf), here(), 1)];
    if (next === undefined) return setMessage(notFound());
    setMessage('');
    show(next);
  }

  function replace() {
    const found = search();
    if (typeof found === 'string') return setMessage(found);
    const { matcher, matches } = found;
    if (matches.length === 0) return setMessage(notFound());
    const { active } = editor.selection;
    const at = matches.find(
      (m) => m.sheet === sheet && m.row === active.row && m.col === active.col,
    );
    setMessage('');
    if (at === undefined) {
      // As in Sheets: Replace first finds a match; pressed again, it replaces it.
      const next = matches[step(matches.map(placeOf), here(), 1)];
      if (next !== undefined) show(next);
      return;
    }
    const cell = cellsOf(sheet).find((c) => c.row === at.row && c.col === at.col);
    const input = cell === undefined ? undefined : matcher.replace(cell, replacement);
    if (input !== undefined && input !== cell?.input) {
      editor.apply({ type: 'setCell', sheet, row: at.row, col: at.col, input });
    }
    // Then on to the next match, as the workbook is now.
    const after = search();
    if (typeof after === 'string') return;
    const next = after.matches[step(after.matches.map(placeOf), here(), 1)];
    if (next !== undefined) show(next);
  }

  function replaceAll() {
    const found = search();
    if (typeof found === 'string') return setMessage(found);
    const { matcher, matches } = found;
    const ops: Op[] = [];
    const cells = new Map<string, Map<string, CellView>>();
    for (const m of matches) {
      let byPlace = cells.get(m.sheet);
      if (byPlace === undefined) {
        byPlace = new Map(cellsOf(m.sheet).map((c) => [`${c.row}:${c.col}`, c]));
        cells.set(m.sheet, byPlace);
      }
      const cell = byPlace.get(`${m.row}:${m.col}`);
      const input = cell === undefined ? undefined : matcher.replace(cell, replacement);
      if (input === undefined || input === cell?.input) continue;
      ops.push({ type: 'setCell', sheet: m.sheet, row: m.row, col: m.col, input });
    }
    if (ops.length === 0) return setMessage(notFound());
    if (editor.apply(ops)) {
      const n = ops.length;
      setMessage(
        `Replaced ${n} ${n === 1 ? 'instance' : 'instances'} of ${query} with ${replacement}`,
      );
    }
  }

  function chooseScope(next: Scope) {
    setScope(next);
    setMessage('');
    if (next === 'range' && range === '') {
      const name = sheets.find((s) => s.id === sheet)?.name ?? '';
      setRange(`${quoted(name)}!${rangeText(editor.selection.last)}`);
    }
  }

  /** Closed at once, so that the keys pressed next go to the cells. */
  function close() {
    dialog.current?.close();
    closePanel();
    editor.focusGrid();
  }

  const none = query === '';
  const option = (label: string, checked: boolean, set: (on: boolean) => void) => (
    <label className="replace-option">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          set(e.currentTarget.checked);
          setMessage('');
        }}
      />
      {label}
    </label>
  );

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog replace-dialog"
      aria-labelledby="replace-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="dialog-head">
        <h2 id="replace-title">Find and replace</h2>
        <button type="button" className="sheet-tool" aria-label="Close" onClick={close}>
          <PanelIcon name="close" />
        </button>
      </div>
      <div className="replace-fields">
        <label htmlFor="replace-find">Find</label>
        <input
          id="replace-find"
          ref={findInput}
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            rememberQuery(e.currentTarget.value);
            setMessage('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!none) find();
            }
          }}
        />
        <label htmlFor="replace-with">Replace with</label>
        <input
          id="replace-with"
          spellCheck={false}
          value={replacement}
          onChange={(e) => setReplacement(e.currentTarget.value)}
        />
        <label htmlFor="replace-scope">Search</label>
        <div className="replace-scope">
          <Select
            id="replace-scope"
            value={scope}
            onChange={(e) => chooseScope(e.currentTarget.value as Scope)}
          >
            <option value="all">All sheets</option>
            <option value="sheet">This sheet</option>
            <option value="range">Specific range</option>
          </Select>
          {scope === 'range' ? (
            <input
              aria-label="Range"
              spellCheck={false}
              value={range}
              onChange={(e) => {
                setRange(e.currentTarget.value);
                setMessage('');
              }}
            />
          ) : null}
        </div>
        <span />
        <div className="replace-options">
          {option('Match case', matchCase, setMatchCase)}
          {option('Match entire cell contents', entireCell, setEntireCell)}
          {option('Search using regular expressions', regex, setRegex)}
          {option('Also search within formulas', formulas, setFormulas)}
        </div>
      </div>
      <p className="replace-message" aria-live="polite">
        {message}
      </p>
      <div className="replace-buttons">
        <button type="button" disabled={none} onClick={find}>
          Find
        </button>
        <button type="button" disabled={none} onClick={replace}>
          Replace
        </button>
        <button type="button" disabled={none} onClick={replaceAll}>
          Replace all
        </button>
        <button type="button" className="primary" onClick={close}>
          Done
        </button>
      </div>
    </dialog>
  );
}
