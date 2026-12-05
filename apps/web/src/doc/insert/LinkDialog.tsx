import { useState } from 'react';

import { useEditor } from '../../editor/editor.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { caretAt } from '../model.ts';
import type { DocFinder } from '../docState.ts';
import { insertEdit, insertTarget } from './insertEdit.ts';
import { linkAddress } from './linkAddress.ts';
import { changeLink, linkTarget } from './linkEdits.ts';

export function openDocLink() {
  const editor = insertTarget();
  if (editor === undefined) return;
  const initial = linkTarget(editor.index, editor.selection);
  openDialog((close) => <LinkDialog editor={editor.finder} initial={initial} close={close} />);
}

function LinkDialog({
  editor,
  initial,
  close,
}: {
  editor: DocFinder;
  initial: ReturnType<typeof linkTarget>;
  close: () => void;
}) {
  const { focusEditor } = useEditor();
  const [text, setText] = useState(initial.text);
  const [input, setInput] = useState(initial.address ?? '');
  const [changed, setChanged] = useState(false);
  const existing = initial.address !== undefined;
  const address = linkAddress(input);

  function save(url: string | null) {
    const current = insertTarget();
    if (current === undefined || current.finder !== editor) return;
    const target = linkTarget(current.index, current.selection);
    if (target.address !== initial.address) {
      setChanged(true);
      return;
    }
    const display = text === initial.text ? target.text : text;
    if (url !== target.address || display !== target.text) {
      const edit = changeLink(
        current.index,
        target,
        display.trim() === '' ? (url ?? '') : display,
        url,
      );
      const repeat = () =>
        insertEdit((index, _id, at) => {
          const next = linkTarget(index, at);
          return changeLink(
            index,
            next,
            text === initial.text && next.text ? next.text : display || url || '',
            url,
          );
        });
      if (edit === undefined || !editor.perform(edit, repeat)) return;
    } else editor.select(caretAt(current.index.ordered(target.selection).end));
    close();
    queueMicrotask(focusEditor);
  }

  return (
    <RibbonDialog
      title={existing ? 'Edit Link' : 'Insert Link'}
      className="doc-insert-dialog"
      close={close}
      submit={() => {
        if (address !== undefined) save(address);
      }}
      action={existing ? 'Save' : 'Insert'}
      disabled={address === undefined}
      buttons={
        existing ? (
          <button type="button" onClick={() => save(null)}>
            Remove Link
          </button>
        ) : null
      }
    >
      <RibbonField label="Text to display">
        {initial.text.includes('\n') ? (
          <textarea rows={2} value={text} onChange={(e) => setText(e.currentTarget.value)} />
        ) : (
          <input value={text} onChange={(e) => setText(e.currentTarget.value)} />
        )}
      </RibbonField>
      <RibbonField label="Address">
        <input
          data-dialog-initial
          placeholder="Paste or type a link"
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.currentTarget.value)}
        />
      </RibbonField>
      {changed ? (
        <p className="ribbon-error" role="alert">
          The link has changed. Reopen the dialog to edit it.
        </p>
      ) : null}
    </RibbonDialog>
  );
}
