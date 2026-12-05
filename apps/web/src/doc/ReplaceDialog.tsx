// Replace (DOCS-FIND-003): Word's Find and Replace dialog, over the document but not in its way
// (not modal), so that each match it selects is seen. Find Next selects the next match; Replace
// replaces the selected one and selects the next, or first selects one when none is; Replace
// All replaces every one. Each replacing is one change, undone as one.

import { useEffect, useState } from 'react';

import { useEditor } from '../sheet/editor.tsx';
import { RibbonDialog, RibbonField } from '../sheet/ribbon/controls.tsx';
import { openDialog } from '../sheet/ribbon/hosts.tsx';
import { cleanText } from './clipboard.ts';
import { docView, useDocView } from './docState.ts';
import { findAll, matchAt, replaceOps, selectionOf, stepMatch } from './find.ts';
import { findState, setFind, startFinding, useFind } from './findState.ts';
import { caretAt, runsIn } from './model.ts';
import { moveSelection } from './places.ts';

const NOT_FOUND = "We couldn't find what you were looking for.";

/** Replace (Ctrl+H): the Find and Replace dialog. */
export function openReplace() {
  startFinding({ dialog: true });
  openDialog((close) => <ReplaceDialog close={close} />);
}

/** The document, the selection and every match, as they are now. */
function now() {
  const { finder } = docView();
  const index = finder?.current();
  const at = finder?.selection();
  if (finder === undefined || index === undefined || at === undefined) return undefined;
  const options = { matchCase: findState().matchCase, wholeWord: findState().wholeWord };
  const matches = findAll(index, findState().query, options);
  return {
    finder,
    index,
    at,
    matches:
      docView().mode === 'Suggesting'
        ? matches.filter((match) => {
            const p = index.paragraph(match.paragraph);
            return p && runsIn(p, match.from, match.to).every((r) => !r.marks.deleted);
          })
        : matches,
  };
}

function ReplaceDialog({ close }: { close: () => void }) {
  const { sheet } = useEditor();
  const { query, replacement, matchCase, wholeWord } = useFind();
  const [message, setMessage] = useState('');
  const viewing = useDocView().mode === 'Viewing';
  const none = query === '';

  // However it is closed, or replaced by another dialog, its matches are no longer shown.
  useEffect(() => () => setFind({ dialog: false }), []);

  function findNext() {
    const it = now();
    if (it === undefined) return;
    const next = it.matches[stepMatch(it.index, it.matches, it.index.ordered(it.at).start, 1)];
    if (next === undefined) return setMessage(NOT_FOUND);
    setMessage('');
    it.finder.select(selectionOf(next));
  }

  function replace() {
    const it = now();
    if (it === undefined) return;
    const chosen = it.matches[matchAt(it.index, it.matches, it.at)];
    // As in Word: with no match selected, Replace first finds one.
    if (chosen === undefined) return findNext();
    const ops = replaceOps(sheet, it.index, [chosen], replacement);
    const after = { paragraph: chosen.paragraph, at: chosen.from + cleanText(replacement).length };
    if (!it.finder.perform({ ops, selection: caretAt(after) })) return;
    const then = now();
    if (then === undefined) return;
    const next = then.matches[stepMatch(then.index, then.matches, after, 1, true)];
    if (next === undefined) return setMessage(NOT_FOUND);
    setMessage('');
    then.finder.select(selectionOf(next));
  }

  function replaceAll() {
    const it = now();
    if (it === undefined) return;
    if (it.matches.length === 0) return setMessage(NOT_FOUND);
    const ops = replaceOps(sheet, it.index, it.matches, replacement);
    const selection = moveSelection(it.index, sheet, it.at, ops);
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
          setFind({ [key]: e.currentTarget.checked });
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
            setFind({ query: e.currentTarget.value });
            setMessage('');
          }}
        />
      </RibbonField>
      <RibbonField label="Replace with">
        <input
          spellCheck={false}
          value={replacement}
          onChange={(e) => setFind({ replacement: e.currentTarget.value })}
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
