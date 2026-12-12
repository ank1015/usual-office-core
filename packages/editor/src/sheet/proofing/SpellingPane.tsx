import { type CellRef, formattedEntryDisplay, type Op } from '@usual-office/core/sheets';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { cellKey, type Editor, useEditor } from '../editor.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Select } from '../ribbon/Select.tsx';
import type { Shortcut } from '../shortcuts.ts';
import {
  type Cursor,
  type Dictionary,
  nextIssue,
  replaceWord,
  spellingInput,
  spellingOrder,
} from './spellCheck.ts';
import './spelling.css';
import { openPane } from '../ribbon/hosts.tsx';

// Shared by every editor on the page: it only makes each check's key unique.
let check = 0;

export function openSpelling(editor: Editor) {
  const { sheet, opening, view, selection } = editor;
  const order = spellingOrder(view.cells, selection, view.merges);
  const key = ++check;
  openPane(editor, {
    id: 'spelling',
    title: 'Spelling',
    render: (close) => <SpellingPane key={key} {...{ sheet, opening, order, close }} />,
  });
}

export const spellingShortcuts: Shortcut[] = [
  { command: 'review.spelling', label: 'Spelling', keys: 'f7', run: openSpelling },
];

function SpellingPane({
  sheet,
  opening,
  order,
  close,
}: {
  sheet: string;
  opening: number;
  order: CellRef[];
  close: () => void;
}) {
  const editor = useEditor();
  const [dictionary, setDictionary] = useState<Dictionary>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void import('../../proofing/spelling.ts').then(
      (loaded) => {
        if (active) setDictionary(loaded);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const moved = editor.sheet !== sheet || editor.opening !== opening;
  useEffect(() => {
    if (moved) close();
  }, [moved, close]);
  if (moved) return null;
  if (failed) return <p role="alert">The spelling dictionary could not be loaded.</p>;
  if (!dictionary) return <p role="status">Checking spelling…</p>;
  return <SpellingSession {...{ dictionary, order }} />;
}

function SpellingSession({ dictionary, order }: { dictionary: Dictionary; order: CellRef[] }) {
  const editor = useEditor();
  const region = useRef<HTMLElement>(null);
  const complete = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLElement>(null);
  const dictionaryLabel = useId();
  const suggestionsLabel = useId();
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(() => new Set());
  const [cursor, setCursor] = useState<Cursor>({ index: 0, offset: 0 });
  const { cells } = editor.view;
  const inputs = useMemo(() => {
    const data = new Map(cells.map((cell) => [cellKey(cell.row, cell.col), cell]));
    return order.map(({ row, col }) => spellingInput(data.get(cellKey(row, col))));
  }, [cells, order]);
  const issue = useMemo(
    () => nextIssue(inputs, cursor, dictionary, ignored),
    [inputs, cursor, dictionary, ignored],
  );
  const alternatives = useMemo(
    () => (issue ? dictionary.suggestions(issue.word) : []),
    [dictionary, issue],
  );
  const [pick, setPick] = useState<{ issue: typeof issue; value: string }>();
  const suggestion = (pick?.issue === issue && pick?.value) || alternatives[0] || '';
  const current = issue && order[issue.index];
  const done = issue === undefined;
  if (done && cursor.index < order.length) setCursor({ index: order.length, offset: 0 });

  useEffect(() => {
    region.current?.focus();
  }, []);
  useEffect(() => {
    if (current) editor.goToCell.current?.(current);
  }, [current, editor.goToCell]);
  useEffect(() => {
    if (issue) mark.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [issue]);
  useEffect(() => {
    if (done) complete.current?.focus();
  }, [done]);

  if (!issue)
    return (
      <div className="sheet-spelling-done" ref={complete} role="status" tabIndex={-1}>
        <h3>All spellings are perfect.</h3>
        <span>
          <Icon icon="checkmark" size={44} />
        </span>
        <p>Spell Check complete. You are good to go!</p>
      </div>
    );

  const { input, at, word, index } = issue;
  const end = at + word.length;

  function ignore(all: boolean, persist = false) {
    if (persist) dictionary.acceptWord(word);
    else if (all) setIgnored(new Set([...ignored, dictionary.normalizeWord(word)]));
    setCursor({ index, offset: end });
  }

  const change = (all: boolean) => {
    const edits: Op[] = [];
    let offset = 0;
    const year = new Date().getFullYear();
    const indices = all ? order.keys() : [index];
    for (const cellIndex of indices) {
      const cell = order[cellIndex];
      const previous = inputs[cellIndex];
      if (!cell || !previous) continue;
      const replacement = replaceWord(previous, issue, suggestion, dictionary, all);
      if (replacement.input === previous) continue;
      // A corrected date such as "June 5" is still text.
      const recognized =
        /\d/.test(replacement.input) && formattedEntryDisplay(replacement.input, undefined, year);
      if (cellIndex === index) offset = replacement.offset + (recognized ? 1 : 0);
      edits.push({
        type: 'setCell',
        sheet: editor.sheet,
        ...cell,
        input: recognized ? "'" + replacement.input : replacement.input,
      });
    }
    if (edits.length && editor.apply(edits)) setCursor({ index, offset });
  };

  return (
    <section className="sheet-spelling" aria-label="Spelling check" ref={region} tabIndex={-1}>
      <div className="sheet-spelling-fields">
        <span id={dictionaryLabel}>Not in Dictionary</span>
        <div className="sheet-spelling-context" role="group" aria-labelledby={dictionaryLabel}>
          {input.slice(input.startsWith("'") ? 1 : 0, at)}
          <mark ref={mark}>{word}</mark>
          {input.slice(end)}
        </div>
        <div className="sheet-spelling-suggestions">
          <span id={suggestionsLabel}>Suggestions</span>
          <Select
            value={suggestion}
            disabled={alternatives.length === 0}
            aria-labelledby={suggestionsLabel}
            onChange={({ currentTarget }) => setPick({ issue, value: currentTarget.value })}
          >
            {alternatives.length ? (
              alternatives.map((alternative) => <option key={alternative}>{alternative}</option>)
            ) : (
              <option value="">No suggestions</option>
            )}
          </Select>
        </div>
        <div className="x-pane-buttons">
          <button type="button" title="Ignore Once" onClick={() => ignore(false)}>
            Ignore
          </button>
          <button type="button" onClick={() => ignore(true)}>
            Ignore All
          </button>
          <button type="button" onClick={() => ignore(true, true)}>
            Add to Dictionary
          </button>
        </div>
        <div className="x-pane-buttons">
          <button type="button" disabled={!suggestion} onClick={() => change(false)}>
            Change
          </button>
          <button type="button" disabled={!suggestion} onClick={() => change(true)}>
            Change All
          </button>
        </div>
      </div>
      <div className="sheet-spelling-language">
        <span>Dictionary Language</span>
        <Select aria-label="Dictionary Language">
          <option>English (U.S.)</option>
        </Select>
      </div>
    </section>
  );
}
