// A choice in a field's look (spec/canvas/stage.md, "The look"): a native select, 28 px, grey
// fill, its label inside at the left and a chevron at the right; and a checkbox row.
import type { ReactNode } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import './ui.css';

export type SelectOption<T extends string> = { value: T; label: string };
export type SelectGroup<T extends string> = { label: string; options: SelectOption<T>[] };

export function Select<T extends string>({
  label,
  title,
  value,
  options,
  disabled,
  className,
  onChoose,
}: {
  /** Inside the field at the left: a word or an icon. */
  label?: ReactNode;
  /** The accessible name (the label's text when it is a string). */
  title?: string | undefined;
  value: T;
  options: readonly (SelectOption<T> | SelectGroup<T>)[];
  disabled?: boolean | undefined;
  className?: string | undefined;
  onChoose: (value: T) => void;
}) {
  return (
    <label
      className={className ? `cv-ui-field cv-ui-select ${className}` : 'cv-ui-field cv-ui-select'}
      data-disabled={disabled || undefined}
    >
      {label !== undefined ? <span className="cv-ui-field-label">{label}</span> : null}
      <select
        aria-label={title ?? (typeof label === 'string' ? label : undefined)}
        value={value}
        disabled={disabled}
        onChange={(e) => onChoose(e.currentTarget.value as T)}
      >
        {options.map((o) =>
          'options' in o ? (
            <optgroup key={`g:${o.label}`} label={o.label}>
              {o.options.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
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
