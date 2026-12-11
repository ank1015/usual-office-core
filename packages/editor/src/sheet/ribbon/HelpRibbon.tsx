import { useId, useState } from 'react';

import { Icon as WorkbookIcon } from '../../editor/ribbon/Icon.tsx';
import { useEditor } from '../editor.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { Button, Group, Icon, RibbonTab, shortcutText } from '../../editor/ribbon/controls.tsx';
import { openInsertFunction } from './formulas/InsertFunction.tsx';
import { Select } from './Select.tsx';
import { openDialog, openPane } from './hosts.tsx';
import { RibbonDialog } from './RibbonDialog.tsx';
import { type InScope, useSheetScope } from '../scope.ts';

const categories = ['General', 'Navigation', 'Editing', 'Formatting', 'Data and review'] as const;
type Category = (typeof categories)[number];

type KeyEntry = { name: string; keys: string; category: Category; override?: boolean };

const keys: KeyEntry[] = [
  { name: 'Open shortcuts dialog', keys: 'mod+/', category: 'General' },
  { name: 'Search for tools', keys: 'alt+q', category: 'General' },
  { name: 'Find in workbook', keys: 'mod+f', category: 'General', override: true },
  { name: 'Find and replace', keys: 'mod+h', category: 'General', override: true },
  { name: 'Move one cell', keys: '↑ / ↓ / ← / →', category: 'Navigation' },
  { name: 'Go to the first cell', keys: 'mod+home', category: 'Navigation' },
  { name: 'Extend the selection by one cell', keys: 'shift+arrow keys', category: 'Navigation' },
  { name: 'Edit the active cell', keys: 'f2', category: 'Editing' },
  { name: 'Cut', keys: 'mod+x', category: 'Editing' },
  { name: 'Copy', keys: 'mod+c', category: 'Editing' },
  { name: 'Paste', keys: 'mod+v', category: 'Editing' },
  { name: 'Paste values only', keys: 'mod+shift+v', category: 'Editing' },
  { name: 'Undo', keys: 'mod+z', category: 'Editing' },
  { name: 'Redo', keys: 'mod+shift+z', category: 'Editing' },
  { name: 'Insert a link', keys: 'mod+k', category: 'Editing', override: true },
  { name: 'Fill down', keys: 'mod+d', category: 'Editing', override: true },
  { name: 'Fill right', keys: 'mod+r', category: 'Editing', override: true },
  { name: 'Bold', keys: 'mod+b', category: 'Formatting' },
  { name: 'Italic', keys: 'mod+i', category: 'Formatting' },
  { name: 'Underline', keys: 'mod+u', category: 'Formatting' },
  { name: 'Format Cells', keys: 'mod+1', category: 'Formatting', override: true },
  { name: 'Clear formatting', keys: 'mod+\\', category: 'Formatting' },
  { name: 'Create or remove a filter', keys: 'mod+shift+l', category: 'Data and review' },
  { name: 'Open the column filter', keys: 'mod+alt+r', category: 'Data and review' },
  { name: 'Open a validation list', keys: 'alt+arrowdown', category: 'Data and review' },
  { name: 'Flash Fill', keys: 'mod+e', category: 'Data and review' },
  { name: 'Insert Function', keys: 'shift+f3', category: 'Data and review' },
  { name: 'New Comment', keys: 'mod+alt+m', category: 'Data and review' },
];

export function openKeyboardShortcuts(scope: InScope) {
  openDialog(scope, (close) => <KeyboardShortcuts close={close} />);
}

export const helpShortcuts: Shortcut[] = [
  { keys: 'mod+/', whileEditing: true, run: openKeyboardShortcuts },
];

function KeyboardShortcuts({ close }: { close: () => void }) {
  const { focusGrid } = useEditor();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All shortcuts');
  const [overrides, setOverrides] = useState(false);
  const id = useId();
  const needle = query.trim().toLowerCase();
  const shown = keys.filter(
    ({ category: group, name, keys: chord, override }) =>
      (category === 'All shortcuts' || group === category) &&
      (!overrides || override) &&
      `${name} ${shortcutText(chord)} ${chord}`.toLowerCase().includes(needle),
  );
  return (
    <RibbonDialog title="Keyboard Shortcuts" close={close} className="sheet-keyboard-dialog">
      <div className="sheet-keyboard-search">
        <Icon icon="search" size={16} />
        <input
          type="search"
          aria-label="Search keyboard shortcuts"
          placeholder="Search keyboard shortcuts"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            close();
            focusGrid();
          }}
        />
      </div>
      <div className="sheet-keyboard-filters">
        <Select
          aria-label="Shortcut category"
          value={category}
          onChange={(event) => setCategory(event.currentTarget.value)}
        >
          {['All shortcuts', ...categories].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </Select>
        <label className="x-check">
          <input
            type="checkbox"
            checked={overrides}
            onChange={(event) => setOverrides(event.currentTarget.checked)}
          />
          Show Overrides
        </label>
      </div>
      <div className="sheet-keyboard-list" aria-describedby={id} tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col">Shortcut</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ name, keys: chord }) => (
              <tr key={name}>
                <td>{name}</td>
                <td>
                  <kbd>{shortcutText(chord)}</kbd>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p>No shortcuts found.</p>}
      </div>
      <p id={id} className="sheet-keyboard-note">
        Some shortcuts are reserved by your browser and may be unavailable.
      </p>
    </RibbonDialog>
  );
}

function openHelp(scope: InScope) {
  openPane(scope, {
    id: 'sheet-help',
    title: 'Help',
    render: () => (
      <div className="sheet-help-pane">
        <Button
          label="Keyboard Shortcuts"
          icon={<WorkbookIcon icon="doc:keyboard" />}
          text
          onClick={() => openKeyboardShortcuts(scope)}
        />
        <Button
          label="Function List"
          icon="formulas:insert-function"
          text
          onClick={() => openInsertFunction(scope)}
        />
      </div>
    ),
  });
}

function openWhatsNew(scope: InScope) {
  openPane(scope, {
    id: 'sheet-whats-new',
    title: "What's New",
    render: () => (
      <div className="sheet-help-pane">
        <h3>Spreadsheet editing</h3>
        <ul>
          <li>
            Cell and header menus include a formatting toolbar and commands for the selection.
          </li>
          <li>The Data tab puts filter and outline commands on the ribbon.</li>
          <li>Command search includes submenu actions and their locations.</li>
        </ul>
      </div>
    ),
  });
}

function openAbout(scope: InScope) {
  openDialog(scope, (close) => (
    <RibbonDialog title="About Usual Office" close={close}>
      <p>Edit workbooks on this device with Usual Office.</p>
    </RibbonDialog>
  ));
}

export function HelpRibbon() {
  const scope = useSheetScope();
  return (
    <RibbonTab label="Help tools">
      <Group name="Help">
        <Button label="Help" icon="layout:info" text onClick={() => openHelp(scope)} />
        <Button
          label="Keyboard Shortcuts"
          icon={<WorkbookIcon icon="doc:keyboard" />}
          text
          shortcut="mod+/"
          onClick={() => openKeyboardShortcuts(scope)}
        />
        <Button
          label="Function List"
          icon="formulas:insert-function"
          text
          onClick={() => openInsertFunction(scope)}
        />
      </Group>
      <Group name="What's New">
        <Button
          label="What's New"
          icon={<WorkbookIcon icon="doc:whats-new" />}
          text
          onClick={() => openWhatsNew(scope)}
        />
        <Button label="About" icon="layout:info" text onClick={() => openAbout(scope)} />
      </Group>
    </RibbonTab>
  );
}
