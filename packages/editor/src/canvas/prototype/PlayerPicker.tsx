// The player's pickers (CANVAS-PROTO-013): Go to Frame and Scaling, as menus that match the dark
// player rather than the system's select. A combobox button opens a listbox under it; arrows,
// Home and End move, Enter or Space chooses, Escape and Tab close.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

import { Glyph } from './glyphs.tsx';
import { isEventIn } from '../../shadow.ts';

export type PickerOption = { value: string; label: string };
export type PickerGroup = { label?: string | undefined; options: readonly PickerOption[] };

/** Every option, in order. */
const flat = (groups: readonly PickerGroup[]) => groups.flatMap((g) => g.options);

export function PlayerPicker({
  label,
  value,
  text,
  groups,
  onChoose,
}: {
  /** The accessible name of the button and its list. */
  label: string;
  value: string;
  /** What the button shows. */
  text: string;
  groups: readonly PickerGroup[];
  onChoose: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const options = flat(groups);

  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const hide = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  const choose = (option: PickerOption | undefined) => {
    hide(true);
    if (option && option.value !== value) onChoose(option.value);
  };

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const away = (event: PointerEvent) => {
      if (!isEventIn(root.current, event)) setOpen(false);
    };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // No key in the player reaches the editor behind it.
    event.stopPropagation();
    const last = options.length - 1;
    const step: Record<string, number> = {
      ArrowDown: Math.min(last, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: last,
    };
    if (event.key in step) {
      event.preventDefault();
      setActive(step[event.key] ?? active);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide(true);
    } else if (event.key === 'Tab') hide(false);
  };

  // Each group's first option's place in `options`.
  const starts = groups.map((_, g) =>
    groups.slice(0, g).reduce((n, group) => n + group.options.length, 0),
  );
  return (
    <div className="proto-picker" ref={root}>
      <button
        ref={button}
        type="button"
        role="combobox"
        className="proto-picker-button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? hide(false) : show())}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show();
          }
        }}
      >
        <span className="proto-picker-text">{text}</span>
        <Glyph name="chevron" />
      </button>
      {open ? (
        <div
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          className="proto-menu"
          tabIndex={-1}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onListKey}
        >
          {groups.map((group, g) => (
            <div key={g} role="group" aria-label={group.label}>
              {group.label ? (
                <div className="proto-menu-heading" aria-hidden="true">
                  {group.label}
                </div>
              ) : null}
              {group.options.map((option, i) => {
                const at = (starts[g] ?? 0) + i;
                return (
                  <div
                    key={option.value}
                    id={`${id}-${at}`}
                    role="option"
                    className="proto-menu-item"
                    aria-selected={option.value === value}
                    data-active={at === active || undefined}
                    ref={
                      at === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined
                    }
                    onPointerMove={() => setActive(at)}
                    onClick={() => choose(option)}
                  >
                    <span className="proto-menu-check" aria-hidden="true">
                      {option.value === value ? <Glyph name="check" /> : null}
                    </span>
                    {option.label}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
