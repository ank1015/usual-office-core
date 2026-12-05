// A page's Insert tab (decision 0022): a heading, text, a button, an image, a section or a
// divider, and a value or a table from a sheet, which a script of its own reads by its address
// (decision 0026), with the page's `workbook` (decision 0027). Each goes right after the selected element, or at the end of the page, and is
// then selected, in Edit mode.

import { useState } from 'react';

import { base64 } from '../../image.ts';
import { escapeHtmlAttr, escapeJsonForScript } from '../component/bridge.ts';
import { type Editor, useEditor } from '../editor.tsx';
import {
  Button,
  Group,
  openDialog,
  RibbonDialog,
  RibbonField,
  RibbonTab,
} from '../ribbon/controls.tsx';
import { parseReference, sheetPrefix } from '../ribbon/insert/reference.ts';
import { insertOp, newElementId } from './pageEditing.ts';
import { chooseElement, pageView, setPageView } from './pageView.ts';

/** The largest image a page takes: it is kept in the page's HTML, as a data URL. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Inserts one element; selects it once the page shows it. */
function insert(editor: Editor, html: string) {
  const id = newElementId();
  if (editor.apply(insertOp(editor.sheet, id, html, pageView().selected))) {
    setPageView({ edit: true });
    chooseElement(id);
  }
}

async function insertImage(editor: Editor, file: File) {
  if (!file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) {
    editor.setError({
      operation: 'insertElement',
      message: 'This image can’t be inserted: choose an image file up to 2 MB.',
    });
    return;
  }
  const bytes = base64(new Uint8Array(await file.arrayBuffer()));
  insert(
    editor,
    `<img src="data:${escapeHtmlAttr(file.type)};base64,${bytes}" alt="${escapeHtmlAttr(file.name)}" style="max-width: 100%">`,
  );
}

/** The browser's file picker, for an image; inserted once chosen. */
function pickImage(editor: Editor) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.hidden = true;
  input.setAttribute('aria-label', 'Image from this device');
  input.addEventListener('change', () => {
    input.remove();
    const file = input.files?.[0];
    if (file !== undefined) void insertImage(editor, file);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.append(input);
  input.click();
}

type Bound = 'value' | 'table';

/**
 * An element that shows cells of a sheet, by its address, kept up to date: a value the text its
 * cell shows, a table a row for each of the range's rows. Its script, in it, reads them through
 * the page's `workbook` (decision 0027): now, and after each change to the workbook.
 */
export function fromSheet(kind: Bound, address: string): string {
  const read = escapeJsonForScript(address);
  if (kind === 'value') {
    return `<span><script>(() => {
  const shown = document.createTextNode('');
  document.currentScript.before(shown);
  const draw = async () => {
    shown.data = (await workbook.range(${read}).text)[0][0];
  };
  draw();
  workbook.onChange(draw);
})();</script></span>`;
  }
  return `<table><script>(() => {
  const table = document.currentScript.parentElement;
  const draw = async () => {
    const rows = await workbook.range(${read}).text;
    const body = table.tBodies[0] || table.createTBody();
    body.replaceChildren(...rows.map((row) => {
      const tr = document.createElement('tr');
      for (const text of row) tr.insertCell().textContent = text;
      return tr;
    }));
  };
  draw();
  workbook.onChange(draw);
})();</script></table>`;
}

/** Asks for the cells to show: an address naming its sheet, `Sheet1!B2`. */
function FromSheet({ kind, close }: { kind: Bound; close: () => void }) {
  const editor = useEditor();
  const first = editor.sheets.find((s) => s.kind === 'sheet' && !s.hidden) ?? editor.sheets[0];
  const [address, setAddress] = useState(
    first === undefined ? '' : `${sheetPrefix(first.name)}!${kind === 'value' ? 'A1' : 'A1:B5'}`,
  );
  const [message, setMessage] = useState<string>();

  function submit() {
    const typed = address.trim().replace(/^=/, '');
    if (!typed.includes('!')) {
      setMessage('Name the sheet, as in Sheet1!B2.');
      return;
    }
    if (parseReference(editor, typed) === undefined) {
      setMessage('The reference isn’t valid.');
      return;
    }
    close();
    insert(editor, fromSheet(kind, typed));
  }

  return (
    <RibbonDialog
      title={kind === 'value' ? 'Value from Sheet' : 'Table from Sheet'}
      close={close}
      action="Insert"
      submit={submit}
    >
      <RibbonField label={kind === 'value' ? 'Cell' : 'Range'}>
        <input
          value={address}
          spellCheck={false}
          onChange={(e) => {
            setAddress(e.target.value);
            setMessage(undefined);
          }}
        />
      </RibbonField>
      {message === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {message}
        </p>
      )}
    </RibbonDialog>
  );
}

export function PageInsert() {
  const editor = useEditor();
  const add = (html: string) => () => insert(editor, html);
  return (
    <RibbonTab label="Page elements">
      <Group name="Text">
        <Button label="Heading" icon="page:heading" text onClick={add('<h2>Heading</h2>')} />
        <Button label="Text" icon="page:paragraph" text onClick={add('<p>Text</p>')} />
        <Button label="Button" icon="page:button" text onClick={add('<button>Button</button>')} />
      </Group>
      <Group name="Media">
        <Button label="Image" icon="insert:pictures" text onClick={() => pickImage(editor)} />
      </Group>
      <Group name="Layout">
        <Button
          label="Section"
          icon="page:section"
          text
          onClick={add('<section style="padding: 24px"><p>Text</p></section>')}
        />
        <Button label="Divider" icon="page:divider" text onClick={add('<hr>')} />
      </Group>
      <Group name="Data">
        <Button
          label="Value from Sheet"
          icon="page:value"
          text
          keywords={['cell', 'address']}
          onClick={() => openDialog((close) => <FromSheet kind="value" close={close} />)}
        />
        <Button
          label="Table from Sheet"
          icon="insert:table"
          text
          keywords={['range', 'address']}
          onClick={() => openDialog((close) => <FromSheet kind="table" close={close} />)}
        />
      </Group>
    </RibbonTab>
  );
}
