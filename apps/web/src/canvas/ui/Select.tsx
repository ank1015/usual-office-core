// A choice in one grey field, as Figma's dropdowns are (spec/canvas/stage.md, "The look"): the
// label inside at the left, the value, a chevron. A native `select`, so the keyboard and the
// accessible name come with it. Values the list does not hold show as they are; differing values
// read "Mixed".
import type { ReactNode } from 'react';

import { MIXED } from './Field.tsx';
import './ui.css';

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  /** A heading the option sits under (`optgroup`). */
  group?: string | undefined;
};

export function Select<T extends string>({
  label,
  title,
  value,
  options,
  disabled,
  className,
  onChange,
}: {
  label?: ReactNode;
  /** The accessible name. */
  title: string;
  /** The value, `'mixed'` for differing values, `undefined` for none. */
  value: string | 'mixed' | undefined;
  options: readonly SelectOption<T>[];
  disabled?: boolean | undefined;
  className?: string | undefined;
  onChange: (value: T) => void;
}) {
  const known = options.some((o) => o.value === value);
  const shown = value === 'mixed' ? '\u0000mixed' : (value ?? '');
  const groups = new Map<string | undefined, SelectOption<T>[]>();
  for (const o of options) groups.set(o.group, [...(groups.get(o.group) ?? []), o]);
  return (
    <label
      className={className ? `cv-ui-field cv-ui-select ${className}` : 'cv-ui-field cv-ui-select'}
      data-disabled={disabled || undefined}
    >
      {label !== undefined ? <span className="cv-ui-field-label">{label}</span> : null}
      <select
        aria-label={title}
        value={shown}
        disabled={disabled}
        onChange={(e) => {
          const next = options.find((o) => o.value === e.currentTarget.value);
          if (next) onChange(next.value);
        }}
      >
        {value === 'mixed' ? (
          <option value={'\u0000mixed'} disabled>
            {MIXED}
          </option>
        ) : !known ? (
          <option value={shown} disabled>
            {value ?? ''}
          </option>
        ) : null}
        {[...groups].map(([group, list]) =>
          group === undefined ? (
            list.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))
          ) : (
            <optgroup key={group} label={group}>
              {list.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      <svg className="cv-ui-select-chevron" width="8" height="8" aria-hidden="true">
        <path d="M1.5 3L4 5.5L6.5 3" fill="none" stroke="currentColor" strokeLinecap="round" />
      </svg>
    </label>
  );
}
