// What Sheets shows under a formula being edited: the functions and tables whose names start
// with what is typed, or a table's columns in its brackets (Suggestions), and the help of the function whose parentheses the caret is in, with the
// argument being typed in bold. Both sit under the cell being edited, or under the formula bar
// when the edit is there.

import { Fragment, useLayoutEffect, useRef } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { SheetIcon } from '../SheetIcon.tsx';
import { argumentIndex, type FunctionInfo, type Suggestion, syntaxParts } from './catalog.ts';
import { argumentHelp, FORMULA_FEEDBACK, functionExample, helpLink } from './functionHelp.ts';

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
  onDismissHelp,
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
  onDismissHelp: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLDivElement>(null);

  // Placed after each render: the grid renders again when it scrolls.
  useLayoutEffect(() => {
    const el = box.current;
    const at = anchor()?.getBoundingClientRect();
    if (el === null || at === undefined) return;
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const { width, height } = el.getBoundingClientRect();
    const below = at.bottom + 2 + height <= innerHeight;
    el.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
    el.style.top = `${below ? at.bottom + 2 : Math.max(4, at.top - height - 2)}px`;
  });

  if (suggestions.length === 0 && help === undefined) return null;
  return (
    <div ref={box} className="formula-assist">
      {help === undefined ? null : (
        <FunctionHelp
          {...help}
          collapsed={collapsed}
          onToggle={onToggleHelp}
          onDismiss={onDismissHelp}
        />
      )}
      {suggestions.length === 0 ? null : (
        <div className="formula-suggestions" data-autosum={autoSum || undefined}>
          <div className="formula-suggestion-scroll" role="listbox" aria-label="Suggestions">
            {suggestions.map((info, i) => (
              <div
                key={`${info.group}:${info.name}`}
                ref={i === chosen ? selected : undefined}
                role="option"
                aria-selected={i === chosen}
                aria-label={info.name}
                onPointerDown={(e) => {
                  // The keyboard stays in the formula.
                  e.preventDefault();
                  onChoose(info);
                }}
              >
                <Icon
                  icon={
                    autoSum
                      ? 'more-functions'
                      : info.group === 'Functions'
                        ? 'fx'
                        : info.group === 'Names'
                          ? 'formulas:name-manager'
                          : 'formulas:table-name'
                  }
                  size={16}
                />
                <span className="formula-suggestion-name">
                  <b>{info.name.slice(0, typed.length)}</b>
                  {info.name.slice(typed.length)}
                </span>
                {i === chosen && info.description !== '' ? (
                  <span className="formula-suggestion-about" title={info.description}>
                    {info.description}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
          {autoSum ? null : (
            <a
              className="formula-feedback"
              href={FORMULA_FEEDBACK}
              target="_blank"
              rel="noreferrer"
            >
              Give feedback
            </a>
          )}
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
  onDismiss,
}: Help & { collapsed: boolean; onToggle: () => void; onDismiss: () => void }) {
  const { name, args } = syntaxParts(info.syntax);
  const current = argumentIndex(args, argument);
  const example = functionExample(info.name);
  const details = args.flatMap((arg, index) => {
    const content = argumentHelp(info.name, arg);
    return content === undefined ? [] : [{ arg, index, content }];
  });
  return (
    <div className="formula-help" role="tooltip" aria-label={`${info.name} help`}>
      <div className="formula-help-head">
        <code>
          <a href={helpLink(name)} target="_blank" rel="noreferrer">
            {name}
          </a>
          (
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
        <button
          type="button"
          className="formula-help-toggle"
          aria-label="Close function help"
          onPointerDown={(e) => e.preventDefault()}
          onClick={onDismiss}
        >
          <Icon icon="dismiss" size={16} />
        </button>
      </div>
      {collapsed ? null : (
        <>
          <p>
            <strong>Description</strong>
            {info.description}
          </p>
          {example === undefined ? null : (
            <p>
              <strong>Example</strong>
              <code>{example}</code>
            </p>
          )}
          {details.length === 0 ? null : (
            <dl className="formula-help-arguments">
              {details.map(({ arg, index, content }) => (
                <div key={index} data-current={index === current || undefined}>
                  <dt>{arg}</dt>
                  <dd>{content}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="formula-help-links">
            <a href={helpLink(name)} target="_blank" rel="noreferrer">
              Learn more about {name}
            </a>
            <a href={FORMULA_FEEDBACK} target="_blank" rel="noreferrer">
              Give feedback
            </a>
          </div>
        </>
      )}
    </div>
  );
}
