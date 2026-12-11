// Replace (DOCS-FIND-003): Word's Find and Replace dialog, over the document but not in its way
// (not modal), so that each match it selects is seen. Find Next selects the next match; Replace
// replaces the selected one and selects the next, or first selects one when none is; Replace
// All replaces every one. Each replacing is one change, undone as one.

import { useEffect, useState } from 'react';

import { RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { cleanText } from './clipboard.ts';
import { type DocState, useDocView, useDocState } from './docState.ts';
import { findAll, matchAt, replaceOps, selectionOf, stepMatch } from './find.ts';
import { findOf, type Finding, useFind, useFinding } from './findState.ts';
import { currentEditor, type EditorInstance } from '../host.tsx';
import { caretAt, runsIn } from './model.ts';
import { moveSelection } from './places.ts';
import { textLocked } from './review/actions.ts';

const NOT_FOUND = "We couldn't find what you were looking for.";

/** Replace (Ctrl+H): the Find and Replace dialog. */
export function openReplace(editor: EditorInstance = currentEditor()) {
  if (!findOf(editor).builtIn) return;
  findOf(editor).start({ dialog: true });
  openDialog((close) => <ReplaceDialog close={close} />, editor);
}

/** The document, the selection and every match, as they are now. */
function now(docState: DocState, finding: Finding) {
  const { finder } = docState.view();
  const index = finder?.current();
  const at = finder?.selection();
  if (finder === undefined || index === undefined || at === undefined) return undefined;
  const options = { matchCase: finding.state().matchCase, wholeWord: finding.state().wholeWord };
  const matches = findAll(index, finding.state().query, options);
  return {
    finder,
    index,
    at,
    matches:
      docState.view().mode === 'Reviewing'
        ? matches.filter((match) => {
            const p = index.paragraph(match.paragraph);
            return p && runsIn(p, match.from, match.to).every((r) => !r.marks.deleted);
          })
        : matches,
  };
}

function ReplaceDialog({ close }: { close: () => void }) {
  const docState = useDocState();
  const finding = useFinding();
  const { query, replacement, matchCase, wholeWord } = useFind();
  const [message, setMessage] = useState('');
  const viewing = textLocked(useDocView().mode);
  const none = query === '';

  // However it is closed, or replaced by another dialog, its matches are no longer shown.
  useEffect(() => () => finding.set({ dialog: false }), [finding]);

  function findNext() {
    const it = now(docState, finding);
    if (it === undefined) return;
    const next = it.matches[stepMatch(it.index, it.matches, it.index.ordered(it.at).start, 1)];
    if (next === undefined) return setMessage(NOT_FOUND);
    setMessage('');
    it.finder.select(selectionOf(next));
  }

  function replace() {
    const it = now(docState, finding);
    if (it === undefined) return;
    const chosen = it.matches[matchAt(it.index, it.matches, it.at)];
    // As in Word: with no match selected, Replace first finds one.
    if (chosen === undefined) return findNext();
    const ops = replaceOps(it.index, [chosen], replacement);
    const after = { paragraph: chosen.paragraph, at: chosen.from + cleanText(replacement).length };
    if (!it.finder.perform({ ops, selection: caretAt(after) })) return;
    const then = now(docState, finding);
    if (then === undefined) return;
    const next = then.matches[stepMatch(then.index, then.matches, after, 1, true)];
    if (next === undefined) return setMessage(NOT_FOUND);
    setMessage('');
    then.finder.select(selectionOf(next));
  }

  function replaceAll() {
    const it = now(docState, finding);
    if (it === undefined) return;
    if (it.matches.length === 0) return setMessage(NOT_FOUND);
    const ops = replaceOps(it.index, it.matches, replacement);
    const selection = moveSelection(it.index, it.at, ops);
    if (!it.finder.perform({ ops, selection })) return;
    const n = it.matches.length;
    setMessage(`All done. We made ${n} ${n === 1 ? 'replacement' : 'replacements'}.`);
  }

  const option = (label: string, checked: boolean, key: 'matchCase' | 'wholeWord') => (
    <label className="x-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          finding.set({ [key]: e.currentTarget.checked });
          setMessage('');
        }}
      />
      {label}
    </label>
  );

  return (
    <RibbonDialog
      title="Find and Replace"
      className="doc-replace-dialog"
      modeless
      close={close}
      submit={findNext}
      action="Find Next"
      disabled={none}
      buttons={
        <>
          <button type="button" disabled={none || viewing} onClick={replace}>
            Replace
          </button>
          <button type="button" disabled={none || viewing} onClick={replaceAll}>
            Replace All
          </button>
        </>
      }
    >
      <RibbonField label="Find what">
        <input
          spellCheck={false}
          value={query}
          onChange={(e) => {
            finding.set({ query: e.currentTarget.value });
            setMessage('');
          }}
        />
      </RibbonField>
      <RibbonField label="Replace with">
        <input
          spellCheck={false}
          value={replacement}
          onChange={(e) => finding.set({ replacement: e.currentTarget.value })}
        />
      </RibbonField>
      {option('Match case', matchCase, 'matchCase')}
      {option('Whole words only', wholeWord, 'wholeWord')}
      <p className="doc-replace-message" role="status">
        {message}
      </p>
    </RibbonDialog>
  );
}
