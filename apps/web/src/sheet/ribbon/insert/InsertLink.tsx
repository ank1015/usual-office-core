// Insert › Link, and Ctrl+K: Excel's Insert Link dialog on the active cell ("Edit Link" when it
// has one). "Text to display" (the cell's text), then where it goes: an Address (a web page, a
// file, an email), or, with "Place in this document", a cell reference on a sheet of this
// workbook. With several cells selected, each filled one is linked, keeping its text.

import type { Op } from '@usual-office/core/sheets';
import { useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { closeParentheses, isFormula } from '../../formula/tokens.ts';
import { contains, parseSelection, type Selection } from '../../gridSelection.ts';
import { linkLabel, placeOf, placeUrl, withTypedLink } from '../../links/linkUrl.ts';
import { isOneCell, linksOf } from '../../links/links.ts';
import type { Shortcut } from '../../shortcuts.ts';
import { openDialog, RibbonDialog, RibbonField } from '../controls.tsx';

export const linkShortcuts: Shortcut[] = [
  { keys: 'mod+k', run: (editor) => openInsertLink(editor), whileEditing: true },
];

/**
 * Opens the dialog on the active cell. An edit under way is put in first, as leaving the cell
 * would.
 */
export function openInsertLink(editor: Editor) {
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
  openDialog((close) => (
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
  const [inDocument, setInDocument] = useState(place !== undefined);
  const [address, setAddress] = useState(place === undefined ? (url ?? '') : '');
  const [sheet, setSheet] = useState(place?.sheet ?? editor.sheet);
  const [reference, setReference] = useState(place?.range ?? 'A1');

  function target(): string | undefined {
    if (!inDocument) return address.trim() === '' ? undefined : address.trim();
    const { rowCount, columnCount } = editor.workbook.layout(sheet);
    const range = parseSelection(reference.replaceAll('$', ''), rowCount, columnCount);
    return range === undefined ? undefined : placeUrl(sheet, range);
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
      title={url === undefined ? 'Insert Link' : 'Edit Link'}
      close={close}
      action="OK"
      submit={submit}
      disabled={link === undefined}
      className="insert-link-dialog"
    >
      <RibbonField label="Text to display">
        <input
          value={text}
          disabled={fixedText}
          placeholder={fixedText ? '<<Selection in Document>>' : ''}
          onChange={(e) => setText(e.target.value)}
        />
      </RibbonField>
      <div className="insert-tabs" role="tablist" aria-label="Link to">
        <button
          type="button"
          role="tab"
          aria-selected={!inDocument}
          onClick={() => setInDocument(false)}
        >
          Address
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inDocument}
          onClick={() => setInDocument(true)}
        >
          Place in this document
        </button>
      </div>
      {inDocument ? (
        <div role="tabpanel" aria-label="Place in this document" className="insert-link-place">
          <RibbonField label="Type the cell reference">
            <input
              value={reference}
              spellCheck={false}
              onChange={(e) => setReference(e.target.value)}
            />
          </RibbonField>
          <p className="insert-dialog-line">Or select a place in this document</p>
          <div className="insert-listbox" role="listbox" aria-label="Sheets">
            {editor.sheets.map((s) => (
              <div
                key={s.id}
                role="option"
                tabIndex={-1}
                aria-selected={s.id === sheet}
                onClick={() => setSheet(s.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSheet(s.id);
                  }
                }}
              >
                {s.name}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div role="tabpanel" aria-label="Address">
          <RibbonField label="Address">
            <input
              value={address}
              spellCheck={false}
              placeholder="Paste or type a link"
              onChange={(e) => setAddress(e.target.value)}
            />
          </RibbonField>
        </div>
      )}
    </RibbonDialog>
  );
}
