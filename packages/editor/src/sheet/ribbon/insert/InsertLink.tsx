// Insert › Link, and Ctrl+K: Excel's Insert Link dialog on the active cell ("Edit Link" when it
// has one). "Text to display" (the cell's text), then where it goes: an Address (a web page, a
// file, an email), or, with "Place in this document", a cell reference on a sheet of this
// workbook. With several cells selected, each filled one is linked, keeping its text.

import type { Op } from '@usual-office/core/sheets';
import { useEffect, useRef, useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { closeParentheses, isFormula } from '../../formula/tokens.ts';
import { contains, type Selection } from '../../gridSelection.ts';
import { linkLabel, placeOf, placeUrl, withTypedLink } from '../../links/linkUrl.ts';
import { isOneCell, linksOf } from '../../links/links.ts';
import { parseReference, sheetPrefix } from './reference.ts';
import type { Shortcut } from '../../shortcuts.ts';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { instanceIn, type InScope } from '../../scope.ts';
import { isBuiltIn } from '../../../extensions/registry.ts';

/** Whether the editor's links are its own, not replaced by a host's (extensions/builtIns.ts). */
export function linksAreBuiltIn(at: InScope): boolean {
  return isBuiltIn(instanceIn(at), 'usual-office.links');
}

export const linkShortcuts: Shortcut[] = [
  {
    command: 'insert.link',
    label: 'Link',
    keys: 'mod+k',
    run: (editor) => openInsertLink(editor),
    whileEditing: true,
    when: linksAreBuiltIn,
  },
];

/**
 * Opens the dialog on the active cell. An edit under way is put in first, as leaving the cell
 * would. None while a host replaces the built-in links.
 */
export function openInsertLink(editor: Editor) {
  if (!linksAreBuiltIn(editor)) return;
  const session = editor.edit.get();
  // The editor's view is of before the edit went in: what was typed is the cell's input.
  let typed: string | undefined;
  if (session !== undefined) {
    editor.edit.set(undefined);
    typed = closeParentheses(session.text);
    if (typed !== session.initial) {
      editor.apply(withTypedLink({ type: 'setCell', ...session.origin, input: typed }));
    }
  }
  const { row, col } = editor.selection.active;
  const input = typed ?? editor.view.cells.find((c) => c.row === row && c.col === col)?.input ?? '';
  const url = linksOf(editor).get(cellKey(row, col));
  const one = isOneCell(editor.selection, editor.view.merges);
  const selection = editor.selection;
  openDialog(editor, (close) => (
    <InsertLink
      close={close}
      at={{ sheet: editor.sheet, row, col }}
      input={input}
      url={url}
      several={one ? undefined : selection}
    />
  ));
}

function InsertLink({
  close,
  at,
  input,
  url,
  several,
}: {
  close: () => void;
  at: { sheet: string; row: number; col: number };
  input: string;
  url: string | undefined;
  /** The selection, when it is more than one cell: each filled cell is linked. */
  several: Selection | undefined;
}) {
  const editor = useEditor();
  const place = url === undefined ? undefined : placeOf(url);
  const formula = isFormula(input);
  // A formula keeps its own text; so do several cells.
  const fixedText = formula || several !== undefined;
  const [text, setText] = useState(fixedText ? '' : input);
  const [destination, setDestination] = useState<'url' | 'location' | 'email'>(
    place !== undefined ? 'location' : url?.startsWith('mailto:') ? 'email' : 'url',
  );
  const placeSheet = editor.sheets.find((sheet) => sheet.id === place?.sheet);
  const initialReference = place?.range ?? (placeSheet ? 'A1' : '');
  const [address, setAddress] = useState(destination === 'url' ? (url ?? '') : '');
  const [reference, setReference] = useState(
    placeSheet ? `${sheetPrefix(placeSheet.name)}!${initialReference}` : initialReference,
  );
  const [email, setEmail] = useState(destination === 'email' ? (url?.slice(7) ?? '') : '');
  const targetInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (targetInput.current?.dataset.destination === destination) targetInput.current.focus();
  }, [destination]);

  const findName = (name: string) =>
    editor.workbook
      .definedNames()
      .find((item) => item.scope === at.sheet && item.name.toLowerCase() === name) ??
    editor.workbook
      .definedNames()
      .find((item) => item.scope === undefined && item.name.toLowerCase() === name);
  const choices = [
    ...editor.sheets
      .filter((sheet) => !sheet.hidden)
      .map((sheet) => `${sheetPrefix(sheet.name)}!A1`),
    ...editor.sheets.flatMap((sheet) =>
      editor.workbook.tables(sheet.id).map((table) => table.name),
    ),
    ...editor.workbook
      .definedNames()
      .filter((item) => item.scope === undefined || item.scope === at.sheet)
      .map((item) => item.name),
  ];

  function target(): string | undefined {
    if (destination === 'url') return address.trim() || undefined;
    if (destination === 'email')
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? `mailto:${email.trim()}` : undefined;
    const name = reference.trim().toLowerCase();
    const defined = findName(name);
    const typed = defined === undefined ? reference : defined.refersTo;
    const direct = parseReference(editor, typed);
    if (direct) return placeUrl(direct.sheet, direct.range);
    for (const sheet of editor.sheets) {
      const table = editor.workbook
        .tables(sheet.id)
        .find((item) => item.name.toLowerCase() === name);
      if (table) return placeUrl(sheet.id, table.range);
    }
  }
  const link = target();

  function submit() {
    if (link === undefined) return;
    const label = linkLabel(editor.workbook, editor.sheets, at.sheet, link);
    const ops: Op[] = [];
    if (several === undefined) {
      const shown = text.trim() === '' ? (formula ? input : label) : text;
      ops.push({
        type: 'setLink',
        ...at,
        url: link,
        ...(formula || shown === input ? {} : { text: shown }),
      });
    } else {
      const ranges = [...several.prior, several.last];
      const filled = editor.view.cells.filter(
        (c) => c.input !== '' && ranges.some((r) => contains(r, c.row, c.col)),
      );
      if (filled.length === 0) ops.push({ type: 'setLink', ...at, url: link, text: label });
      for (const c of filled)
        ops.push({ type: 'setLink', sheet: at.sheet, row: c.row, col: c.col, url: link });
    }
    if (editor.apply(ops)) {
      close();
      editor.focusGrid();
    }
  }

  return (
    <RibbonDialog
      title={url === undefined ? 'Insert link' : 'Edit link'}
      close={close}
      action="OK"
      submit={submit}
      disabled={link === undefined}
      className="insert-link-dialog"
    >
      <RibbonField label="Display Text">
        <input
          value={text}
          disabled={fixedText}
          placeholder={fixedText ? '<<Selection in Document>>' : ''}
          onChange={(e) => setText(e.target.value)}
        />
      </RibbonField>
      <fieldset className="insert-link-targets">
        <legend>Where do you want to link to?</legend>
        {(
          [
            ['url', 'URL', 'Type or paste URL', address, setAddress],
            [
              'location',
              'Location in this file',
              'Location in this file, like A1, A1:A10, or Table1',
              reference,
              setReference,
            ],
            ['email', 'Email address', 'Email address, like John@contoso.com', email, setEmail],
          ] as const
        ).map(([id, label, placeholder, value, update]) => (
          <div key={id} className="insert-link-target">
            <input
              type="radio"
              name="link-target"
              aria-label={label}
              checked={destination === id}
              onChange={() => setDestination(id)}
            />
            <input
              ref={destination === id ? targetInput : undefined}
              data-destination={id}
              aria-label={label}
              placeholder={placeholder}
              disabled={destination !== id}
              spellCheck={false}
              list={id === 'location' && destination === id ? 'sheet-link-places' : undefined}
              value={value}
              onChange={(event) => update(event.currentTarget.value)}
            />
          </div>
        ))}
        <datalist id="sheet-link-places">
          {[...new Set(choices)].map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      </fieldset>
    </RibbonDialog>
  );
}
