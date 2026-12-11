import type { Sheets } from '@usual-office/core/sheets';
import { useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { sheetPrefix } from '../formula/tokens.ts';
import { RibbonField } from '../../editor/ribbon/controls.tsx';
import { Select } from '../ribbon/Select.tsx';
import { navigateTo } from './navigation.ts';
import { referenceText, resolveName, resolveReference } from './reference.ts';
import { openDialog } from '../ribbon/hosts.tsx';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';
import { type InScope, perEditor } from '../scope.ts';
import { findIsBuiltIn } from '../panels.ts';

type History = { input: string; entries: string[] };
/** What was gone to, by workbook: each editor's own. */
const recentOf = perEditor(() => new WeakMap<Sheets, History>());
const LIMIT = 10;

function GoToDialog({ close }: { close: () => void }) {
  const editor = useEditor();
  const { workbook, sheets } = editor;
  const history = recentOf(editor).get(workbook);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(history?.input ?? '');
  const [sheet, setSheet] = useState(editor.sheet);
  const [invalid, setInvalid] = useState(false);
  const [choice, setChoice] = useState<string>();
  const visible = sheets.filter((s) => !s.hidden);
  const names = workbook.definedNames();
  const options = names.flatMap((name) => {
    const scope = visible.find((s) => s.id === name.scope);
    if (name.scope !== undefined && !scope) return [];
    if (!resolveName(editor, name, names)) return [];
    // Qualify sheet-local names when necessary to distinguish them from workbook names.
    const shadows = names.some(
      (n) => n.scope === undefined && n.name.toLowerCase() === name.name.toLowerCase(),
    );
    const label =
      scope && (scope.id !== sheet || shadows) ? sheetPrefix(scope.name) + name.name : name.name;
    return [{ key: name.id, label, name }];
  });

  function edit(value: string, key?: string) {
    setText(value);
    setChoice(key);
    setInvalid(false);
  }

  function submit() {
    const named = options.find((o) => o.key === choice);
    const target =
      named === undefined
        ? resolveReference({ workbook, sheets, sheet }, text, names)
        : resolveName(editor, named.name, names);
    const name = sheets.find((s) => s.id === target?.sheet)?.name;
    if (!target || name === undefined) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    const label = referenceText(name, target.range);
    const entries = [label, ...(history?.entries ?? []).filter((entry) => entry !== label)];
    recentOf(editor).set(workbook, { input: text.trim(), entries: entries.slice(0, LIMIT) });
    close();
    navigateTo(editor, target);
  }

  return (
    <RibbonDialog title="Go To" action="OK" close={close} submit={submit} className="go-to-dialog">
      <RibbonField label="Range:">
        <input
          ref={input}
          value={text}
          placeholder="Enter a range or cell value"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'go-to-error' : undefined}
          onChange={(e) => edit(e.currentTarget.value)}
        />
      </RibbonField>
      {invalid && (
        <p id="go-to-error" role="alert" aria-label="Reference isn't valid">
          Enter a format like 'A1' or 'Sheet1!A1' or 'Sheet1!NamedRange' for the location.
        </p>
      )}
      <RibbonField label="Sheet:">
        <Select
          value={sheet}
          onChange={(e) => {
            setSheet(e.currentTarget.value);
            setChoice(undefined);
            setInvalid(false);
          }}
        >
          {visible.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </RibbonField>
      {options.length > 0 || history?.entries.length ? (
        <div className="ribbon-list" role="group" aria-label="Names and recent references">
          {options.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={choice === key}
              onClick={() => edit(label, key)}
            >
              {label}
            </button>
          ))}
          {history?.entries.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={text === entry}
              onClick={() => edit(entry)}
            >
              {entry}
            </button>
          ))}
        </div>
      ) : null}
    </RibbonDialog>
  );
}

/** Go To (Ctrl+G): none while a host replaces the built-in Find (extensions/builtIns.ts). */
export function openGoTo(scope: InScope) {
  if (!findIsBuiltIn(scope)) return;
  openDialog(scope, (close) => <GoToDialog close={close} />);
}
