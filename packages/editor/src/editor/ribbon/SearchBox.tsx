import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { isEventFor, preferencesOf, useEditorInstance } from '../../host.tsx';
import { definePreference, type Preferences } from '../../preferences.ts';
import { useEditorFocus } from '../editorFocus.ts';
import { useFinding } from '../../doc/findState.ts';
import { useBuiltIn } from '../../extensions/registry.ts';
import { type Action, rankActions, type Vocabulary, withRecent, WORD } from './commandSearch.ts';
import { allCommands, type Command, setRibbonTab } from './commands.ts';
import { Icon } from './Icon.tsx';
import { chordWords } from '../shortcuts.ts';
import { type Keymap, keymapBlocks, useKeymap } from '../../keymap/keymap.ts';
import { searchableItems, shortcutText } from './menu.tsx';

const MOST_ACTIONS = 8;

export type SearchExtraOption = {
  kind: string;
  label: string;
  content: ReactNode;
  run: () => void;
};

type Option =
  | { kind: 'action'; action: Action }
  | { kind: 'recent'; text: string }
  | { kind: 'extra'; extra: SearchExtraOption };

// The searches last made: one of the host's preferences.
const RECENT = definePreference<readonly string[]>('recent-searches', (kept) =>
  Array.isArray(kept) ? kept.filter((s): s is string => typeof s === 'string') : [],
);

export function rememberSearch(text: string, preferences: Preferences = preferencesOf()) {
  if (text.trim() === '') return;
  RECENT.set(preferences, withRecent(RECENT.get(preferences), text));
}

function actionsOf(
  commands: Command[],
  run: (command: Command, does?: () => void) => void,
  includeDisabled: boolean,
) {
  const actions: Action[] = [];
  for (const command of commands) {
    const does = command.run ?? command.open;
    if (
      !command.menuOnly &&
      (includeDisabled
        ? does !== undefined || command.disabled
        : !command.disabled && does !== undefined)
    )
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
      includeDisabled,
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

export function CommandSearchBox({
  placeholder,
  keyTip,
  includeDisabled = false,
  altQ = false,
  onOpenChange,
  extraHeading,
  extraOptions,
  vocabulary = WORD,
}: {
  placeholder: string;
  keyTip?: string | undefined;
  includeDisabled?: boolean;
  altQ?: boolean;
  onOpenChange?: (open: boolean) => void;
  extraHeading: string;
  extraOptions: (query: string, leave: () => void) => SearchExtraOption[];
  vocabulary?: Vocabulary;
}) {
  const focus = useEditorFocus();
  const editor = useEditorInstance();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);

  useEffect(() => {
    if (!altQ) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyQ' || !isEventFor(editor, e))
        return;
      // Unless the host's keymap gave the keys or the command elsewhere.
      if (keymapBlocks(e, SEARCH)) return;
      e.preventDefault();
      e.stopPropagation();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [altQ, editor]);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  function leave() {
    setQuery('');
    setOpenState(false);
    focus();
  }

  function runCommand(command: Command, does?: () => void) {
    rememberSearch(query, preferencesOf(editor));
    leave();
    if (!command.offRibbon)
      flushSync(() => setRibbonTab({ tab: command.tab, collapsed: false }, editor));
    does?.();
  }

  const options: Option[] = [];
  const recent = open && query.trim() === '' ? RECENT.get(preferencesOf(editor)) : [];
  if (open && query.trim() !== '') {
    const actions = rankActions(
      query,
      actionsOf(allCommands(editor), runCommand, includeDisabled),
      MOST_ACTIONS,
      vocabulary,
    );
    options.push(...actions.map((action): Option => ({ kind: 'action', action })));
    options.push(...extraOptions(query, leave).map((extra): Option => ({ kind: 'extra', extra })));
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
      case 'extra':
        return option.extra.run();
      case 'recent':
        setQuery(option.text);
        setAt(0);
        input.current?.focus();
    }
  }

  function row(
    option: Option,
    i: number,
    label: string,
    kind: string,
    children: ReactNode,
    disabled?: boolean,
  ) {
    return (
      <div
        key={i}
        id={`${id}-${i}`}
        role="option"
        aria-selected={i === active}
        aria-label={label}
        aria-disabled={disabled ? true : undefined}
        className="x-search-result"
        data-kind={kind}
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
          'action',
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
          action.disabled,
        );
      }
      case 'extra':
        return row(option, i, option.extra.label, option.extra.kind, option.extra.content);
      case 'recent':
        return row(
          option,
          i,
          option.text,
          'recent',
          <>
            <span className="x-menu-icon">
              <Icon icon="file:recent" />
            </span>
            <span className="x-menu-text">{option.text}</span>
          </>,
        );
    }
  }

  function section(name: string, kind: Option['kind']) {
    const inSection = options
      .map((option, i) => ({ option, i }))
      .filter(({ option }) => option.kind === kind);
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
        data-sheet-key-tip={keyTip}
        aria-expanded={shown}
        aria-controls={`${id}-results`}
        aria-autocomplete="list"
        aria-activedescendant={shown && active !== undefined ? `${id}-${active}` : undefined}
        placeholder={placeholder}
        value={query}
        onFocus={() => {
          setAt(0);
          setOpenState(true);
        }}
        onBlur={() => setOpenState(false)}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setAt(0);
          setOpenState(true);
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
          {section('Recent searches', 'recent')}
          {section('Actions', 'action')}
          {section(extraHeading, 'extra')}
          {options.length === 0 ? (
            <div className="x-search-none" role="presentation">
              No results for “{query.trim()}”
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The search box's command, and its placeholder with its keys now (`Option + Q`). */
export const SEARCH = 'file.search';
export function searchPlaceholder(keymap: Keymap): string {
  const keys = keymap.shortcutOf(SEARCH, ['Alt+Q']);
  return `Search for tools, help, and more${keys ? ` (${chordWords(keys)})` : ''}`;
}

export function SearchBox() {
  const finding = useFinding();
  const keymap = useKeymap();
  // Finding in the document is the built-in Find's (extensions/builtIns.ts); tools stay.
  const searching = useBuiltIn('usual-office.find');
  return (
    <CommandSearchBox
      placeholder={searchPlaceholder(keymap)}
      extraHeading="Find in document"
      extraOptions={(query, leave) =>
        !searching
          ? []
          : [
              {
                kind: 'all',
                label: 'Find in document',
                content: <span>Find “{query}” in this document</span>,
                run: () => {
                  rememberSearch(query);
                  leave();
                  finding.openPane();
                  finding.set({ query: query.trim() });
                },
              },
            ]
      }
    />
  );
}
