import type { DocObject } from '@usual-office/core';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { openDialog, RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { typeText } from '../edits.ts';
import type { Place } from '../model.ts';
import { docView } from '../docState.ts';
import { insertEdit, insertTarget, insertionMarks } from './insertEdit.ts';
import { equationMath, linearEquation, linearText } from './math.ts';

type Equation = Extract<DocObject, { kind: 'equation' }>;
export function MathPreview({
  omml,
  namespaces,
}: {
  omml: string;
  namespaces?: Record<string, string> | undefined;
}) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    host.current?.replaceChildren(equationMath(omml, namespaces));
  }, [omml, namespaces]);
  return <span ref={host} />;
}
const examples = [
  ['Quadratic formula', 'x=(-b±√(b^2-4ac))/2a'],
  ['Pythagorean theorem', 'a^2+b^2=c^2'],
  ['Area of a circle', 'A=πr^2'],
] as const;

export function openEquation(existing?: Equation, place?: Place) {
  const target = insertTarget();
  if (!target || docView().mode === 'Viewing') return;
  const selection = place
    ? { anchor: place, focus: { ...place, at: place.at + 1 } }
    : target.selection;
  openDialog((close) => (
    <EquationDialog
      existing={existing}
      close={close}
      save={(object) => {
        if (!existing) {
          insertEdit((index, _id, at) =>
            typeText(index, at, '\uFFFC', { ...insertionMarks(index, at), object }),
          );
          return;
        }
        const edit = typeText(target.index, selection, '\uFFFC', {
          ...insertionMarks(target.index, selection),
          object,
        });
        if (edit) target.finder.perform(edit);
      }}
    />
  ));
}
function EquationDialog({
  existing,
  close,
  save,
}: {
  existing: Equation | undefined;
  close: () => void;
  save: (object: Equation) => void;
}) {
  const [initial] = useState(() =>
    existing
      ? (existing.linear ?? linearText(equationMath(existing.omml, existing.namespaces)))
      : '',
  );
  const [input, setInput] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => {
    try {
      return { omml: existing && input === initial ? existing.omml : linearEquation(input) };
    } catch (error) {
      return { error: String(error instanceof Error ? error.message : error) };
    }
  }, [existing, initial, input]);
  return (
    <RibbonDialog
      title="Equation"
      shortcutLabel="Equation"
      close={close}
      action={existing ? 'OK' : 'Insert'}
      disabled={!input.trim() || !preview.omml}
      submit={() => {
        if (preview.omml && (!existing || input !== initial))
          save({ kind: 'equation', linear: input, omml: preview.omml });
        close();
      }}
    >
      <label>
        Equation{' '}
        <input ref={field} autoFocus value={input} onChange={(e) => setInput(e.target.value)} />
      </label>
      <div className="equation-preview" aria-label="Equation preview">
        {preview.omml ? (
          <MathPreview
            omml={preview.omml}
            namespaces={input === initial ? existing?.namespaces : undefined}
          />
        ) : (
          <small>{preview.error}</small>
        )}
      </div>
      <label>
        Common equations{' '}
        <select
          value=""
          onChange={(e) => {
            setInput(e.target.value);
            field.current?.focus();
          }}
        >
          <option value="">Choose an equation</option>
          {examples.map(([name, text]) => (
            <option key={name} value={text}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="equation-symbols" aria-label="Equation symbols">
        {[...'±√π∞αβθ≤≥≠×÷'].map((symbol) => (
          <button
            type="button"
            key={symbol}
            onClick={() => {
              const start = field.current?.selectionStart ?? input.length,
                end = field.current?.selectionEnd ?? start;
              setInput(input.slice(0, start) + symbol + input.slice(end));
              requestAnimationFrame(() => {
                field.current?.focus();
                field.current?.setSelectionRange(start + symbol.length, start + symbol.length);
              });
            }}
          >
            {symbol}
          </button>
        ))}
      </div>
    </RibbonDialog>
  );
}
