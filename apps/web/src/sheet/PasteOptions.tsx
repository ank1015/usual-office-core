import { useSyncExternalStore } from 'react';

import { canPaste, lastPasteOf, snapshot, subscribe } from './clipboard.ts';
import { useEditor } from './editor.tsx';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from './gridGeometry.ts';
import { pasteCommand, pasteSpecialCommands } from './pasteCommands.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../editor/ribbon/menu.tsx';
import type { useGridViewport } from './useGridViewport.ts';

const BUTTON_WIDTH = 72;
const BUTTON_HEIGHT = 28;

export function PasteOptions({
  rows,
  cols,
  view,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
}) {
  const editor = useEditor();
  const last = lastPasteOf(useSyncExternalStore(subscribe, snapshot), editor);
  const menu = useDropdown();
  if (!last) return null;

  const { x, y } = view;
  const { area } = last;
  const right = ROW_HEADER + cols.offset(area.endCol + 1) - x.logical;
  const bottom = COLUMN_HEADER + rows.offset(area.endRow + 1) - y.logical;
  if (right < ROW_HEADER || bottom < COLUMN_HEADER || right > x.size || bottom > y.size)
    return null;

  const entries = [pasteCommand, ...pasteSpecialCommands].map(({ mode, ...command }) => ({
    ...command,
    disabled: !canPaste(editor, mode, last.copied),
    run: () => last.replace(editor, mode),
  }));

  return (
    <div className="paste-options-layer" onPointerDown={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="paste-options"
        aria-label="Paste Options"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        style={{
          left: x.native + Math.min(right + 3, x.size - BUTTON_WIDTH - 3),
          top: y.native + Math.min(bottom + 3, y.size - BUTTON_HEIGHT - 3),
          width: BUTTON_WIDTH,
          height: BUTTON_HEIGHT,
        }}
        onClick={(event) => menu.toggle(event.currentTarget)}
      >
        <Icon icon="paste" size={16} />
        Ctrl
        <Icon icon="chevron-down" size={10} />
      </button>
      <Dropdown state={menu} label="Paste Options">
        {() => (
          <MenuEntries
            entries={[
              ...entries.slice(0, 1),
              { type: 'divider' },
              { type: 'heading', label: 'Paste Special' },
              ...entries.slice(1),
              { type: 'divider' },
              { label: 'Split Text to Columns', icon: 'data:text-to-columns', disabled: true },
            ]}
          />
        )}
      </Dropdown>
    </div>
  );
}
