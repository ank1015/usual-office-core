import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';

import { useEditor } from '../../editor/editor.tsx';
import { openDialog, RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { caretAt, textOf } from '../model.ts';
import { currentDocState, useDocView, type DocFinder } from '../docState.ts';
import { isBuiltIn } from '../../extensions/registry.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { insertEdit, insertTarget } from './insertEdit.ts';
import { linkAddress } from './linkAddress.ts';
import { changeLink, linkTarget } from './linkEdits.ts';

/** Insert Link (Ctrl+K), or Edit Link on one: none while a host replaces the built-in links. */
export function openDocLink() {
  const { editor: instance } = currentDocState();
  if (instance && !isBuiltIn(instance, 'usual-office.links')) return;
  const editor = insertTarget();
  if (editor === undefined) return;
  const initial = linkTarget(editor.index, editor.selection);
  openLinkEditor(editor.finder, initial);
}

export function openLinkEditor(editor: DocFinder, initial: ReturnType<typeof linkTarget>) {
  openDialog((close) => <LinkDialog editor={editor} initial={initial} close={close} />);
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
  const { body } = useDocView();
  const [internal, setInternal] = useState(input.startsWith('#'));
  const [anchor, setAnchor] = useState(input.startsWith('#') ? input.slice(1) : '');
  const headings = body
    ? allParagraphs(body).paragraphs.filter((p) => p.style.startsWith('Heading '))
    : [];
  const bookmarks = body?.doc.bookmarks ?? [];
  const label =
    bookmarks.find((b) => b.id === anchor)?.name ??
    headings.filter((p) => p.id === anchor).map(textOf)[0];
  const address = internal ? (anchor ? '#' + anchor : undefined) : linkAddress(input);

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
        display.trim() === '' ? (internal && label) || url || '' : display,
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
      shortcutLabel="Link"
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
      <RibbonField label="Link to">
        <Select
          label={'Link to'}
          value={internal ? 'internal' : 'external'}
          options={
            [
              { value: 'external', label: 'Web or email address' },
              { value: 'internal', label: 'This document' },
            ] as const
          }
          onChange={(v) => setInternal(v === 'internal')}
        />
      </RibbonField>
      {internal ? (
        <RibbonField label="Headings and bookmarks">
          <Select
            label={'Headings and bookmarks'}
            value={anchor}
            options={[
              ...headings.map((p) => ({ value: p.id, label: textOf(p) })),
              ...bookmarks.map((b) => ({ value: b.id, label: b.name })),
            ]}
            onChange={setAnchor}
            placeholder="Select a place"
          />
        </RibbonField>
      ) : (
        <RibbonField label="Address">
          <input
            data-dialog-initial
            placeholder="Paste or type a link"
            spellCheck={false}
            value={input}
            onChange={(e) => setInput(e.currentTarget.value)}
          />
        </RibbonField>
      )}
      {changed ? (
        <p className="ribbon-error" role="alert">
          The link has changed. Reopen the dialog to edit it.
        </p>
      ) : null}
    </RibbonDialog>
  );
}
