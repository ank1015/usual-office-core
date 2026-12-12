// The links list of Edit Links (LINK-UI-004, LINK-SHEET-003), the document's and the sheet's:
// a list box of the links, one line each, chosen as rows are in Word's and Excel's links
// dialogs, with the commands stacked beside it.

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { LinkValue } from '@usual-office/core/links';
import './links.css';
import { spriteHref } from '../ui/assets.ts';

export type LinkRow = {
  /** Unique among the rows: what `selected` holds. */
  id: string;
  /** The source in the text form (LINK-REF-002). */
  shown: string;
  kind: LinkValue['type'] | undefined;
  /** When it was last resolved; 0 when never. */
  checked: number;
  /** Up to date, Out of date, or the error in words. */
  status: string;
  broken: boolean;
};

export type LinkCommand = { label: string; disabled: boolean; run: () => void };

const KIND = { text: 'Text', value: 'Value', table: 'Table', picture: 'Picture' } as const;

/** The time today, otherwise a short date (the year only when it is not this year's). */
function updated(time: number) {
  if (!time) return '—';
  const at = new Date(time),
    now = new Date();
  if (at.toDateString() === now.toDateString())
    return at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return at.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

export function LinksList({
  rows,
  selected,
  select,
  commands,
}: {
  rows: LinkRow[];
  selected: string[];
  select: (ids: string[]) => void;
  /** Word's order: Update Now, Open Source, Change Source where there is one, Break Link. */
  commands: LinkCommand[];
}) {
  const base = useId();
  const box = useRef<HTMLDivElement>(null);
  const first = rows.findIndex((r) => selected.includes(r.id));
  const [active, setActive] = useState(Math.max(first, 0));
  // Where a Shift-extended choice starts.
  const anchor = useRef(active);
  const current = Math.min(active, rows.length - 1);
  useEffect(() => {
    // The keyboard starts in the list, as Word's dialog does.
    box.current?.focus();
  }, []);
  useEffect(() => {
    box.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  const ids = (from: number, to: number) =>
    rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.id);

  function choose(i: number, how: { extend?: boolean; toggle?: boolean; move?: boolean } = {}) {
    const row = rows[i];
    if (!row) return;
    setActive(i);
    if (how.extend) select(ids(anchor.current, i));
    else if (how.toggle) {
      anchor.current = i;
      select(
        selected.includes(row.id) ? selected.filter((s) => s !== row.id) : [...selected, row.id],
      );
    } else if (!how.move) {
      anchor.current = i;
      select([row.id]);
    }
  }

  function onClick(event: MouseEvent, i: number) {
    choose(i, { extend: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  }

  function onKeyDown(event: KeyboardEvent) {
    const ctrl = event.ctrlKey || event.metaKey;
    const last = rows.length - 1;
    const to = {
      ArrowDown: Math.min(current + 1, last),
      ArrowUp: Math.max(current - 1, 0),
      Home: 0,
      End: last,
      PageDown: Math.min(current + 5, last),
      PageUp: Math.max(current - 5, 0),
    }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      choose(to, { extend: event.shiftKey, move: ctrl && !event.shiftKey });
    } else if (event.key === ' ') {
      event.preventDefault();
      choose(current, { toggle: ctrl, extend: event.shiftKey });
    } else if (ctrl && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      select(rows.map((r) => r.id));
    }
  }

  return (
    <div className="link-edit">
      <div className="link-edit-frame">
        <div className="link-edit-head" aria-hidden="true">
          <span>Source</span>
          <span>Type</span>
          <span>Updated</span>
          <span>Status</span>
        </div>
        <div
          ref={box}
          className="link-edit-box"
          role="listbox"
          aria-label="Links"
          aria-multiselectable="true"
          tabIndex={0}
          aria-activedescendant={rows.length ? `${base}-${current}` : undefined}
          onKeyDown={onKeyDown}
        >
          {rows.map((row, i) => (
            <div
              key={row.id}
              id={`${base}-${i}`}
              data-index={i}
              data-active={i === current || undefined}
              className="link-edit-row"
              role="option"
              aria-selected={selected.includes(row.id)}
              onClick={(event) => onClick(event, i)}
            >
              <span title={row.shown}>{row.shown}</span>
              <span>{row.kind ? KIND[row.kind] : '—'}</span>
              <span title={row.checked ? new Date(row.checked).toLocaleString() : undefined}>
                {updated(row.checked)}
              </span>
              <span className="link-edit-status" data-broken={row.broken || undefined}>
                {row.broken && (
                  // The Data tab's warning, which the document's own icons have none of.
                  <svg className="x-icon" width={16} height={16} aria-hidden="true">
                    <use href={spriteHref('data:alert-warning')} />
                  </svg>
                )}
                <span title={row.status}>{row.status}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="link-edit-actions">
        {commands.map((c) => (
          <button key={c.label} type="button" disabled={c.disabled} onClick={c.run}>
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
