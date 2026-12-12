import type { Op, Sheets } from '@usual-office/core/sheets';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useFileInfo } from '../../editor/fileInfo.ts';
import { type Editor, useEditor } from '../editor.tsx';
import { between } from '../gridSelection.ts';
import { closePanel, lastQuery, rememberQuery, switchFindTab } from '../panels.ts';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { perEditor } from '../scope.ts';
import { Select } from '../ribbon/Select.tsx';
import { FindHighlights, FindResults } from './FindResults.tsx';
import { navigateTo } from './navigation.ts';
import { referenceText, resolveName, resolveReference } from './reference.ts';
import {
  type FindOptions,
  type LookIn,
  makeMatcher,
  type Match,
  type Order,
  sheetMatches,
  step,
} from './search.ts';
import './find.css';
import { byId, deepActiveElement } from '../../shadow.ts';

type Tab = 'find' | 'replace';
type Scope = 'sheet' | 'workbook' | 'range';
type Options = Omit<FindOptions, 'query' | 'lookIn'> & {
  scope: Scope;
  range: string;
  order: Order;
  direction: 1 | -1;
};

const NO_RESULTS = "We couldn't find what you were looking for.";
/** The workbooks whose Options are shown: each editor's own. */
const expandedOf = perEditor(() => new WeakSet<Sheets>());

function scan(
  source: Pick<Editor, 'workbook' | 'sheets' | 'sheet'>,
  { scope, range, order, ...options }: Options,
  query: string,
  lookIn: LookIn,
  _version: number,
) {
  const matcher = makeMatcher({ ...options, query, lookIn });
  if (matcher === undefined) return { matches: [] };
  if ('error' in matcher) return { matches: [], error: matcher.error };
  const { workbook, sheets, sheet } = source;
  if (scope === 'range') {
    const reference = resolveReference(source, range);
    if (!reference) return { matches: [], error: 'Invalid range' };
    return {
      matcher,
      matches: sheetMatches(workbook, reference.sheet, matcher, lookIn, order, reference.range),
    };
  }
  const ids = scope === 'workbook' ? sheets.filter((s) => !s.hidden).map((s) => s.id) : [sheet];
  return {
    matcher,
    matches: ids.flatMap((id) => sheetMatches(workbook, id, matcher, lookIn, order)),
  };
}

function namesOf(source: Pick<Editor, 'workbook' | 'sheets' | 'sheet'>, _version: number) {
  const definitions = source.workbook.definedNames();
  return definitions.flatMap((definition) => {
    const reference = resolveName(source, definition, definitions);
    return reference === undefined ? [] : [{ name: definition.name, reference }];
  });
}

function placeOf(sheetIds: Map<string, number>, cell: { sheet: string; row: number; col: number }) {
  return { sheet: sheetIds.get(cell.sheet) ?? -1, row: cell.row, col: cell.col };
}

export function FindReplaceDialog({ panel, opened }: { panel: Tab | 'find-all'; opened: number }) {
  const tab = panel === 'replace' ? 'replace' : 'find';
  const editor = useEditor();
  const file = useFileInfo();
  const { workbook, sheets, sheet, version } = editor;
  const dialog = useRef<HTMLDialogElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const focusedOpening = useRef<number>(undefined);
  // Its own IDs: another editor may show its Find and Replace too.
  const ids = useId();
  const [query, setQuery] = useState(() => lastQuery(editor));
  const [replacement, setReplacement] = useState('');
  const [showWildcardHelp, setShowWildcardHelp] = useState(false);
  const [options, setOptions] = useState<Options>({
    scope: panel === 'find-all' ? 'workbook' : 'sheet',
    range: '',
    order: 'rows',
    direction: 1,
    matchCase: false,
    entireCell: false,
    regex: false,
  });
  const [sources, setSources] = useState<Record<Tab, LookIn>>({
    find: 'values',
    replace: 'formulas',
  });
  const [optionsOpen, setOptionsOpen] = useState(() => expandedOf(editor).has(workbook));
  const [searched, setSearched] = useState<'next' | 'all' | undefined>(() =>
    panel === 'find-all' ? 'all' : undefined,
  );
  const [replaced, setReplaced] = useState<number>();
  const [lastOpened, setLastOpened] = useState(opened);
  const [lastTab, setLastTab] = useState(tab);
  if (lastOpened !== opened || lastTab !== tab) {
    setLastOpened(opened);
    setLastTab(tab);
    if (panel === 'find-all') {
      setQuery(lastQuery(editor));
      setOptions({ ...options, scope: 'workbook' });
      setSearched('all');
    } else if (lastTab !== tab) {
      setSearched(undefined);
    }
    setReplaced(undefined);
  }
  const lookIn = sources[tab];
  const running = searched !== undefined;
  const results = useMemo(
    () =>
      running ? scan({ workbook, sheets, sheet }, options, query, lookIn, version) : undefined,
    [workbook, sheets, sheet, version, options, query, lookIn, running],
  );
  const hits = results?.matches;
  const showAll = searched === 'all';
  const names = useMemo(
    () => (showAll ? namesOf({ workbook, sheets, sheet }, version) : []),
    [workbook, sheets, sheet, version, showAll],
  );
  const sheetNames = useMemo(() => new Map(sheets.map((s) => [s.id, s.name])), [sheets]);

  useLayoutEffect(() => {
    if (focusedOpening.current === opened) return;
    focusedOpening.current = opened;
    findInput.current?.focus();
    findInput.current?.select();
  }, [opened]);

  function clearResults() {
    setSearched(undefined);
    setReplaced(undefined);
  }

  function updateOptions(change: Partial<Options>) {
    setOptions({ ...options, ...change });
    clearResults();
  }

  function chooseScope(scope: Scope) {
    const name = sheetNames.get(sheet);
    const range =
      options.range === '' && scope === 'range' && name
        ? referenceText(name, editor.selection.last)
        : options.range;
    updateOptions({ scope, range });
  }

  function show(match: Match) {
    const focus = deepActiveElement();
    const control =
      focus instanceof HTMLElement && dialog.current?.contains(focus) ? focus : undefined;
    navigateTo(editor, { sheet: match.sheet, range: between(match, match) }, control);
  }

  function next(matches: Match[]) {
    const order = new Map(sheets.map((s, i) => [s.id, i]));
    const here = placeOf(order, { sheet, ...editor.selection.active });
    const places = matches.map((m) => placeOf(order, m));
    const match = matches[step(places, here, options.direction, options.order)];
    if (match !== undefined) show(match);
  }

  function find(all: boolean) {
    if (!query) return;
    findInput.current?.focus();
    findInput.current?.select();
    setReplaced(undefined);
    setSearched((current) => (all || current === 'all' ? 'all' : 'next'));
    if (!all) next(scan(editor, options, query, lookIn, version).matches);
  }

  function replace(all: boolean) {
    if (!query) return;
    findInput.current?.focus();
    findInput.current?.select();
    const { matcher, matches } = scan(editor, options, query, lookIn, version);
    setReplaced(undefined);
    setSearched((current) => current ?? 'next');
    if (!matcher || matches.length === 0) return;

    const { row, col } = editor.selection.active;
    const targets = all
      ? matches
      : matches.filter((m) => m.sheet === sheet && m.row === row && m.col === col);
    if (!all && targets.length === 0) {
      next(matches);
      return;
    }
    const ops = targets.flatMap((match): Op[] => {
      if (match.cell === undefined) return [];
      const input = matcher.replace(match.cell, replacement);
      return input === undefined || input === match.cell.input
        ? []
        : [{ type: 'setCell', sheet: match.sheet, row: match.row, col: match.col, input }];
    });

    if (!all) {
      if (ops.length > 0 && editor.apply(ops)) {
        setReplaced(1);
        next(scan(editor, options, query, lookIn, version).matches);
      } else {
        next(matches);
      }
    } else if (ops.length === 0) {
      setReplaced(0);
    } else if (editor.apply(ops)) {
      setReplaced(ops.length);
    }
  }

  function close() {
    closePanel(editor);
    editor.focusGrid();
  }

  const message =
    replaced !== undefined
      ? replaced > 0
        ? `Matches replaced (${replaced})`
        : NO_RESULTS
      : (results?.error ?? (query && hits?.length === 0 ? NO_RESULTS : ''));
  const success = replaced !== undefined && replaced > 0;
  const cannotReplace = lookIn === 'notes' || lookIn === 'comments';

  return (
    <dialog
      open
      ref={dialog}
      className="sheet-dialog find-dialog"
      aria-labelledby={`${ids}-title`}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="x-dialog-header">
        <h2 id={`${ids}-title`}>Find and Replace</h2>
        <button
          type="button"
          className="x-dialog-close sheet-tool"
          aria-label="Close"
          onClick={close}
        >
          <Icon icon="dismiss" />
        </button>
      </header>
      <div className="find-tabs" role="tablist" aria-label="Find and Replace">
        {(['find', 'replace'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            className="sheet-tool"
            role="tab"
            id={`${ids}-tab-${mode}`}
            aria-selected={tab === mode}
            aria-controls={`${ids}-tabpanel`}
            tabIndex={tab === mode ? 0 : -1}
            onClick={() => switchFindTab(editor, mode)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              const other = mode === 'find' ? 'replace' : 'find';
              switchFindTab(editor, other);
              byId(e.currentTarget, `${ids}-tab-${other}`)?.focus();
            }}
          >
            {mode === 'find' ? 'Find' : 'Replace'}
          </button>
        ))}
      </div>
      <div
        id={`${ids}-tabpanel`}
        role="tabpanel"
        aria-labelledby={`${ids}-tab-${tab}`}
        className="find-body"
      >
        <div className="find-query">
          <label className="find-field">
            <span>Find</span>
            <input
              ref={findInput}
              placeholder="Insert Text"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.currentTarget.value);
                rememberQuery(editor, e.currentTarget.value);
                clearResults();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (query) find(false);
                }
              }}
            />
          </label>
          <p className="find-hint">
            Wildcards can expand search. For example, "sm?th" finds "smith".{' '}
            <button
              type="button"
              className="sheet-tool find-learn-more"
              aria-expanded={showWildcardHelp}
              aria-controls={`${ids}-wildcard-help`}
              onClick={() => setShowWildcardHelp(!showWildcardHelp)}
            >
              Learn More
            </button>
          </p>
          <p className="find-hint" id={`${ids}-wildcard-help`} hidden={!showWildcardHelp}>
            Use ? for one character, * for any number of characters, and ~ before ?, *, or ~ to
            search for the character itself.
          </p>
        </div>
        {tab === 'replace' && (
          <label className="find-field">
            <span>Replace with</span>
            <input
              placeholder="Insert Text"
              spellCheck={false}
              value={replacement}
              onChange={(e) => {
                setReplacement(e.currentTarget.value);
                setReplaced(undefined);
              }}
            />
          </label>
        )}
        <details
          open={optionsOpen}
          onToggle={(e) => {
            const open = e.currentTarget.open;
            setOptionsOpen(open);
            if (open) expandedOf(editor).add(workbook);
            else expandedOf(editor).delete(workbook);
          }}
        >
          <summary>
            <Icon icon="chevron-down" size={15} />
            Search options
          </summary>
          <div className="find-options">
            <label>
              Within
              <Select
                value={options.scope}
                onChange={(e) => chooseScope(e.currentTarget.value as Scope)}
              >
                <option value="sheet">Sheet</option>
                <option value="workbook">Sheets</option>
                <option value="range">Specific range</option>
              </Select>
            </label>
            {options.scope === 'range' && (
              <label className="find-range">
                Range
                <input
                  value={options.range}
                  spellCheck={false}
                  onChange={(e) => updateOptions({ range: e.currentTarget.value })}
                />
              </label>
            )}
            <label>
              Direction
              <Select
                value={options.direction}
                onChange={(e) =>
                  updateOptions({ direction: e.currentTarget.value === '1' ? 1 : -1 })
                }
              >
                <option value="1">Down</option>
                <option value="-1">Up</option>
              </Select>
            </label>
            <label>
              Search by
              <Select
                value={options.order}
                onChange={(e) => updateOptions({ order: e.currentTarget.value as Order })}
              >
                <option value="rows">By Rows</option>
                <option value="columns">By Columns</option>
              </Select>
            </label>
            <label>
              Look in
              <Select
                value={lookIn}
                onChange={(e) => {
                  setSources({ ...sources, [tab]: e.currentTarget.value as LookIn });
                  clearResults();
                }}
              >
                <option value="formulas">Formulas</option>
                <option value="values">Values</option>
                <option value="notes">Notes</option>
                <option value="comments">Comments</option>
              </Select>
            </label>
            <div className="find-checks">
              {(
                [
                  ['matchCase', 'Match case'],
                  ['entireCell', 'Match entire cell contents'],
                  ['regex', 'Search using regular expressions'],
                ] as const
              ).map(([option, label]) => (
                <label key={option} className="replace-option">
                  <input
                    type="checkbox"
                    checked={options[option]}
                    onChange={(e) => updateOptions({ [option]: e.currentTarget.checked })}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </details>
        {message && (
          <p className="find-message" data-success={success || undefined} role="status">
            <Icon icon={success ? 'checkmark' : 'layout:info'} size={16} />
            {message}
          </p>
        )}
        {hits && hits.length > 0 && showAll && (
          <FindResults
            book={file?.bookName ?? 'Workbook'}
            sheets={sheetNames}
            matches={hits}
            names={names}
            show={show}
          />
        )}
        <div className="sheet-dialog-buttons find-buttons">
          <button type="button" className="primary" onClick={() => find(false)}>
            Find next
          </button>
          <button type="button" onClick={() => find(true)}>
            Find all
          </button>
          {tab === 'replace' && (
            <>
              <button type="button" disabled={cannotReplace} onClick={() => replace(false)}>
                Replace
              </button>
              <button type="button" disabled={cannotReplace} onClick={() => replace(true)}>
                Replace all
              </button>
            </>
          )}
        </div>
      </div>
      {hits && <FindHighlights matches={hits} sheet={sheet} />}
    </dialog>
  );
}
