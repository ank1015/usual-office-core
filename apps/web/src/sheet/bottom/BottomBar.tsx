// The sheet bar (‹ › to scroll the tabs, ☰ all sheets, the tabs, + add a sheet), the
// workbook's, and under it the open tab's status bar (decision 0020).

import { type ComponentType, useRef, useState } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../ribbon/menu.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { AllSheets } from './AllSheets.tsx';
import { DeleteSheetDialog } from './DeleteSheetDialog.tsx';
import { SheetTabs } from './SheetTabs.tsx';

/** Opens the shown sheet after the open one (before it, with `step` −1), if there is one. */
function stepSheet(editor: Editor, step: 1 | -1) {
  const shown = editor.sheets.filter((s) => !s.hidden);
  const next = shown[shown.findIndex((s) => s.id === editor.sheet) + step];
  if (next !== undefined) editor.openSheet(next.id);
}

export const bottomShortcuts: Shortcut[] = [
  { keys: ['alt+arrowdown', 'mod+shift+pagedown'], run: (editor) => stepSheet(editor, 1) },
  { keys: ['alt+arrowup', 'mod+shift+pageup'], run: (editor) => stepSheet(editor, -1) },
];

export function BottomBar({ status: Status }: { status: ComponentType }) {
  const editor = useEditor();
  const { workbook, error } = editor;
  const [deleting, setDeleting] = useState<string>();
  const adding = useDropdown();
  const openAfterRename = useRef(false);

  const visible = editor.sheets.filter((sheet) => !sheet.hidden);
  const active = visible.findIndex((sheet) => sheet.id === editor.sheet);
  /** `<base><N>`, with the smallest N no tab's name has (compared without case). */
  function nextName(base: string) {
    const names = new Set(workbook.sheets().map(({ name }) => name.toLowerCase()));
    let n = 1;
    while (names.has(`${base.toLowerCase()}${n}`)) n++;
    return `${base}${n}`;
  }

  function addSheet() {
    editor.apply({ type: 'addSheet', id: crypto.randomUUID(), name: nextName('Sheet') });
  }

  function addPage() {
    editor.apply({
      type: 'addTab',
      id: crypto.randomUUID(),
      name: nextName('Page'),
      kind: 'html',
    });
  }

  function addDocument() {
    editor.apply({
      type: 'addTab',
      id: crypto.randomUUID(),
      name: nextName('Document'),
      kind: 'doc',
    });
  }

  return (
    <footer className="sheet-footer">
      <div className="sheet-bottom x-sheet-bar">
        <button
          type="button"
          className="x-bar-button sheet-step"
          aria-label="Previous sheet"
          data-tip="Previous sheet"
          disabled={active <= 0}
          onClick={() => stepSheet(editor, -1)}
        >
          <Icon icon="chevron-left" size={16} />
        </button>
        <button
          type="button"
          className="x-bar-button sheet-step"
          aria-label="Next sheet"
          data-tip="Next sheet"
          disabled={active >= visible.length - 1}
          onClick={() => stepSheet(editor, 1)}
        >
          <Icon icon="chevron-right" size={16} />
        </button>
        <AllSheets />
        <SheetTabs onDelete={setDeleting} />
        {/* The menu opens on the click: a popover opened on the press closes as the press is let
            go, outside it. A rename under way finishes on the press, and its box leaving moves
            this button, away from where the press is let go: the menu then opens just after. */}
        <button
          type="button"
          className="x-bar-button"
          aria-label="Add"
          aria-haspopup="menu"
          aria-expanded={adding.open}
          data-tip="Add a sheet, an HTML artifact or a document"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const renaming = document.activeElement;
            if (!(renaming instanceof HTMLInputElement)) return;
            renaming.blur();
            const button = e.currentTarget;
            openAfterRename.current = true;
            window.addEventListener(
              'pointerup',
              () =>
                setTimeout(() => {
                  openAfterRename.current = false;
                  adding.show(button);
                }),
              { once: true },
            );
          }}
          onClick={(e) => {
            if (!openAfterRename.current) adding.toggle(e.currentTarget);
          }}
        >
          <Icon icon="add" size={16} />
        </button>
        <Dropdown state={adding} label="Add">
          {() => (
            <MenuEntries
              entries={[
                { label: 'Sheet', icon: 'page:sheet', run: addSheet },
                { label: 'HTML artifact', icon: 'page:page', run: addPage },
                { label: 'Document', icon: 'page:doc', run: addDocument },
              ]}
            />
          )}
        </Dropdown>
      </div>
      <Status />
      {deleting === undefined ? null : (
        <DeleteSheetDialog sheet={deleting} onClosed={() => setDeleting(undefined)} />
      )}
      {/* A site refused is said in Allowed Sites, where it was typed. */}
      {error === undefined || error.operation === 'allowDomain' ? null : (
        <p role="alert" className="error sheet-error">
          {error.message}
        </p>
      )}
    </footer>
  );
}
