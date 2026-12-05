// Name Manager, as Excel for the web has it (spec/reference/excel/52): a task pane listing the
// workbook's defined names and table names, each with its value, what it refers to, its scope
// and comment; New, Edit and Delete; and the Define Name form (Name, Scope, Comment, Refers to,
// whose range is picked by selecting cells while it has the keyboard). Before there is a name,
// an empty state with Define Name….

import {
  type DefinedName,
  type Range,
  translateFormula,
  type CellRef,
} from '@usual-office/core/sheets';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { columnLetters, sheetPrefix } from '../../formula/tokens.ts';
import { openPane } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import { shownValue } from './InsertFunction.tsx';
import { Select } from '../Select.tsx';

let opened = 0;

/** Opens Name Manager: its list, or with `define`, the form for a new name. */
export function openNameManager(define = false) {
  opened++;
  const key = opened;
  openPane({
    id: 'name-manager',
    title: 'Name Manager',
    // A non-modal dialog, as the spec's acceptance test (SHEETS-RIBBON-005) finds it.
    role: 'dialog',
    menu: () => [
      { label: 'Define Name...', icon: 'formulas:define-name', run: () => openNameManager(true) },
    ],
    render: () => <NameManager key={key} define={define} />,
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

function valueOf(editor: Editor, sheet: string, input: string): string {
  try {
    return shownValue(editor.workbook.evaluateFormula(sheet, editor.selection.active, input));
  } catch {
    return '#REF!';
  }
}

function sheetName(editor: Editor, id: string | undefined) {
  return editor.sheets.find((s) => s.id === id)?.name ?? '';
}

type Editing = { definition: DefinedName | undefined } | undefined;

function NameManager({ define }: { define: boolean }) {
  const editor = useEditor();
  const [editing, setEditing] = useState<Editing>(define ? { definition: undefined } : undefined);
  if (editing !== undefined)
    return <DefineName definition={editing.definition} done={() => setEditing(undefined)} />;

  const names = editor.workbook.definedNames();
  const tables = editor.sheets.flatMap((sheet) =>
    editor.workbook.tables(sheet.id).map((table) => ({ table, sheet })),
  );
  if (names.length === 0 && tables.length === 0)
    return (
      <div className="x-names-empty">
        <strong>Defined names appear here</strong>
        <svg width="120" height="112" aria-hidden="true">
          <use href="/ribbon-formulas.svg#names-empty" />
        </svg>
        <p>
          Use the Name Manager to work with all the defined names and table names in a workbook.
        </p>
        <button
          type="button"
          className="x-pane-primary"
          onClick={() => setEditing({ definition: undefined })}
        >
          Define Name...
        </button>
      </div>
    );

  const { active } = editor.selection;
  return (
    <div className="x-names">
      <button
        type="button"
        className="x-names-new"
        onClick={() => setEditing({ definition: undefined })}
      >
        <Icon icon="add" size={16} />
        New
      </button>
      <ul className="x-names-list" aria-label="Names">
        {names.map((definition) => {
          const refersTo = refersFrom(definition, active);
          return (
            <li key={definition.id} className="x-name-card" aria-label={definition.name}>
              <div className="x-name-head">
                <Icon icon="formulas:name-manager" size={16} />
                <strong>{definition.name}</strong>
                <button
                  type="button"
                  className="x-pane-button"
                  aria-label={`Edit ${definition.name}`}
                  data-tip="Edit"
                  onClick={() => setEditing({ definition })}
                >
                  <Icon icon="formulas:edit" size={16} />
                </button>
                <button
                  type="button"
                  className="x-pane-button"
                  aria-label={`Delete ${definition.name}`}
                  data-tip="Delete"
                  onClick={() => editor.apply({ type: 'removeDefinedName', id: definition.id })}
                >
                  <Icon icon="formulas:delete" size={16} />
                </button>
              </div>
              <dl>
                <dt>Value</dt>
                <dd>{valueOf(editor, definition.sheet, refersTo)}</dd>
                <dt>Refers to</dt>
                <dd>{refersTo}</dd>
                <dt>Scope</dt>
                <dd>
                  {definition.scope === undefined
                    ? 'Workbook'
                    : sheetName(editor, definition.scope)}
                </dd>
                {definition.comment ? (
                  <>
                    <dt>Comment</dt>
                    <dd>{definition.comment}</dd>
                  </>
                ) : null}
              </dl>
            </li>
          );
        })}
        {tables.map(({ table, sheet }) => {
          const refersTo = absoluteRef(sheet.name, table.range);
          return (
            <li key={table.id} className="x-name-card" aria-label={table.name}>
              <div className="x-name-head">
                <Icon icon="formulas:table-name" size={16} />
                <strong>{table.name}</strong>
              </div>
              <dl>
                <dt>Value</dt>
                <dd>{valueOf(editor, sheet.id, refersTo)}</dd>
                <dt>Refers to</dt>
                <dd>{refersTo}</dd>
                <dt>Scope</dt>
                <dd>Workbook</dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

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
  const [scope, setScope] = useState(definition?.scope ?? '');
  const [comment, setComment] = useState(definition?.comment ?? '');
  const [refersTo, setRefersTo] = useState(() =>
    definition === undefined
      ? absoluteRef(sheetName(editor, editor.sheet), editor.selection.last)
      : refersFrom(definition, at),
  );
  const [error, setError] = useState<string>();
  // While Refers to has the keyboard, selecting cells writes their range there, as Excel's
  // range picking does; another field taking the keyboard ends it.
  const picking = useRef(false);
  const seen = useRef(editor.selection);
  const { selection } = editor;
  const shownSheet = sheetName(editor, editor.sheet);
  useEffect(() => {
    if (seen.current === selection) return;
    seen.current = selection;
    if (picking.current) setRefersTo(absoluteRef(shownSheet, selection.last));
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
    const next: DefinedName = {
      id: definition?.id ?? crypto.randomUUID(),
      name: name.trim(),
      sheet: context,
      refersTo: text.startsWith('=') ? text : `=${text}`,
      anchor: at,
      ...(scope === '' ? {} : { scope }),
      ...(comment.trim() === '' ? {} : { comment: comment.trim() }),
    };
    if (editor.apply({ type: 'setDefinedName', definition: next })) done();
    else setError('That name cannot be used. Check its name and what it refers to.');
  }

  return (
    <form className="x-pane-page x-define-name" aria-label={title} onSubmit={submit}>
      <button type="button" className="x-pane-back" onClick={done}>
        <Icon icon="chevron-left" size={16} />
        {title}
      </button>
      <label className="x-pane-field">
        <span>Name</span>
        <input
          value={name}
          maxLength={255}
          ref={first}
          onFocus={notPicking}
          onChange={(e) => setName(e.currentTarget.value)}
        />
      </label>
      <label className="x-pane-field">
        <span>Scope</span>
        <Select
          value={scope}
          onFocus={notPicking}
          onChange={(e) => setScope(e.currentTarget.value)}
        >
          <option value="">Workbook</option>
          {editor.sheets.map((sheet) => (
            <option key={sheet.id} value={sheet.id}>
              {sheet.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="x-pane-field">
        <span>Comment</span>
        <textarea
          value={comment}
          maxLength={255}
          rows={3}
          onFocus={notPicking}
          onChange={(e) => setComment(e.currentTarget.value)}
        />
      </label>
      <label className="x-pane-field">
        <span>Refers to</span>
        <input
          value={refersTo}
          onFocus={() => {
            picking.current = true;
            seen.current = editor.selection;
          }}
          onChange={(e) => setRefersTo(e.currentTarget.value)}
        />
      </label>
      {error === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {editor.error?.message ?? error}
        </p>
      )}
      <div className="x-pane-buttons x-define-name-buttons">
        <button
          type="submit"
          className="x-pane-primary"
          disabled={name.trim() === '' || refersTo.trim() === ''}
          onFocus={notPicking}
        >
          OK
        </button>
        <button type="button" onFocus={notPicking} onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}
