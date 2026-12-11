// Help › Keyboard Shortcuts (DOCS-HELP-001), as Word's: the shortcuts' groups listed at the left,
// a search box over them, and each shortcut's keys drawn in key caps, its other chords after "or".
// Searching looks through every group.

import { useId, useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { EditorInstance } from '../../host.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { chordKeys, documentKeyCommands } from '../../editor/shortcuts.ts';
import { extensionsOf } from '../../extensions/registry.ts';
import { physicalChord } from '../../keymap/chords.ts';
import { keymapOf } from '../../keymap/keymap.ts';
import { byId } from '../../shadow.ts';

export type Row = { id: string; label: string; group: string; chords: string[][] };

/** Chords as key caps. */
const caps = (keys: readonly string[]) => keys.map((chord) => chordKeys(physicalChord(chord)));

/**
 * Every shortcut that has keys now in the editor, by its group: the kind's own (a document's
 * when it lists none), with the keys the host's keymap gives, then the commands the host and the
 * extensions gave keys to.
 */
export function keymapRows(editor: EditorInstance): Row[] {
  const keymap = keymapOf(editor);
  const own = keymap.builtIns();
  const listed = own.length > 0 ? own : documentKeyCommands();
  const rows = listed.flatMap((command) => {
    const chords = caps(keymap.rules().keysOf(command.id, command.keys));
    return chords.length === 0
      ? []
      : [{ id: command.id, label: command.label, group: command.group, chords }];
  });
  const known = new Set(listed.map((command) => command.id));
  const commands = extensionsOf(editor).commands.list();
  for (const id of keymap.rules().commands()) {
    if (known.has(id)) continue;
    const info = commands.find((command) => command.id === id);
    const chords = caps(keymap.rules().keysOf(id));
    if (chords.length === 0) continue;
    rows.push({
      id,
      label: info?.label ?? id,
      group: info?.extension !== undefined ? 'Extensions' : (info?.tab ?? 'Other'),
      chords,
    });
  }
  return rows;
}

function Keys({ chords }: { chords: string[][] }) {
  return (
    <dd>
      {chords.map((keys, i) => (
        <span key={i} className="doc-help-chord">
          {i > 0 ? <span className="doc-help-or">or</span> : null}
          {keys.map((key, k) => (
            <span key={k}>
              {k > 0 ? <span className="doc-help-plus">+</span> : null}
              <kbd>{key}</kbd>
            </span>
          ))}
        </span>
      ))}
    </dd>
  );
}

function List({ shown }: { shown: Row[] }) {
  return (
    <dl className="doc-help-shortcuts">
      {shown.map((row) => (
        <div key={row.id}>
          <dt>{row.label}</dt>
          <Keys chords={row.chords} />
        </div>
      ))}
    </dl>
  );
}

export function KeyboardShortcuts({
  close,
  source,
}: {
  close: () => void;
  /** The shortcuts listed: the editor's keymap's, or a canvas's commands (CANVAS-STAGE-033). */
  source: () => Row[];
}) {
  const all = source();
  const groups = [...new Set(all.map((r) => r.group))].toSorted((a, b) => a.localeCompare(b));
  const [group, setGroup] = useState(groups[0] ?? '');
  const [query, setQuery] = useState('');
  const id = useId();
  const words = query.trim().toLowerCase();
  const found = all.filter((r) =>
    (r.label + ' ' + r.group + ' ' + r.chords.flat().join(' ')).toLowerCase().includes(words),
  );
  return (
    <RibbonDialog
      title="Keyboard Shortcuts"
      shortcutLabel="Keyboard Shortcuts"
      className="doc-help-dialog"
      close={close}
    >
      <div className="doc-help-body">
        <div
          className="doc-help-groups"
          role="tablist"
          aria-label="Shortcut groups"
          aria-orientation="vertical"
        >
          {groups.map((name, at) => (
            <button
              key={name}
              id={`${id}-${at}`}
              type="button"
              role="tab"
              aria-selected={words === '' && name === group}
              aria-controls={`${id}-list`}
              tabIndex={name === group ? 0 : -1}
              onClick={() => {
                setQuery('');
                setGroup(name);
              }}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                if (step === 0) return;
                e.preventDefault();
                const next = (at + step + groups.length) % groups.length;
                setQuery('');
                setGroup(groups[next] ?? name);
                byId(e.currentTarget, `${id}-${next}`)?.focus();
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="doc-help-main">
          <label className="doc-help-search">
            <Icon icon="search" size={16} />
            <input
              type="text"
              aria-label="Search shortcuts"
              placeholder="Search Shortcuts"
              data-dialog-initial
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div
            id={`${id}-list`}
            className="doc-help-list"
            role="tabpanel"
            aria-label={words === '' ? group : 'Search results'}
          >
            {words === '' ? (
              <List shown={all.filter((r) => r.group === group)} />
            ) : found.length === 0 ? (
              <p className="doc-help-empty">No matching shortcuts</p>
            ) : (
              <List shown={found} />
            )}
          </div>
        </div>
      </div>
    </RibbonDialog>
  );
}

export function openKeyboardShortcuts(
  editor: EditorInstance,
  source: () => Row[] = () => keymapRows(editor),
) {
  openDialog((close) => <KeyboardShortcuts close={close} source={source} />, editor);
}
