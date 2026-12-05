import { useId, useRef } from 'react';
import { Icon } from './Icon.tsx';
import { Dropdown, useDropdown } from './menu.tsx';

type Choice<V> = { label: string; value: V };

/** A select-only combobox for document settings. The popover stays inside its owning dialog. */
export function Select<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: V | undefined;
  options: readonly (V | Choice<V>)[];
  onChange: (choice: V) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useDropdown(trigger);
  const choices = options.map((option) =>
    typeof option === 'string' ? { label: option, value: option } : option,
  );
  return (
    <>
      <button
        type="button"
        className="x-select"
        ref={trigger}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-controls={id}
        aria-expanded={menu.open}
        disabled={disabled}
        onClick={(e) => menu.toggle(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            menu.show(e.currentTarget);
          } else if (e.key.length === 1 && e.key.trim() && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const current = choices.findIndex((c) => c.value === value);
            const match = [...choices.slice(current + 1), ...choices.slice(0, current + 1)].find(
              (c) => c.label.toLowerCase().startsWith(e.key.toLowerCase()),
            );
            if (match) {
              e.preventDefault();
              onChange(match.value);
            }
          }
        }}
      >
        <span>{choices.find((c) => c.value === value)?.label ?? choices[0]?.label}</span>
        <Icon icon="chevron-down" size={14} />
      </button>
      <Dropdown id={id} state={menu} label={label} role="listbox">
        {() =>
          choices.map((choice) => (
            <button
              key={choice.value}
              role="option"
              className="x-menu-item"
              type="button"
              tabIndex={-1}
              aria-selected={choice.value === value}
              data-checked={choice.value === value || undefined}
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.preventDefault();
                menu.close();
                onChange(choice.value);
              }}
            >
              <span className="x-menu-icon" />
              {choice.label}
            </button>
          ))
        }
      </Dropdown>
    </>
  );
}
