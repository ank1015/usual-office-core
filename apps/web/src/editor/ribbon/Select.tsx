import { useId, useRef } from 'react';
import { Icon } from './Icon.tsx';
import { Dropdown, typeAhead, useDropdown } from './menu.tsx';

type Choice<V> = { label: string; value: V };

/** A select-only combobox for document settings. The popover stays inside its owning dialog. */
export function Select<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  placeholder,
}: {
  label: string;
  value: V | undefined;
  options: readonly (V | Choice<V>)[];
  onChange: (choice: V) => void;
  disabled?: boolean;
  placeholder?: string;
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
        // With nothing to choose, no empty list opens: the placeholder says why.
        disabled={disabled || choices.length === 0}
        onClick={(e) => menu.toggle(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            menu.show(e.currentTarget);
          } else {
            const current = choices.findIndex((choice) => choice.value === value);
            const match =
              choices[
                typeAhead(
                  e,
                  e.currentTarget,
                  choices.map((c) => c.label),
                  current,
                )
              ];
            if (match) {
              e.preventDefault();
              onChange(match.value);
            }
          }
        }}
      >
        <span>
          {choices.find((c) => c.value === value)?.label ?? placeholder ?? choices[0]?.label}
        </span>
        <Icon icon="chevron-down" size={14} />
      </button>
      <Dropdown id={id} state={menu} label={label} role="listbox">
        {() =>
          choices.map((choice) => (
            <button
              key={choice.value}
              role="option"
              // Its name is the label; the check beside the chosen one is aria-selected.
              aria-label={choice.label}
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
