// A choice in a field's look (spec/canvas/stage.md, "The look"): a native select, 28 px, grey
// fill, its label inside at the left and a chevron at the right; and a checkbox row. Values the
// list does not hold show as they are; differing values read "Mixed".
import type { ReactNode } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { MIXED } from './Field.tsx';
import './ui.css';

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  /** A heading the option sits under (`optgroup`). */
  group?: string | undefined;
};
export type SelectGroup<T extends string> = { label: string; options: SelectOption<T>[] };

export function Select<T extends string>({
  label,
  title,
  value,
  options,
  disabled,
  className,
  onChange,
  onChoose,
}: {
  /** Inside the field at the left: a word or an icon. */
  label?: ReactNode;
  /** The accessible name (the label's text when it is a string). */
  title?: string | undefined;
  /** The value, `'mixed'` for differing values, `undefined` for none. */
  value: string | undefined;
  options: readonly (SelectOption<T> | SelectGroup<T>)[];
  disabled?: boolean | undefined;
  className?: string | undefined;
  onChange?: ((value: T) => void) | undefined;
  /** The same as `onChange`. */
  onChoose?: ((value: T) => void) | undefined;
}) {
  // Groups given either way: as `SelectGroup`s, or by each option's `group`.
  const groups = new Map<string | undefined, SelectOption<T>[]>();
  for (const o of options) {
    if ('options' in o) groups.set(o.label, [...(groups.get(o.label) ?? []), ...o.options]);
    else groups.set(o.group, [...(groups.get(o.group) ?? []), o]);
  }
  const flat = [...groups.values()].flat();
  const known = flat.some((o) => o.value === value);
  const shown = value === 'mixed' && !known ? '\u0000mixed' : (value ?? '');
  return (
    <label
      className={className ? `cv-ui-field cv-ui-select ${className}` : 'cv-ui-field cv-ui-select'}
      data-disabled={disabled || undefined}
    >
      {label !== undefined ? <span className="cv-ui-field-label">{label}</span> : null}
      <select
        aria-label={title ?? (typeof label === 'string' ? label : undefined)}
        value={shown}
        disabled={disabled}
        onChange={(e) => {
          const next = flat.find((o) => o.value === e.currentTarget.value);
          if (!next) return;
          onChange?.(next.value);
          onChoose?.(next.value);
        }}
      >
        {shown === '\u0000mixed' ? (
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
            <optgroup key={`g:${group}`} label={group}>
              {list.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      <span className="cv-ui-select-chevron" aria-hidden="true">
        <Icon icon="chevron-down" size={12} />
      </span>
    </label>
  );
}

/** A checkbox with its words, on a 28 px row. */
export function Check({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean | undefined;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="cv-ui-check" data-disabled={disabled || undefined}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
