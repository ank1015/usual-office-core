// A validation list's choices, under its cell, as Excel's in-cell dropdown: a plain list as wide
// as the cell (at least), the cell's value chosen; a click or Enter puts the choice in the cell,
// Escape closes it.

import { type CellRef, toA1 } from '@usual-office/core/sheets';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { closeValidationList, useValidationList } from './validationList.ts';
import { focusIsNowhere } from '../../shadow.ts';

export function ValidationListPopup() {
  const at = useValidationList();
  if (at === undefined) return null;
  return <ValidationListOpen at={at} />;
}

function ValidationListOpen({ at }: { at: CellRef }) {
  const { sheet } = useEditor();
  return <ChoiceList key={`${sheet}:${at.row}:${at.col}`} at={at} />;
}

function ChoiceList({ at }: { at: CellRef }) {
  const editor = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const ids = useId();
  const [choices] = useState(() => editor.workbook.validationChoices(editor.sheet, at));
  const current = (
    editor.view.data
      ? editor.view.data.get(at.row, at.col)
      : editor.view.cells.find((c) => c.row === at.row && c.col === at.col)
  )?.display;
  const [focused, setFocusedState] = useState(() => Math.max(0, choices.indexOf(current ?? '')));
  // Keys read the choice from here, not from the last render: an Enter right after an arrow
  // chooses what the arrow moved to, even before that is drawn.
  const focusedNow = useRef(focused);
  const setFocused = (index: number) => {
    focusedNow.current = index;
    setFocusedState(index);
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.showPopover();
    const cell = (el.closest('.uo-editor') ?? document).querySelector(
      `.grid [role="gridcell"][aria-label="${toA1(at.row, at.col)}"]`,
    );
    const box = cell?.getBoundingClientRect();
    if (box !== undefined) {
      el.style.minWidth = `${box.width + 17}px`;
      const below = box.bottom + el.offsetHeight <= innerHeight;
      el.style.left = `${Math.min(box.left, innerWidth - el.offsetWidth - 4)}px`;
      el.style.top = `${below ? box.bottom : Math.max(4, box.top - el.offsetHeight)}px`;
    }
    el.focus();
  }, [at]);

  useLayoutEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>(`[data-index="${focused}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  function close() {
    ref.current?.hidePopover();
    closeValidationList(editor);
    editor.focusGrid();
  }

  function choose(text: string) {
    close();
    editor.apply({ type: 'setCell', sheet: editor.sheet, row: at.row, col: at.col, input: text });
  }

  return (
    <div
      ref={ref}
      className="validation-list"
      role="listbox"
      aria-label={`Choices for ${toA1(at.row, at.col)}`}
      aria-activedescendant={`${ids}-${focused}`}
      tabIndex={-1}
      popover="auto"
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') {
          closeValidationList(editor);
          if (focusIsNowhere()) editor.focusGrid();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const step = e.key === 'ArrowDown' ? 1 : -1;
          setFocused(Math.max(0, Math.min(choices.length - 1, focusedNow.current + step)));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const choice = choices[focusedNow.current];
          if (choice !== undefined) choose(choice);
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          close();
        }
      }}
    >
      {choices.map((choice, i) => (
        <div
          key={`${i}:${choice}`}
          id={`${ids}-${i}`}
          data-index={i}
          role="option"
          aria-selected={choice === current}
          data-focused={i === focused || undefined}
          // Only a pointer that moves takes the highlight: the browser also sends an enter when
          // the list opens under a pointer at rest, at a moment of its own, which would undo
          // the arrows pressed since.
          onPointerMove={() => {
            if (focusedNow.current !== i) setFocused(i);
          }}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => choose(choice)}
        >
          {choice === '' ? ' ' : choice}
        </div>
      ))}
    </div>
  );
}
