// The formula bar's parts: the Name box's ⌄ (the names defined in the workbook; choosing one
// selects its range), and the expanded bar's bottom edge, dragged to show more lines or fewer.

import { useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { openNameManager } from './formulas/NameManager.tsx';
import { goToRange, rangeOf, reachableNames } from './home/menus.tsx';
import { Icon } from './Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from './menu.tsx';

export function NameBoxList() {
  const editor = useEditor();
  const state = useDropdown();
  return (
    <>
      <button
        type="button"
        className="x-name-box-arrow"
        aria-label="Named ranges"
        aria-haspopup="menu"
        aria-expanded={state.open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const box = e.currentTarget.parentElement;
          if (box !== null) state.toggle(box);
        }}
      >
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown state={state} label="Named ranges" className="x-name-box-menu">
        {() => {
          const names = reachableNames(editor);
          return (
            <>
              {names.length === 0 ? (
                <div className="x-name-box-empty" aria-label="No named ranges">
                  Create a named range by selecting the range and submitting the name in the Name
                  Box.
                </div>
              ) : null}
              <MenuEntries
                entries={[
                  ...names.map((n) => ({
                    label: n.name,
                    note: n.refersTo,
                    run: () => {
                      const range = rangeOf(editor, n.name);
                      if (range !== undefined) goToRange(editor, range);
                    },
                  })),
                  ...(names.length > 0 ? [{ type: 'divider' } as const] : []),
                  { label: 'Manage…', shortcut: 'mod+f3', run: () => openNameManager() },
                ]}
              />
            </>
          );
        }}
      </Dropdown>
    </>
  );
}

/** The lines the expanded formula bar shows at first, as Excel's; and at most. */
export const BAR_LINES = 3;
const MOST_LINES = 20;
/** A line of the bar's text, and the space around its lines. */
const LINE = 20;
const AROUND = 6;

/** The expanded bar's height for its lines. */
export const barHeight = (lines: number) => lines * LINE + AROUND;

/** The expanded bar's bottom edge: dragging it shows more lines or fewer, a whole line at a time. */
export function BarResize({ lines, onLines }: { lines: number; onLines: (lines: number) => void }) {
  const start = useRef<{ y: number; lines: number }>(undefined);
  const set = (n: number) => onLines(Math.max(1, Math.min(MOST_LINES, n)));
  return (
    <div
      className="x-formula-resize"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize Formula Bar"
      aria-valuemin={1}
      aria-valuemax={MOST_LINES}
      aria-valuenow={lines}
      tabIndex={-1}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { y: e.clientY, lines };
      }}
      onPointerMove={(e) => {
        const from = start.current;
        if (from === undefined) return;
        set(from.lines + Math.round((e.clientY - from.y) / LINE));
      }}
      onPointerUp={() => {
        start.current = undefined;
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        set(lines + (e.key === 'ArrowDown' ? 1 : -1));
      }}
    />
  );
}
