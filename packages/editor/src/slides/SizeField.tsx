// The ribbon's Width and Height fields (SLIDES-RIBBON-009), as PowerPoint for the web's Shape
// and Picture tabs have them (`215-picture-size-fields.png`): an icon, the label, and the size
// in inches with two decimals and ", with spin arrows. An arrow, or ↑ and ↓ in the field, moves
// to the next tenth of an inch (3.11" → 3.20" → 3.10"); a typed size may be in inches, cm, mm
// or pt.
import { useState } from 'react';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { PX_PER_INCH } from './shapeCommands.ts';
import './size-field.css';

const PER_INCH: Record<string, number> = { '': 1, '"': 1, in: 1, cm: 2.54, mm: 25.4, pt: 72 };

/** A typed size in px, or `undefined` when it is not one. */
export function parseSize(text: string): number | undefined {
  const m = /^\s*(\d*\.?\d+)\s*("|in|cm|mm|pt)?\s*$/i.exec(text);
  if (!m?.[1]) return undefined;
  const per = PER_INCH[(m[2] ?? '').toLowerCase()];
  return per ? (Number.parseFloat(m[1]) / per) * PX_PER_INCH : undefined;
}

/** A size in inches as the field shows it. */
export function formatSize(px: number): string {
  return `${(px / PX_PER_INCH).toFixed(2)}"`;
}

/** The size one step up or down: the next tenth of an inch. */
export function stepSize(px: number, by: 1 | -1): number {
  const tenths = Math.round((px / PX_PER_INCH) * 100) / 10;
  const next = by > 0 ? Math.floor(tenths + 1e-6) + 1 : Math.ceil(tenths - 1e-6) - 1;
  return (Math.max(next, 0) / 10) * PX_PER_INCH;
}

export function SizeField({
  side,
  label = side === 'width' ? 'Width' : 'Height',
  px,
  onCommit,
}: {
  side: 'width' | 'height';
  /** The input's name, when not the shown label. */
  label?: string;
  /** The size, or `undefined` when there is nothing to size. */
  px: number | undefined;
  onCommit: (px: number) => void;
}) {
  const value = px === undefined ? '' : formatSize(px);
  return <SizeInput key={value} side={side} label={label} px={px} onCommit={onCommit} />;
}

function SizeInput({
  side,
  label,
  px,
  onCommit,
}: {
  side: 'width' | 'height';
  label: string;
  px: number | undefined;
  onCommit: (px: number) => void;
}) {
  const value = px === undefined ? '' : formatSize(px);
  const [draft, setDraft] = useState(value);
  const shown = side === 'width' ? 'Width' : 'Height';
  const disabled = px === undefined;
  const commit = () => {
    const next = parseSize(draft);
    if (draft !== value && next !== undefined && next > 0) onCommit(next);
    else setDraft(value);
  };
  const step = (by: 1 | -1) => {
    const next = px === undefined ? undefined : stepSize(px, by);
    if (next !== undefined && next > 0) onCommit(next);
  };
  return (
    <label className="sl-size-field">
      <Icon icon={`size:${side}`} />
      <span>{shown}</span>
      <span className="sl-size-spin">
        <input
          aria-label={label}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') setDraft(value);
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              step(e.key === 'ArrowUp' ? 1 : -1);
            } else return;
            e.stopPropagation();
          }}
        />
        {/* Mouse-only, as a number field's spinners: ↑ and ↓ in the field do the same. */}
        <span className="sl-size-arrows" aria-hidden="true">
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => step(1)}
          >
            <Icon icon="chevron-up" size={10} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => step(-1)}
          >
            <Icon icon="chevron-down" size={10} />
          </button>
        </span>
      </span>
    </label>
  );
}
