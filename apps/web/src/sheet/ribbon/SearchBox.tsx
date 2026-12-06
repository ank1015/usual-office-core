// The top bar's search, as Excel's "Search for tools, help, and more": its Actions are every
// command (every tab's, the items of their menus, the File menu's, and those of Excel's tabs we
// leave out, `offRibbonCommands.tsx`), best match first (`commandSearch.ts`); Find in Workbook
// lists the cells that show what was typed, and goes to the one chosen. Empty, it lists the
// recent searches. Option+Q (Alt+Q) puts the keyboard in it; Escape gives it back to the cells.

import { type CellRef, toA1 } from '@usual-office/core/sheets';
import { memo, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { useEditor } from '../editor.tsx';
import { single } from '../gridSelection.ts';
import { openPanel, rememberQuery } from '../panels.ts';
import {
  type Action,
  type CellMatch,
  findCells,
  rankActions,
  withRecent,
} from './commandSearch.ts';
import { allCommands, type Command, setRibbonTab, setSearching } from './commands.ts';
import { Icon } from './Icon.tsx';
import { IS_MAC, searchableItems, shortcutText } from './menu.tsx';
import { useOffRibbonCommands } from './offRibbonCommands.tsx';

const MOST_ACTIONS = 8;
const MOST_CELLS = 5;
const RECENT_KEY = 'usual-office:recent-searches';

type Option =
  | { kind: 'action'; action: Action }
  | { kind: 'cell'; match: CellMatch }
  | { kind: 'all'; total: number }
  | { kind: 'recent'; text: string };

/** This person's last searches, newest first: a convenience, so storage failing loses nothing. */
function readRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function remember(text: string) {
  if (text.trim() === '') return;
  const next = withRecent(readRecent(), text);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not kept: the next search is offered without it.
  }
}

/** Every command as the search lists it: a button itself, and each item of its menu. */
function actionsOf(commands: Command[], run: (command: Command, does?: () => void) => void) {
  const actions: Action[] = [];
  for (const command of commands) {
    const does = command.run ?? command.open;
    if (!command.menuOnly && (does !== undefined || command.disabled))
      actions.push({
        key: `${command.tab}|${command.label}`,
        label: command.label,
        where: command.tab,
        icon: command.icon,
        shortcut: command.shortcut,
        keywords: command.keywords,
        disabled: command.disabled,
        depth: 0,
        run: () => run(command, does),
      });
    if (command.entries === undefined) continue;
    const under = command.menuOnly ? [command.tab] : [command.tab, command.label];
    for (const { entry, path, disabled } of searchableItems(
      command.entries(),
      [],
      command.disabled,
    )) {
      actions.push({
        key: [...under, ...path, entry.label].join('|'),
        label: entry.label,
        where: [...under, ...path].join(' › '),
        icon: entry.icon ?? command.icon,
        shortcut: entry.shortcut,
        keywords: entry.keywords,
        disabled,
        depth: path.length + (command.menuOnly ? 0 : 1),
        run: () => run(command, entry.run),
      });
    }
  }
  return actions;
}

/** A cell's text with what matched in bold, cut around the match when long. */
function Highlighted({ match }: { match: CellMatch }) {
  const { text, start, length } = match;
  const from = Math.max(0, start - 20);
  return (
    <>
      {from > 0 ? '…' : ''}
      {text.slice(from, start)}
      <mark>{text.slice(start, start + length)}</mark>
      {text.slice(start + length, start + length + 60)}
      {text.length > start + length + 60 ? '…' : ''}
    </>
  );
}

export const SearchBox = memo(function SearchBox() {
  const editor = useEditor();
  useOffRibbonCommands();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  // A cell on another sheet is gone to once that sheet's grid is there.
  const pending = useRef<CellRef & { sheet: string }>(undefined);

  useEffect(() => {
    // Captured, before the cells take Option+Q as typing (on a Mac it types œ).
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyQ') return;
      e.preventDefault();
      e.stopPropagation();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Before the results are read from the commands: the tabs not shown draw theirs afresh.
  useLayoutEffect(() => {
    setSearching(open);
  }, [open]);
  useEffect(() => () => setSearching(false), []);

  useEffect(() => {
    const cell = pending.current;
    if (cell === undefined || cell.sheet !== editor.sheet) return;
    pending.current = undefined;
    editor.goToCell.current?.(cell);
  }, [editor.sheet, editor.goToCell]);

  function leave() {
    setQuery('');
    setOpen(false);
    editor.focusGrid();
  }

  function runCommand(command: Command, does?: () => void) {
    remember(query);
    leave();
    // On its tab, shown, so that what it opens is under its button.
    if (!command.offRibbon) flushSync(() => setRibbonTab({ tab: command.tab, collapsed: false }));
    does?.();
  }

  function goTo(match: CellMatch) {
    remember(query);
    leave();
    if (match.sheet === editor.sheet) {
      editor.goToCell.current?.(match);
      return;
    }
    pending.current = match;
    editor.openSheet(match.sheet);
    editor.setSelection(single(match));
  }

  // The commands and the cells are read again on each render: they change as the editor does.
  const options: Option[] = [];
  const recent = open && query.trim() === '' ? readRecent() : [];
  let cells: { matches: CellMatch[]; total: number } = { matches: [], total: 0 };
  if (open && query.trim() !== '') {
    const actions = rankActions(query, actionsOf(allCommands(), runCommand), MOST_ACTIONS);
    options.push(...actions.map((action): Option => ({ kind: 'action', action })));
    const { workbook } = editor;
    cells = findCells(
      editor.sheets
        .filter((s) => !s.hidden)
        .map((s) => ({ id: s.id, name: s.name, cells: () => workbook.cells(s.id) })),
      query,
      MOST_CELLS,
    );
    options.push(...cells.matches.map((match): Option => ({ kind: 'cell', match })));
    if (cells.total > 0) options.push({ kind: 'all', total: cells.total });
  } else {
    options.push(...recent.map((text): Option => ({ kind: 'recent', text })));
  }
  const active = options.length === 0 ? undefined : Math.min(at, options.length - 1);
  const shown = open && (options.length > 0 || query.trim() !== '');

  function choose(option: Option) {
    switch (option.kind) {
      case 'action':
        if (!option.action.disabled) option.action.run();
        return;
      case 'cell':
        return goTo(option.match);
      case 'all':
        remember(query);
        rememberQuery(query.trim());
        leave();
        return openPanel('find-all');
      case 'recent':
        setQuery(option.text);
        setAt(0);
        input.current?.focus();
    }
  }

  function row(option: Option, i: number, label: string, children: ReactNode) {
    return (
      <div
        key={i}
        id={`${id}-${i}`}
        role="option"
        aria-selected={i === active}
        aria-label={label}
        aria-disabled={option.kind === 'action' && option.action.disabled ? true : undefined}
        className="x-search-result"
        data-kind={option.kind}
        onPointerDown={(e) => e.preventDefault()}
        onPointerEnter={() => setAt(i)}
        onClick={() => choose(option)}
      >
        {children}
      </div>
    );
  }

  function view(option: Option, i: number) {
    switch (option.kind) {
      case 'action': {
        const { action } = option;
        return row(
          option,
          i,
          action.label,
          <>
            <span className="x-menu-icon">
              {action.icon === undefined ? null : <Icon icon={action.icon} />}
            </span>
            <span className="x-menu-text">{action.label}</span>
            <span className="x-search-where">
              {action.shortcut === undefined
                ? action.where
                : `${shortcutText(action.shortcut)} · ${action.where}`}
            </span>
          </>,
        );
      }
      case 'cell': {
        const { match } = option;
        const address = toA1(match.row, match.col);
        return row(
          option,
          i,
          `${match.sheetName} ${address}: ${match.text}`,
          <>
            <span className="x-menu-icon">
              <Icon icon="file:cell" />
            </span>
            <span className="x-search-cell">
              <Highlighted match={match} />
            </span>
            <span className="x-search-where">
              {match.sheetName} · {address}
            </span>
          </>,
        );
      }
      case 'all':
        return row(
          option,
          i,
          'See all results',
          <>
            <span className="x-menu-icon">
              <Icon icon="file:see-all" />
            </span>
            <span className="x-menu-text">See all results</span>
            <span className="x-search-where">
              {option.total >= 1000 ? '1000+' : option.total}{' '}
              {option.total === 1 ? 'cell' : 'cells'}
            </span>
          </>,
        );
      case 'recent':
        return row(
          option,
          i,
          option.text,
          <>
            <span className="x-menu-icon">
              <Icon icon="file:recent" />
            </span>
            <span className="x-menu-text">{option.text}</span>
          </>,
        );
    }
  }

  /** The options of one kind, under their heading. */
  function section(name: string, kinds: Option['kind'][]) {
    const inSection = options
      .map((option, i) => ({ option, i }))
      .filter(({ option }) => kinds.includes(option.kind));
    if (inSection.length === 0) return null;
    return (
      <div role="group" aria-label={name}>
        <div className="x-menu-heading" role="presentation">
          {name}
        </div>
        {inSection.map(({ option, i }) => view(option, i))}
      </div>
    );
  }

  return (
    <div className="x-search" role="search" aria-label="Search" data-open={shown || undefined}>
      <Icon icon="search" size={16} />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search for tools, help, and more"
        data-sheet-key-tip="Q"
        aria-expanded={shown}
        aria-controls={`${id}-results`}
        aria-autocomplete="list"
        aria-activedescendant={shown && active !== undefined ? `${id}-${active}` : undefined}
        placeholder={`Search for tools, help, and more (${IS_MAC ? 'Option' : 'Alt'} + Q)`}
        value={query}
        onFocus={() => {
          setAt(0);
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            leave();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = options.length;
            if (n > 0) setAt((i) => (Math.min(i, n - 1) + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const option = active === undefined ? undefined : options[active];
            if (option !== undefined) choose(option);
          }
        }}
      />
      {shown ? (
        <div
          className="x-search-results"
          id={`${id}-results`}
          role="listbox"
          aria-label="Search results"
        >
          {section('Recent searches', ['recent'])}
          {section('Actions', ['action'])}
          {section('Find in Workbook', ['cell', 'all'])}
          {options.length === 0 ? (
            <div className="x-search-none" role="presentation">
              No results for “{query.trim()}”
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
