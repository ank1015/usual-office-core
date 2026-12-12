// Insert Function and Function Arguments, as Excel for the web has them (spec/reference/excel,
// 51). Insert Function: a search box, "Select category" (Recently used, All, each category),
// the list, the chosen function's syntax and description; Next opens its Function Arguments,
// Insert with preview starts editing the active cell with it. Function Arguments: a box per
// argument with its value, the function's result, and OK putting the formula in the cell.

import type { FunctionInfo, Value } from '@usual-office/core/sheets';
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { argumentHelp, FORMULA_FEEDBACK, helpLink } from '../../formula/functionHelp.ts';
import { insertFunction } from '../../formula/FunctionsMenu.tsx';
import { addressOf, sheetPrefix } from '../../formula/tokens.ts';
import { openPanel } from '../../panels.ts';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import { Select } from '../Select.tsx';
import {
  allFunctions,
  argumentsOf,
  DIALOG_CATEGORIES,
  functionNamed,
  functionsIn,
  recentFunctions,
  searchFunctions,
  used,
} from './functions.ts';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { inEditor, type InScope } from '../../scope.ts';
import { eventElement } from '../../../shadow.ts';

type Choice = 'recent' | 'all' | (typeof DIALOG_CATEGORIES)[number]['id'];

const choiceName = (choice: Choice) =>
  choice === 'recent'
    ? 'Recently used'
    : choice === 'all'
      ? 'All'
      : (DIALOG_CATEGORIES.find((c) => c.id === choice)?.name ?? '');

/**
 * Opens Insert Function: as the formula bar's fx and Home's More Functions do, through the
 * editor's panels (`panels.ts`), so that one is open at a time.
 */
export function openInsertFunction(scope: InScope) {
  openPanel(scope, 'function');
}

type PickerState = { query: string; choice: Choice; selected: string };

export function InsertFunctionDialog({
  close,
  initial,
}: {
  close: () => void;
  initial?: PickerState;
}) {
  const editor = useEditor();
  const [query, setQuery] = useState(initial?.query ?? '');
  const [choice, setChoice] = useState<Choice>(initial?.choice ?? 'recent');
  const [selected, setSelected] = useState<string | undefined>(initial?.selected);
  const list = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const shown = useMemo(
    () =>
      searching
        ? searchFunctions(query)
        : choice === 'recent'
          ? recentFunctions()
          : choice === 'all'
            ? allFunctions()
            : functionsIn(choice),
    [query, searching, choice],
  );
  const chosen = shown.find((f) => f.name === selected) ?? shown[0];

  function select(name: string) {
    setSelected(name);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector(`[data-name="${CSS.escape(name)}"]`)
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }

  function next() {
    if (chosen === undefined) return;
    used(chosen.name);
    close();
    const state = { query, choice, selected: chosen.name };
    openDialog(editor, (closeArguments) => (
      <FunctionArguments
        name={state.selected}
        close={closeArguments}
        back={() => {
          openDialog(editor, (closePicker) => (
            <InsertFunctionDialog close={closePicker} initial={state} />
          ));
        }}
      />
    ));
  }

  function preview() {
    if (chosen === undefined) return;
    used(chosen.name);
    close();
    insertFunction(editor, chosen.name);
    editor.focusGrid();
  }

  function onListKey(e: KeyboardEvent) {
    const at = shown.findIndex((f) => f.name === chosen?.name);
    const to =
      e.key === 'ArrowDown'
        ? Math.min(shown.length - 1, at + 1)
        : e.key === 'ArrowUp'
          ? Math.max(0, at - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? shown.length - 1
              : undefined;
    const target = to === undefined ? undefined : shown[to];
    if (target === undefined) return;
    e.preventDefault();
    select(target.name);
  }

  return (
    <RibbonDialog
      title="Insert function"
      className="x-insert-function"
      close={close}
      action="Next"
      disabled={chosen === undefined}
      submit={next}
      showCancel={false}
      buttons={
        <>
          <a
            className="x-function-feedback"
            href={FORMULA_FEEDBACK}
            target="_blank"
            rel="noreferrer"
          >
            Give feedback
          </a>
          <button
            type="button"
            className="x-function-preview"
            disabled={chosen === undefined}
            onClick={preview}
          >
            Insert with preview
          </button>
        </>
      }
    >
      <div className="x-function-search">
        <Icon icon="search" size={16} />
        <input
          type="search"
          aria-label="Search for a function"
          placeholder="Search for a function"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setSelected(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (shown[0]) select(shown[0].name);
            } else onListKey(e);
          }}
        />
      </div>
      <div className="x-function-category">
        <span id="x-function-category-label">Select category</span>
        <Select
          aria-labelledby="x-function-category-label"
          value={choice}
          onChange={(e) => {
            setChoice(e.currentTarget.value as Choice);
            setQuery('');
            setSelected(undefined);
          }}
        >
          {(['recent', 'all', ...DIALOG_CATEGORIES.map((c) => c.id)] as Choice[]).map((c) => (
            <option key={c} value={c}>
              {choiceName(c)}
            </option>
          ))}
        </Select>
      </div>
      <div
        ref={list}
        className="x-function-list"
        role="listbox"
        aria-label="Functions"
        tabIndex={0}
        aria-activedescendant={chosen === undefined ? undefined : `x-function-${chosen.name}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            next();
          } else onListKey(e);
        }}
      >
        {shown.map((f) => (
          <div
            key={f.name}
            id={`x-function-${f.name}`}
            data-name={f.name}
            role="option"
            aria-selected={f.name === chosen?.name}
            onPointerDown={() => select(f.name)}
            onDoubleClick={next}
          >
            {f.name}
          </div>
        ))}
        {shown.length === 0 ? <p className="x-function-none">No results found</p> : null}
      </div>
      <FunctionAbout info={chosen} />
    </RibbonDialog>
  );
}

function FunctionAbout({ info }: { info: FunctionInfo | undefined }) {
  if (info === undefined) return <div className="x-function-about" />;
  return (
    <div className="x-function-about" aria-live="polite">
      {/* Written as Excel writes it: `...`, not `…`. */}
      <strong>{info.syntax.replaceAll('…', '...')}</strong>
      <p>
        {info.description}{' '}
        <a href={helpLink(info.name)} target="_blank" rel="noreferrer">
          Learn more
        </a>
      </p>
    </div>
  );
}

function shownOne(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(Number(value.value.toPrecision(15)));
    case 'text':
      return `"${value.value}"`;
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'error':
      return value.value;
    case 'empty':
      return '0';
  }
}

/** How Function Arguments shows a value: `6`, `"text"`, `TRUE`, `{1,2,3}`. */
export function shownValue(values: Value[]): string {
  const [first] = values;
  if (values.length === 1 && first !== undefined) return shownOne(first);
  return `{${values.map(shownOne).join(',')}}`;
}

function evaluate(
  editor: Editor,
  sheet: string,
  active: Editor['selection']['active'],
  input: string,
): string | undefined {
  try {
    return shownValue(editor.workbook.evaluateFormula(sheet, active, input));
  } catch {
    return undefined;
  }
}

/** The arguments of a call `=NAME(a, b)` that is the whole input, as written. */
function writtenArguments(input: string, name: string): string[] | undefined {
  const head = `=${name}(`;
  if (!input.toUpperCase().startsWith(head) || !input.endsWith(')')) return undefined;
  const inner = input.slice(head.length, -1);
  const args: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = '';
  for (const c of inner) {
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === '(' || c === '{')) depth++;
    if (!quoted && (c === ')' || c === '}')) depth--;
    if (depth < 0) return undefined;
    if (c === ',' && depth === 0 && !quoted) {
      args.push(current.trim());
      current = '';
    } else current += c;
  }
  if (depth !== 0 || quoted) return undefined;
  if (current.trim() !== '' || args.length > 0) args.push(current.trim());
  return args;
}

/** The boxes to show: the fixed arguments, then more of a repeating group as each fills. */
function boxesFor(info: FunctionInfo, count: number) {
  const { fixed, repeat } = argumentsOf(info.syntax);
  const boxes = [...fixed];
  if (repeat !== undefined && repeat.length > 0) {
    const first = fixed.length - repeat.length;
    const start = Number(/\d+$/.exec(fixed[first]?.name ?? '')?.[0] ?? 2);
    for (let group = 1; boxes.length < count && boxes.length + repeat.length <= 255; group++) {
      for (const base of repeat) boxes.push({ name: `${base}${start + group}`, optional: true });
    }
  }
  return boxes;
}

const caption = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * A range picked on the grid while an argument box has the keyboard goes into the box, as
 * Excel's range picking does: the box last focused stays the one picked for, the dialog being
 * modeless, until another control takes the keyboard. The selection, moved by the picking, is
 * put back when the dialog closes.
 */
function usePicking(
  editor: Editor,
  put: (box: number, reference: string) => void,
  inputs: { current: (HTMLInputElement | null)[] },
) {
  const [armed, setArmed] = useState<number>();
  const picking = useRef(false);
  const latest = useRef({ editor, armed, put });
  useLayoutEffect(() => {
    latest.current = { editor, armed, put };
  });
  const [start] = useState(() => ({ sheet: editor.sheet, selection: editor.selection }));

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const now = latest.current;
      if (now.armed === undefined || e.button !== 0) return;
      if (!eventElement(e)?.closest('.grid')) return;
      if (!inEditor(now.editor, e)) return;
      // Before the grid's own handler: an edit under way would take the reference instead.
      if (now.editor.edit.get() !== undefined) now.editor.edit.set(undefined);
      picking.current = true;
    };
    const onUp = () => {
      if (!picking.current) return;
      const box = inputs.current[latest.current.armed ?? -1];
      // Back to the box, once the grid has taken the press.
      requestAnimationFrame(() => {
        picking.current = false;
        box?.focus();
        box?.setSelectionRange(box.value.length, box.value.length);
      });
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
    };
  }, [inputs]);

  // Each change of the selection while picking is the box's reference.
  const { selection, sheet, sheets, view } = editor;
  useEffect(() => {
    const { armed: box, put: into } = latest.current;
    if (!picking.current || box === undefined) return;
    const { last } = selection;
    const { rowCount, columnCount } = view.layout;
    const kind =
      last.startRow === 0 && last.endRow === rowCount - 1
        ? 'col'
        : last.startCol === 0 && last.endCol === columnCount - 1
          ? 'row'
          : 'cell';
    const name = sheets.find((s) => s.id === sheet)?.name ?? '';
    into(box, (sheet === start.sheet ? '' : sheetPrefix(name)) + addressOf(last, kind));
  }, [selection, sheet, sheets, view.layout, start.sheet]);

  /** Puts the selection back as it was when the dialog opened. */
  function restore() {
    if (editor.sheet !== start.sheet) editor.openSheet(start.sheet);
    editor.setSelection(start.selection);
  }
  return { armed, setArmed, restore };
}

function FunctionArguments({
  name,
  close,
  back,
}: {
  name: string;
  close: () => void;
  back: () => void;
}) {
  const editor = useEditor();
  const info = functionNamed(name);
  // The cell the formula goes in: the active one as the dialog opens, wherever picking moves it.
  const [active] = useState(editor.selection.active);
  const [sheet] = useState(editor.sheet);
  const [values, setValues] = useState<string[]>(() => {
    const input =
      (editor.view.data
        ? editor.view.data.get(active.row, active.col)
        : editor.view.cells.find((c) => c.row === active.row && c.col === active.col)
      )?.input ?? '';
    return writtenArguments(input, name) ?? [];
  });
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [extra, setExtra] = useState(0);
  const [focused, setFocused] = useState(0);
  const pick = usePicking(
    editor,
    (box, reference) =>
      setValues((now) => {
        const next = [...now];
        next[box] = reference;
        return next;
      }),
    inputs,
  );
  if (info === undefined) return null;
  const { fixed, repeat } = argumentsOf(info.syntax);
  const boxes = boxesFor(info, Math.max(values.length, fixed.length + extra));
  const last = boxes.reduce((n, _, i) => ((values[i] ?? '').trim() !== '' ? i + 1 : n), 0);
  const formula = `=${name}(${boxes
    .slice(0, last)
    .map((_, i) => (values[i] ?? '').trim())
    .join(',')})`;
  const missing = boxes.some((box, i) => !box.optional && (values[i] ?? '').trim() === '');
  const result = missing ? undefined : evaluate(editor, sheet, active, formula);
  const current = boxes[focused];
  const detail = current === undefined ? undefined : argumentHelp(name, current.name);

  function cancel() {
    pick.restore();
    close();
  }

  function ok() {
    editor.edit.set(undefined);
    pick.restore();
    if (
      editor.apply({
        type: 'setCell',
        sheet,
        row: active.row,
        col: active.col,
        input: formula,
      })
    ) {
      used(name);
      close();
      editor.focusGrid();
    }
  }

  return (
    <RibbonDialog
      title="Function Arguments"
      className="x-function-arguments"
      close={cancel}
      action="OK"
      submit={ok}
      modeless
      showCancel={false}
      disabled={missing}
      buttons={
        <>
          <a
            className="x-function-feedback"
            href={FORMULA_FEEDBACK}
            target="_blank"
            rel="noreferrer"
          >
            Give feedback
          </a>
          <button
            type="button"
            onClick={() => {
              pick.restore();
              back();
            }}
          >
            Back
          </button>
        </>
      }
    >
      <h3 className="x-arguments-name">{name}</h3>
      <FunctionAbout info={info} />
      <div className="x-arguments">
        {boxes.map((box, i) => {
          const text = (values[i] ?? '').trim();
          const shown = text === '' ? undefined : evaluate(editor, sheet, active, `=${text}`);
          return (
            <div key={box.name} className="x-argument">
              <label htmlFor={`x-fn-argument-${i}`} data-required={!box.optional || undefined}>
                {caption(box.name)}
              </label>
              <div className="x-argument-entry">
                <input
                  id={`x-fn-argument-${i}`}
                  ref={(el) => {
                    inputs.current[i] = el;
                  }}
                  aria-label={caption(box.name)}
                  data-picking={pick.armed === i || undefined}
                  value={values[i] ?? ''}
                  onFocus={() => {
                    setFocused(i);
                    pick.setArmed(i);
                  }}
                  onBlur={(e) => {
                    // Another of the dialog's controls taking the keyboard ends picking for it;
                    // the grid taking it, as a range is picked, does not.
                    const to = e.relatedTarget;
                    if (to instanceof Node && e.currentTarget.closest('dialog')?.contains(to))
                      pick.setArmed(undefined);
                  }}
                  onChange={(e) => {
                    const next = [...values];
                    next[i] = e.currentTarget.value;
                    setValues(next);
                  }}
                />
                <button
                  type="button"
                  className="x-argument-pick"
                  aria-label={`Select range for ${caption(box.name)}`}
                  aria-pressed={pick.armed === i}
                  onClick={() => {
                    inputs.current[i]?.focus();
                    setFocused(i);
                    pick.setArmed(i);
                  }}
                >
                  <Icon icon="data:arrow-up" size={16} />
                </button>
              </div>
              <output>{text === '' ? '' : `= ${shown ?? '#VALUE!'}`}</output>
            </div>
          );
        })}
      </div>
      {repeat !== undefined && boxes.length + repeat.length <= 255 ? (
        <button
          type="button"
          className="x-argument-add"
          onClick={() => setExtra(boxes.length + repeat.length - fixed.length)}
        >
          <Icon icon="add" size={16} /> Add argument
        </button>
      ) : null}
      {current === undefined ? null : (
        <p className="x-arguments-description" aria-live="polite">
          <strong>{current.name}</strong>{' '}
          {detail ?? (current.optional ? 'Optional argument.' : 'Required argument.')}
        </p>
      )}
      <p className="x-arguments-result">
        Formula result = <output aria-label="Formula result">{result ?? ''}</output>
      </p>
    </RibbonDialog>
  );
}
