// The chart editor's controls: text boxes that change the chart when left, selects, colour
// buttons, checkboxes, and the sections of the Customize tab.

import { type ReactNode, useId, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { ColorPicker } from '../toolbar/ColorPicker.tsx';

type FieldProps = {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  placeholder?: string;
};

/** A text box that changes the chart when it is left or Enter is pressed: one change per edit. */
export function Field(props: FieldProps) {
  // A change from elsewhere (undo, another field) starts it afresh.
  return <FieldInput key={props.value} {...props} />;
}

function FieldInput({ label, value, onCommit, placeholder }: FieldProps) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="chart-field"
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (draft !== value) onCommit(draft);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(value);
        }
      }}
    />
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <select
      className="chart-select"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value as T)}
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** A colour swatch that opens the app's colour picker. */
export function ColorButton({
  label,
  value,
  onPick,
  resetLabel,
  icon,
}: {
  label: string;
  value: string | undefined;
  onPick: (color: string | null) => void;
  /** The picker's first item, which sets no colour. */
  resetLabel?: string;
  icon?: string;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className={icon ? 'chart-color chart-color-tool' : 'chart-color'}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={(e) => {
          const el = popup.current;
          if (el === null) return;
          if (el.matches(':popover-open')) el.hidePopover();
          else el.showPopover({ source: e.currentTarget });
        }}
      >
        {icon ? (
          <>
            <Icon icon={icon} size={16} />
            <Icon icon="chevron-down" size={12} />
          </>
        ) : (
          <>
            <span className="chart-swatch" style={{ background: value ?? '#ffffff' }} />
            <span>{value ?? 'Default'}</span>
          </>
        )}
      </button>
      <div
        id={id}
        ref={popup}
        className="sheet-popup"
        role="dialog"
        aria-label={label}
        popover="auto"
      >
        <ColorPicker
          value={value}
          {...(resetLabel === undefined ? {} : { resetLabel })}
          onPick={(color) => {
            popup.current?.hidePopover();
            onPick(color);
          }}
        />
      </div>
    </>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="chart-row">
      <span className="chart-label">{label}</span>
      {children}
    </div>
  );
}

export function Section({
  title,
  children,
  initiallyOpen = false,
  toggle,
}: {
  title: string;
  /** Without any, the section is only its title (and toggle). */
  children?: ReactNode;
  initiallyOpen?: boolean;
  toggle?: { checked: boolean; onChange: (checked: boolean) => void };
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  const empty = children === undefined || children === null || children === false;
  return (
    <section className="chart-section">
      <div className="chart-section-heading">
        <button
          type="button"
          className="chart-section-head"
          disabled={empty}
          aria-expanded={empty ? undefined : open}
          aria-controls={empty ? undefined : id}
          onClick={() => setOpen(!open)}
        >
          <Icon icon={open ? 'chevron-down' : 'chevron-right'} size={12} />
          {title}
        </button>
        {toggle ? (
          <button
            type="button"
            role="switch"
            aria-label={title}
            aria-checked={toggle.checked}
            className="chart-section-toggle"
            onClick={() => toggle.onChange(!toggle.checked)}
          >
            <span />
          </button>
        ) : null}
      </div>
      {open && !empty ? (
        <div id={id} className="chart-section-body">
          {children}
        </div>
      ) : null}
    </section>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="chart-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      {label}
    </label>
  );
}

export function Cross() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3.5 3.5l7 7M10.5 3.5l-7 7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
