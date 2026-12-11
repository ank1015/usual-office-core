// Insert › Equation (DOCS-INSERT-009), as Word's Equation Tools: a pane, not a dialog. Its box
// takes the linear format and shows the equation as it is typed; "Insert on page" puts it at
// the caret (or, for an equation opened from the page, Update equation changes it). Below,
// Recent (the last ones inserted and common equations), Symbols (by group) and Structures (by
// kind, from a rail as Word's) each put their text into the box at its caret.

import { useMemo, useRef, useState } from 'react';

import { useEditor } from '../../editor/editor.tsx';
import { Select } from '../../editor/ribbon/Select.tsx';
import { MathPreview } from './Equation.tsx';
import { usePreference } from '../../host.tsx';
import {
  COMMON_EQUATIONS,
  RECENT_EQUATIONS,
  STRUCTURES,
  SYMBOL_GROUPS,
} from './equationGallery.ts';
import { linearEquation } from './math.ts';

const TABS = ['Recent', 'Symbols', 'Structures'] as const;
type Tab = (typeof TABS)[number];

/** A linear text drawn as its equation; text that does not read, as itself. */
function Drawn({ linear }: { linear: string }) {
  const omml = useMemo(() => {
    try {
      return linearEquation(linear);
    } catch {
      return undefined;
    }
  }, [linear]);
  return omml ? <MathPreview omml={omml} /> : <span>{linear}</span>;
}

function Tile({ linear, name, put }: { linear: string; name?: string; put: (t: string) => void }) {
  return (
    <button
      type="button"
      className="doc-eq-tile"
      aria-label={name ?? linear}
      data-tip={name ?? linear}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => put(linear)}
    >
      <Drawn linear={linear} />
    </button>
  );
}

export default function EquationPane({
  initial,
  existing,
  save,
}: {
  initial: string;
  existing: boolean;
  /** Puts the equation in the document; false when it could not. */
  save: (linear: string, omml: string) => boolean;
}) {
  const { focusEditor } = useEditor();
  const [input, setInput] = useState(initial);
  const [tab, setTab] = useState<Tab>('Structures');
  const [kind, setKind] = useState(0);
  const [group, setGroup] = useState(SYMBOL_GROUPS[0]?.name ?? '');
  const recent = usePreference(RECENT_EQUATIONS);
  const field = useRef<HTMLTextAreaElement>(null);
  const preview = useMemo(() => {
    if (!input.trim()) return {};
    try {
      return { omml: linearEquation(input) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [input]);

  /** Puts text into the box at its caret, replacing what is selected there. */
  function put(text: string) {
    const box = field.current;
    const start = box?.selectionStart ?? input.length;
    const end = box?.selectionEnd ?? start;
    setInput(input.slice(0, start) + text + input.slice(end));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  function insert() {
    if (!preview.omml) return;
    if (!save(input, preview.omml)) return;
    if (!existing) setInput('');
    // As Word's, the keyboard goes back to the page, after the equation; the pane stays open.
    focusEditor();
  }

  const structure = STRUCTURES[kind];
  const symbols = SYMBOL_GROUPS.find((g) => g.name === group) ?? SYMBOL_GROUPS[0];
  return (
    <div className="doc-eq">
      <div className="doc-eq-box">
        <textarea
          ref={field}
          aria-label="Equation"
          placeholder="Type an equation, as x=(-b±√(b^2-4ac))/2a"
          rows={1}
          autoFocus
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              insert();
            }
          }}
        />
        <div className="doc-eq-preview" aria-label="Equation preview" aria-live="polite">
          {preview.omml ? (
            <MathPreview omml={preview.omml} />
          ) : preview.error ? (
            <small role="alert">{preview.error}</small>
          ) : null}
        </div>
      </div>
      <button type="button" className="doc-eq-insert" disabled={!preview.omml} onClick={insert}>
        {existing ? 'Update equation' : 'Insert on page'}
      </button>
      <div className="doc-eq-tabs" role="tablist" aria-label="Equation tools">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="doc-eq-panel" role="tabpanel" aria-label={tab}>
        {tab === 'Recent' ? (
          <div className="doc-eq-section">
            {recent.length > 0 && (
              <>
                <h3>Recently Used</h3>
                <div className="doc-eq-tiles" data-wide="">
                  {recent.map((linear) => (
                    <Tile key={linear} linear={linear} put={setInput} />
                  ))}
                </div>
              </>
            )}
            <h3>Common Equations</h3>
            <div className="doc-eq-tiles" data-wide="">
              {COMMON_EQUATIONS.map(([name, linear]) => (
                <Tile key={name} name={name} linear={linear} put={setInput} />
              ))}
            </div>
          </div>
        ) : tab === 'Symbols' ? (
          <div className="doc-eq-section">
            <Select
              label="Symbol group"
              value={group}
              options={SYMBOL_GROUPS.map((g) => g.name)}
              onChange={setGroup}
            />
            <div className="doc-eq-symbols">
              {[...(symbols?.symbols ?? '')].map((symbol) => (
                <button
                  key={symbol}
                  type="button"
                  aria-label={symbol}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => put(symbol)}
                >
                  {symbol}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="doc-eq-structures">
            <div className="doc-eq-rail" role="tablist" aria-label="Structures">
              {STRUCTURES.map((s, i) => (
                <button
                  key={s.name}
                  type="button"
                  role="tab"
                  aria-label={s.name}
                  data-tip={s.name}
                  aria-selected={kind === i}
                  onClick={() => setKind(i)}
                >
                  <Drawn linear={s.icon} />
                </button>
              ))}
            </div>
            <div className="doc-eq-section">
              <h3>{structure?.name}</h3>
              <div className="doc-eq-tiles">
                {structure?.items.map((linear) => (
                  <Tile key={linear} linear={linear} put={put} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
