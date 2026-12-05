// What Sheets shows under a formula being edited: the functions and tables whose names start
// with what is typed, or a table's columns in its brackets (Suggestions), and the help of the function whose parentheses the caret is in, with the
// argument being typed in bold. Both sit under the cell being edited, or under the formula bar
// when the edit is there.

import { Fragment, useLayoutEffect, useRef } from 'react';

import { Icon } from '../ribbon/Icon.tsx';
import { SheetIcon } from '../SheetIcon.tsx';
import { argumentIndex, type FunctionInfo, type Suggestion, syntaxParts } from './catalog.ts';

export type Help = { info: FunctionInfo; argument: number };

export function FormulaAssist({
  anchor,
  typed,
  suggestions,
  chosen,
  autoSum,
  onChoose,
  help,
  collapsed,
  onToggleHelp,
}: {
  /** Where to show it: under this element's box. */
  anchor: () => Element | null | undefined;
  typed: string;
  suggestions: Suggestion[];
  chosen: number;
  autoSum: boolean;
  onChoose: (suggestion: Suggestion) => void;
  help: Help | undefined;
  collapsed: boolean;
  onToggleHelp: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);

  // Placed after each render: the grid renders again when it scrolls.
  useLayoutEffect(() => {
    const el = box.current;
    const at = anchor()?.getBoundingClientRect();
    if (el === null || at === undefined) return;
    const { width, height } = el.getBoundingClientRect();
    const below = at.bottom + 2 + height <= innerHeight;
    el.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
    el.style.top = `${below ? at.bottom + 2 : Math.max(4, at.top - height - 2)}px`;
  });

  if (suggestions.length === 0 && help === undefined) return null;
  return (
    <div ref={box} className="formula-assist">
      {help === undefined ? null : (
        <FunctionHelp {...help} collapsed={collapsed} onToggle={onToggleHelp} />
      )}
      {suggestions.length === 0 ? null : (
        <div
          className="formula-suggestions"
          data-autosum={autoSum || undefined}
          role="listbox"
          aria-label="Suggestions"
        >
          {suggestions.map((info, i) => (
            <Fragment key={`${info.group}:${info.name}`}>
              {autoSum || info.group === suggestions[i - 1]?.group ? null : (
                <div className="formula-assist-head">{info.group}</div>
              )}
              <div
                role="option"
                aria-selected={i === chosen}
                aria-label={info.name}
                onPointerDown={(e) => {
                  // The keyboard stays in the formula.
                  e.preventDefault();
                  onChoose(info);
                }}
              >
                {autoSum ? <Icon icon="more-functions" size={16} /> : null}
                <span className="formula-suggestion-name">
                  <b>{info.name.slice(0, typed.length)}</b>
                  {info.name.slice(typed.length)}
                </span>
                {!autoSum || i === chosen ? (
                  <span className="formula-suggestion-about">{info.description}</span>
                ) : null}
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function FunctionHelp({
  info,
  argument,
  collapsed,
  onToggle,
}: Help & { collapsed: boolean; onToggle: () => void }) {
  const { name, args } = syntaxParts(info.syntax);
  const current = argumentIndex(args, argument);
  return (
    <div className="formula-help" role="tooltip" aria-label={`${info.name} help`}>
      <div className="formula-help-head">
        <code>
          {name}(
          {args.map((arg, i) => (
            <Fragment key={i}>
              {i > 0 ? ', ' : null}
              {i === current ? <b>{arg}</b> : arg}
            </Fragment>
          ))}
          )
        </code>
        <button
          type="button"
          tabIndex={-1}
          className="formula-help-toggle"
          aria-label={collapsed ? 'Expand function help' : 'Collapse function help'}
          aria-expanded={!collapsed}
          onPointerDown={(e) => e.preventDefault()}
          onClick={onToggle}
        >
          <span style={{ display: 'inline-flex', rotate: collapsed ? '180deg' : undefined }}>
            <SheetIcon name="chev-up" size={16} />
          </span>
        </button>
      </div>
      {collapsed ? null : <p>{info.description}</p>}
    </div>
  );
}
