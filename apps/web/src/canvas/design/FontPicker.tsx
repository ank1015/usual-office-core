// The font family field (CANVAS-EDIT-016), as Figma's font picker: the field shows the family;
// it opens a list with a search box, the families in their groups (tokens, canvas fonts, the
// frame's, device, Google Fonts). The list draws only the rows in view, as it holds thousands.
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { placeUnder } from '../../editor/ribbon/menu.tsx';
import { MIXED, type SelectOption } from '../ui/index.ts';

const ROW = 24;
const HEIGHT = 320;
const OVERSCAN = 6;

type Row =
  | { kind: 'heading'; label: string }
  | { kind: 'option'; option: SelectOption<string>; index: number };

function rowsOf(options: readonly SelectOption<string>[]): Row[] {
  const rows: Row[] = [];
  let group: string | undefined;
  options.forEach((option, index) => {
    if (option.group !== undefined && option.group !== group)
      rows.push({ kind: 'heading', label: option.group });
    group = option.group;
    rows.push({ kind: 'option', option, index });
  });
  return rows;
}

export function FontPicker({
  title,
  value,
  options,
  disabled,
  onChange,
}: {
  title: string;
  value: string | undefined;
  options: readonly SelectOption<string>[];
  disabled?: boolean | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [scrolled, setScrolled] = useState(0);

  const q = query.trim().toLowerCase();
  const matching = useMemo(
    () => (!open ? [] : q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options),
    [open, options, q],
  );
  const rows = useMemo(() => (open ? rowsOf(matching) : []), [open, matching]);
  const shown =
    value === 'mixed'
      ? MIXED
      : (options.find((o) => o.value === value)?.label ?? (value === undefined ? '' : value));

  useLayoutEffect(() => {
    const popover = pop.current;
    if (!open || !popover || !field.current) return;
    if (!popover.matches(':popover-open')) popover.showPopover();
    placeUnder(popover, field.current);
    search.current?.focus();
  }, [open]);

  // The active row in view.
  const activeRow = rows.findIndex((r) => r.kind === 'option' && r.index === active);
  useLayoutEffect(() => {
    const box = list.current;
    if (!open || !box || activeRow < 0) return;
    const at = activeRow * ROW;
    if (at < box.scrollTop) box.scrollTop = at;
    else if (at + ROW > box.scrollTop + box.clientHeight)
      box.scrollTop = at + ROW - box.clientHeight;
  }, [open, activeRow]);

  const show = () => {
    setQuery('');
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setScrolled(0);
    setOpen(true);
  };
  const close = () => pop.current?.hidePopover();
  const choose = (option: SelectOption<string> | undefined) => {
    close();
    if (option) onChange(option.value);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.min(Math.max(0, a + by), Math.max(0, matching.length - 1)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(matching[active]);
    }
  };

  const first = Math.max(0, Math.floor(scrolled / ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrolled + HEIGHT) / ROW) + OVERSCAN);
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-o${index}`;
  return (
    <div
      ref={field}
      className="cv-ui-field cv-ui-select cv-de-menu-select"
      data-disabled={disabled || undefined}
    >
      <button
        ref={button}
        type="button"
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
      >
        {shown}
      </button>
      <span className="cv-ui-select-chevron" aria-hidden="true">
        <Icon icon="chevron-down" size={12} />
      </span>
      <div
        ref={pop}
        className="x-menu cv-de-font-picker"
        role="dialog"
        aria-label="Fonts"
        popover="auto"
        onToggle={(e) => {
          if (e.newState !== 'closed') return;
          setOpen(false);
          button.current?.focus({ preventScroll: true });
        }}
      >
        {open ? (
          <>
            <label className="cv-ui-field cv-de-font-search">
              <Icon icon="search" size={12} />
              <input
                ref={search}
                role="combobox"
                aria-label="Search fonts"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={matching[active] ? optionId(active) : undefined}
                value={query}
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.currentTarget.value);
                  setActive(0);
                }}
                onKeyDown={onKey}
              />
            </label>
            <div
              ref={list}
              id={listId}
              className="cv-de-font-list"
              role="listbox"
              aria-label={title}
              style={{ height: Math.min(HEIGHT, Math.max(ROW, rows.length * ROW)) }}
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop)}
            >
              <div style={{ height: rows.length * ROW }}>
                {rows.slice(first, last).map((row, i) => {
                  const top = (first + i) * ROW;
                  if (row.kind === 'heading')
                    return (
                      <div
                        key={`h:${row.label}`}
                        className="cv-de-font-heading"
                        role="presentation"
                        style={{ top }}
                      >
                        {row.label}
                      </div>
                    );
                  const { option, index } = row;
                  return (
                    <div
                      key={`o:${option.group ?? ''}:${option.value}`}
                      id={optionId(index)}
                      className="cv-de-font-option"
                      role="option"
                      aria-selected={option.value === value}
                      data-active={index === active || undefined}
                      style={{ top }}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => {
                        if (index !== active) setActive(index);
                      }}
                      onClick={() => choose(option)}
                    >
                      <span className="cv-de-font-check" aria-hidden="true">
                        {option.value === value ? <Icon icon="checkmark" size={12} /> : null}
                      </span>
                      {option.label}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
