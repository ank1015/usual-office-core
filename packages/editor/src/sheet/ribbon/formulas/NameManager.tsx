// Name Manager, as Excel for the web has it (spec/reference/excel/52): a task pane listing the
// workbook's defined names and table names, each with its reference, and New, Edit and Delete.
// The Define Name form has Name, Refers To and Comment. Before there is a name,
// an empty state with Define Name….

import {
  type DefinedName,
  type Range,
  translateFormula,
  type CellRef,
} from '@usual-office/core/sheets';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import {
  addressOf,
  columnLetters,
  references,
  sheetPrefix,
  tokenize,
} from '../../formula/tokens.ts';
import { FORMULA_FEEDBACK } from '../../formula/functionHelp.ts';
import { goToRange } from '../home/menus.tsx';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../../editor/ribbon/menu.tsx';
import { openDialog, openPane } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { spriteHref } from '../../../ui/assets.ts';
import type { InScope } from '../../scope.ts';

/** Opens Name Manager: its list, or with `define`, the form for a new name. */
export function openNameManager(scope: InScope, define = false) {
  if (define) openNameForm(scope, undefined, '');
  else openNameList(scope, '');
}

function openNameList(scope: InScope, query: string) {
  openPane(scope, {
    id: 'name-manager',
    title: 'Name Manager',
    // A non-modal dialog, as the spec's acceptance test (SHEETS-RIBBON-005) finds it.
    role: 'dialog',
    menu: () => [
      {
        label: 'Define Name...',
        icon: 'formulas:define-name',
        run: () => openNameManager(scope, true),
      },
    ],
    render: () => <NameManager initialQuery={query} />,
  });
}

function openNameForm(scope: InScope, definition: DefinedName | undefined, query: string) {
  const done = () => openNameList(scope, query);
  openPane(scope, {
    id: 'name-manager',
    title: definition === undefined ? 'New Name' : 'Edit Name',
    role: 'dialog',
    back: done,
    render: () => <DefineName definition={definition} done={done} />,
  });
}

const cell = (row: number, col: number) => `$${columnLetters(col)}$${row + 1}`;

/** A range as Excel writes it in Refers to: `=Sheet1!$A$1:$B$3`. */
export function absoluteRef(sheet: string, range: Range): string {
  const first = cell(range.startRow, range.startCol);
  const whole =
    range.startRow === range.endRow && range.startCol === range.endCol
      ? first
      : `${first}:${cell(range.endRow, range.endCol)}`;
  return `=${sheetPrefix(sheet)}${whole}`;
}

/** What a name refers to, as read from the active cell: a relative name moves with it. */
function refersFrom(definition: DefinedName, at: CellRef): string {
  const { anchor } = definition;
  if (anchor === undefined) return definition.refersTo;
  return translateFormula(definition.refersTo, at.row - anchor.row, at.col - anchor.col);
}

function sheetName(editor: Editor, id: string | undefined) {
  return editor.sheets.find((s) => s.id === id)?.name ?? '';
}

function namedRange(editor: Editor, input: string, localSheet: string) {
  const text = input.trim().replace(/^=/, '').trim();
  const [ref] = references(tokenize('=' + text));
  if (ref === undefined || ref.start !== 1 || ref.end !== text.length + 1) return undefined;
  const sheet = editor.sheets.find((candidate) =>
    ref.sheet === undefined
      ? candidate.id === localSheet
      : candidate.name.toLowerCase() === ref.sheet.toLowerCase(),
  );
  if (sheet === undefined || sheet.hidden) return undefined;
  const kind = ref.parts[0]?.kind ?? 'cell';
  const layout = editor.workbook.layout(sheet.id);
  const range = {
    startRow: ref.area.startRow,
    startCol: ref.area.startCol,
    endRow: Math.min(ref.area.endRow, layout.rowCount - 1),
    endCol: Math.min(ref.area.endCol, layout.columnCount - 1),
  };
  if (range.startRow > range.endRow || range.startCol > range.endCol) return undefined;
  return { sheet: sheet.id, range, label: `${sheet.name}! ${addressOf(range, kind)}` };
}

function NameCard({
  name,
  label,
  table,
  select,
  edit,
  remove,
}: {
  name: string;
  label: string;
  table?: boolean;
  select?: (() => void) | undefined;
  edit?: (() => void) | undefined;
  remove?: (() => void) | undefined;
}) {
  const more = useDropdown();
  return (
    <li className="x-name-card" aria-label={name}>
      <button
        type="button"
        className="x-name-select"
        disabled={select === undefined}
        onClick={select}
      >
        <Icon icon={table ? 'formulas:table-name' : 'formulas:name-manager'} size={16} />
        <span>
          <strong>{name}</strong>
          <small>{label}</small>
        </span>
      </button>
      {edit === undefined ? null : (
        <button
          type="button"
          className="x-pane-button"
          aria-label={`Edit ${name}`}
          data-tip="Edit"
          onClick={edit}
        >
          <Icon icon="formulas:edit" size={16} />
        </button>
      )}
      {remove === undefined ? null : (
        <>
          <button
            type="button"
            className="x-pane-button"
            aria-label={`More options for ${name}`}
            aria-haspopup="menu"
            aria-expanded={more.open}
            onClick={(e) => more.toggle(e.currentTarget)}
          >
            <Icon icon="more" size={16} />
          </button>
          <Dropdown state={more} label={`${name} options`}>
            {() => (
              <MenuEntries entries={[{ label: 'Delete', icon: 'formulas:delete', run: remove }]} />
            )}
          </Dropdown>
        </>
      )}
    </li>
  );
}

function NameManager({ initialQuery }: { initialQuery: string }) {
  const editor = useEditor();
  const [query, setQuery] = useState(initialQuery);
  function select(sheet: string, range: Range) {
    if (sheet === editor.sheet) goToRange(editor, range);
    else {
      const at = { row: range.startRow, col: range.startCol };
      editor.edit.returnTo({
        at,
        axis: 'row',
        delta: 0,
        selection: { active: at, last: range, prior: [] },
      });
      editor.openSheet(sheet);
    }
  }
  const names = editor.workbook.definedNames();
  const tables = editor.sheets.flatMap((sheet) =>
    editor.workbook.tables(sheet.id).map((table) => ({ table, sheet })),
  );
  if (names.length === 0 && tables.length === 0)
    return (
      <div className="x-names-empty">
        <strong>Defined names appear here</strong>
        <svg width="120" height="112" aria-hidden="true">
          <use href={spriteHref('formulas:names-empty')} />
        </svg>
        <p>
          Use the Name Manager to work with all the defined names and table names in a workbook.
        </p>
        <button
          type="button"
          className="x-pane-primary"
          onClick={() => openNameForm(editor, undefined, query)}
        >
          Define Name...
        </button>
      </div>
    );

  const { active } = editor.selection;
  const filter = query.trim().toLowerCase();
  const visibleNames = names.filter((definition) =>
    [definition.name, definition.refersTo, definition.comment].some((text) =>
      text?.toLowerCase().includes(filter),
    ),
  );
  const visibleTables = tables.filter(({ table, sheet }) =>
    `${table.name} ${sheet.name} ${addressOf(table.range, 'cell')}`.toLowerCase().includes(filter),
  );
  return (
    <div className="x-names">
      <button
        type="button"
        className="x-names-new"
        onClick={() => openNameForm(editor, undefined, query)}
      >
        <Icon icon="add" size={16} />
        New
      </button>
      <div className="x-function-search x-names-search">
        <Icon icon="search" size={16} />
        <input
          type="search"
          aria-label="Search names"
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      </div>
      <ul className="x-names-list" aria-label="Names">
        {visibleNames.map((definition) => {
          const refersTo = refersFrom(definition, active);
          const target = namedRange(editor, refersTo, definition.sheet);
          return (
            <NameCard
              key={definition.id}
              name={definition.name}
              label={target?.label ?? refersTo}
              select={target === undefined ? undefined : () => select(target.sheet, target.range)}
              edit={() => openNameForm(editor, definition, query)}
              remove={() => confirmDelete(editor, definition)}
            />
          );
        })}
        {visibleTables.map(({ table, sheet }) => (
          <NameCard
            key={table.id}
            name={table.name}
            table
            label={`${sheet.name}! ${addressOf(table.range, 'cell')}`}
            select={sheet.hidden ? undefined : () => select(sheet.id, table.range)}
          />
        ))}
      </ul>
      {visibleNames.length + visibleTables.length === 0 ? <p>No results found</p> : null}
      <a
        className="x-arguments-help x-names-feedback"
        href={FORMULA_FEEDBACK}
        target="_blank"
        rel="noreferrer"
      >
        Help improve Name Manager
      </a>
    </div>
  );
}

function confirmDelete(scope: InScope, definition: DefinedName) {
  openDialog(scope, (close) => <DeleteName definition={definition} close={close} />);
}

function DeleteName({ definition, close }: { definition: DefinedName; close: () => void }) {
  const editor = useEditor();
  return (
    <RibbonDialog
      title="Delete name"
      action="Delete"
      close={close}
      submit={() => {
        if (editor.apply({ type: 'removeDefinedName', id: definition.id })) close();
      }}
    >
      <p>Are you sure you want to delete “{definition.name}”?</p>
    </RibbonDialog>
  );
}

const INVALID_NAME =
  'Verify that the name starts with a letter, underscore or backslash, and uses only alphanumerics, periods or underscores without spaces.';

/**
 * The Define Name form, for a new name or one being edited. Refers to is written from the
 * active cell when the form opened, which becomes the name's anchor: relative references in it
 * move with the cell a formula using the name is in, as Excel's do.
 */
function DefineName({
  definition,
  done,
}: {
  definition: DefinedName | undefined;
  done: () => void;
}) {
  const editor = useEditor();
  const [at] = useState(editor.selection.active);
  const [context] = useState(definition?.sheet ?? editor.sheet);
  const [name, setName] = useState(definition?.name ?? '');
  const [comment, setComment] = useState(definition?.comment ?? '');
  const [refersTo, setRefersTo] = useState(() =>
    definition === undefined
      ? absoluteRef(sheetName(editor, editor.sheet), editor.selection.last)
      : refersFrom(definition, at),
  );
  const [nameError, setNameError] = useState<string>();
  const [referenceError, setReferenceError] = useState<string>();
  const reference = useRef<HTMLInputElement>(null);
  // While Refers to has the keyboard, selecting cells writes their range there, as Excel's
  // range picking does; another field taking the keyboard ends it.
  const picking = useRef(false);
  const seen = useRef(editor.selection);
  const { selection } = editor;
  const shownSheet = sheetName(editor, editor.sheet);
  useEffect(() => {
    if (seen.current === selection) return;
    seen.current = selection;
    if (picking.current) {
      setRefersTo(absoluteRef(shownSheet, selection.last));
      setReferenceError(undefined);
    }
  }, [selection, shownSheet]);

  // The form opens to be filled in: the keyboard starts in Name.
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const title = definition === undefined ? 'New Name' : 'Edit Name';
  const notPicking = () => {
    picking.current = false;
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = refersTo.trim();
    const trimmed = name.trim();
    if (
      !/^(?:[\p{Alphabetic}_]|\\(?=.))[\p{Alphabetic}\p{N}_.]*$/u.test(trimmed) ||
      /^(?:true|false|r\d*(?:c\d*)?|c\d*|[a-z]{1,3}[1-9]\d*)$/i.test(trimmed)
    ) {
      setNameError(INVALID_NAME);
      first.current?.focus();
      return;
    }
    const scope = definition?.scope;
    const lower = trimmed.toLowerCase();
    if (
      editor.workbook
        .definedNames()
        .some(
          (existing) =>
            existing.id !== definition?.id &&
            existing.scope === scope &&
            existing.name.toLowerCase() === lower,
        ) ||
      editor.sheets.some((sheet) =>
        editor.workbook.tables(sheet.id).some((table) => table.name.toLowerCase() === lower),
      )
    ) {
      setNameError('This name already exists. Enter a different name.');
      first.current?.focus();
      return;
    }
    const next: DefinedName = {
      id: definition?.id ?? crypto.randomUUID(),
      name: trimmed,
      sheet: context,
      refersTo: text.startsWith('=') ? text : `=${text}`,
      anchor: at,
      ...(scope === undefined ? {} : { scope }),
      ...(comment.trim() === '' ? {} : { comment: comment.trim() }),
    };
    if (editor.apply({ type: 'setDefinedName', definition: next })) done();
    else setReferenceError('Verify that Refers To contains a valid range or formula reference.');
  }

  return (
    <form className="x-pane-page x-define-name" aria-label={title} onSubmit={submit}>
      <label className="x-pane-field">
        <span>Name *</span>
        <input
          aria-label="Name"
          value={name}
          maxLength={255}
          ref={first}
          placeholder="Enter name"
          aria-invalid={nameError !== undefined || undefined}
          aria-describedby={nameError === undefined ? undefined : 'x-defined-name-error'}
          onFocus={notPicking}
          onChange={(e) => {
            setName(e.currentTarget.value);
            setNameError(undefined);
          }}
        />
        {nameError === undefined ? null : (
          <span id="x-defined-name-error" role="alert" className="x-name-error">
            {nameError}
          </span>
        )}
      </label>
      <div className="x-pane-field">
        <label htmlFor="x-defined-refers-to">Refers To *</label>
        <div className="x-argument-entry">
          <input
            ref={reference}
            id="x-defined-refers-to"
            aria-label="Refers to"
            value={refersTo}
            placeholder="Select/enter a range or formula reference"
            aria-invalid={referenceError !== undefined || undefined}
            aria-describedby={referenceError === undefined ? undefined : 'x-defined-ref-error'}
            onFocus={() => {
              picking.current = true;
              seen.current = editor.selection;
            }}
            onChange={(e) => {
              setRefersTo(e.currentTarget.value);
              setReferenceError(undefined);
            }}
          />
          <button
            type="button"
            className="x-argument-pick"
            aria-label="Select range"
            onClick={() => reference.current?.focus()}
          >
            <Icon icon="data:arrow-up" size={16} />
          </button>
        </div>
        {referenceError === undefined ? null : (
          <span id="x-defined-ref-error" role="alert" className="x-name-error">
            {referenceError}
          </span>
        )}
      </div>
      <label className="x-pane-field">
        <span>Comment</span>
        <textarea
          placeholder="Add a comment"
          value={comment}
          maxLength={255}
          rows={3}
          onFocus={notPicking}
          onChange={(e) => setComment(e.currentTarget.value)}
        />
      </label>
      <p className="x-name-scope">
        <Icon icon="layout:info" size={14} />
        <span>
          Currently, Scope cannot be edited on Excel for the web. Names are scoped to Sheets by
          default.
        </span>
      </p>
      <div className="x-pane-buttons x-define-name-buttons">
        <button
          type="submit"
          className="x-pane-primary"
          disabled={
            name.trim() === '' ||
            refersTo.trim() === '' ||
            nameError !== undefined ||
            referenceError !== undefined
          }
          onFocus={notPicking}
        >
          Save
        </button>
        <button type="button" onFocus={notPicking} onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}
