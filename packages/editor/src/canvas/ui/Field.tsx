// Fields (spec/canvas/stage.md, "The look"; CANVAS-EDIT-011's commits): 28 px tall, a light grey
// fill and no border until hovered or focused, the label and unit inside. Enter, Tab or leaving
// the field commits; Escape puts it back. A field whose values differ reads "Mixed".
import { useRef, useState, type ReactNode } from 'react';

import './ui.css';

export const MIXED = 'Mixed';

type Shared = {
  /** Inside the field at the left: a letter, a word or an icon. */
  label?: ReactNode;
  /** The accessible name (the label's text when it is a string). */
  title?: string | undefined;
  /** Inside the field at the right: "px", "%", "°". */
  unit?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
};

function nameOf(title: string | undefined, label: ReactNode): string | undefined {
  return title ?? (typeof label === 'string' ? label : undefined);
}

/** The draft of a field being typed in; `undefined` shows the value. */
function useDraft(shown: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState<string>();
  const done = (e?: React.FocusEvent<HTMLInputElement>) => {
    if (e && escaped(e.currentTarget)) return setDraft(undefined);
    if (draft !== undefined && draft !== shown) commit(draft);
    setDraft(undefined);
  };
  return { draft, setDraft, done };
}

function keys(e: React.KeyboardEvent<HTMLInputElement>, done: () => void, undo: () => void) {
  if (e.key === 'Enter') {
    e.preventDefault();
    done();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    undo();
    leave(e.currentTarget);
  }
}

// By element: each editor's fields are its own.
const leaving = new WeakSet<HTMLInputElement>();

/** Gives the canvas the keys back after Escape, at once, so the next shortcut reaches it. The
 *  blur this causes commits nothing (see `escaped`). */
export function leave(input: HTMLInputElement) {
  leaving.add(input);
  input.blur();
  leaving.delete(input);
}

/** Whether a blur is the one `leave` caused: the draft is dropped, not committed. */
export function escaped(input: HTMLInputElement): boolean {
  return leaving.has(input);
}

/** A text field. */
export function Field({
  label,
  title,
  unit,
  value,
  mixed,
  placeholder,
  disabled,
  className,
  onCommit,
}: Shared & {
  value: string;
  mixed?: boolean | undefined;
  placeholder?: string | undefined;
  onCommit: (text: string) => void;
}) {
  const shown = mixed ? '' : value;
  const { draft, setDraft, done } = useDraft(shown, onCommit);
  return (
    <label
      className={className ? `cv-ui-field ${className}` : 'cv-ui-field'}
      data-disabled={disabled || undefined}
    >
      {label !== undefined ? <span className="cv-ui-field-label">{label}</span> : null}
      <input
        aria-label={nameOf(title, label)}
        value={draft ?? shown}
        placeholder={mixed ? MIXED : placeholder}
        disabled={disabled}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) =>
          keys(
            e,
            () => done(),
            () => setDraft(undefined),
          )
        }
      />
      {unit ? <span className="cv-ui-field-unit">{unit}</span> : null}
    </label>
  );
}

export type ScrubPhase = 'move' | 'end' | 'cancel';

/** A number as a field shows it: at most `precision` decimals, no "−0". */
export function formatNumber(value: number, precision = 2): string {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** A typed number: "12", "12px", "−4", "1,5" → 1.5; `undefined` for anything else. */
export function parseNumber(text: string, unit?: string): number | undefined {
  let t = text.trim().replace('−', '-').replace(',', '.');
  if (unit && t.toLowerCase().endsWith(unit.toLowerCase())) t = t.slice(0, -unit.length).trim();
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
  return Number(t);
}

function clamp(value: number, min: number | undefined, max: number | undefined): number {
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));
}

/**
 * A number field. Dragging its label scrubs the value (a step per pixel, ⇧ ten): `onScrub` gets
 * each value and then `end` or `cancel` (Escape), for one batch at release; without `onScrub`,
 * the release commits. ↑ and ↓ step it (⇧ by ten). An empty field calls `onClear`, if given.
 */
export function NumberField({
  label,
  title,
  unit,
  value,
  step = 1,
  min,
  max,
  precision = 2,
  disabled,
  className,
  onCommit,
  onScrub,
  onClear,
}: Shared & {
  value: number | 'mixed' | undefined;
  step?: number;
  min?: number;
  max?: number;
  precision?: number;
  onCommit: (value: number) => void;
  onScrub?: (value: number, phase: ScrubPhase) => void;
  onClear?: () => void;
}) {
  const mixed = value === 'mixed';
  const shown = typeof value === 'number' ? formatNumber(value, precision) : '';
  const [scrubbing, setScrubbing] = useState<number>();
  const commitText = (text: string) => {
    if (text.trim() === '') {
      onClear?.();
      return;
    }
    const n = parseNumber(text, unit);
    if (n !== undefined) onCommit(clamp(n, min, max));
  };
  const { draft, setDraft, done } = useDraft(shown, commitText);
  const press = useRef<{ x: number; start: number } | undefined>(undefined);
  const scrubbed = useRef(false);

  function scrub(e: React.PointerEvent<HTMLSpanElement>) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const start = typeof value === 'number' ? value : 0;
    press.current = { x: e.clientX, start };
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let last = start;
    let moved = false;
    const move = (m: PointerEvent) => {
      const at = press.current;
      if (!at) return;
      const dx = m.clientX - at.x;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      const next = clamp(at.start + Math.round(dx) * step * (m.shiftKey ? 10 : 1), min, max);
      if (next === last) return;
      last = next;
      setScrubbing(next);
      onScrub?.(next, 'move');
    };
    const finish = (phase: 'end' | 'cancel') => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape, true);
      press.current = undefined;
      setScrubbing(undefined);
      scrubbed.current = moved;
      if (!moved) return;
      if (onScrub) onScrub(phase === 'end' ? last : start, phase);
      else if (phase === 'end' && last !== start) onCommit(last);
    };
    const up = () => finish('end');
    const cancel = () => finish('cancel');
    const escape = (k: KeyboardEvent) => {
      if (k.key !== 'Escape') return;
      k.preventDefault();
      k.stopPropagation();
      finish('cancel');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape, true);
  }

  return (
    <label
      className={className ? `cv-ui-field ${className}` : 'cv-ui-field'}
      data-disabled={disabled || undefined}
      data-scrubbing={scrubbing !== undefined || undefined}
    >
      {label !== undefined ? (
        <span
          className="cv-ui-field-label"
          data-scrub={disabled ? undefined : ''}
          onPointerDown={scrub}
          onClick={(e) => {
            // A scrub's release is not a click on the label: the field keeps out of the keyboard.
            if (scrubbed.current) e.preventDefault();
            scrubbed.current = false;
          }}
        >
          {label}
        </span>
      ) : null}
      <input
        aria-label={nameOf(title, label)}
        inputMode="decimal"
        value={scrubbing !== undefined ? formatNumber(scrubbing, precision) : (draft ?? shown)}
        placeholder={mixed ? MIXED : undefined}
        disabled={disabled}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && typeof value === 'number') {
            e.preventDefault();
            const by = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setDraft(undefined);
            onCommit(clamp(value + by, min, max));
            return;
          }
          keys(
            e,
            () => done(),
            () => setDraft(undefined),
          );
        }}
      />
      {unit ? <span className="cv-ui-field-unit">{unit}</span> : null}
    </label>
  );
}
