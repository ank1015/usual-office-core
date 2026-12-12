// A choice in a field's look that opens the app's menu rather than the system's (Figma UI3's
// dropdowns): the field shows the value, the menu checks it. Options with a `group` are set apart
// by dividers; a value the list does not hold shows as it is, differing values as "Mixed".
import { useRef, type ReactNode } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown, type MenuEntry } from '../../editor/ribbon/menu.tsx';
import { MIXED, type SelectOption } from '../ui/index.ts';

export function MenuSelect<T extends string>({
  label,
  title,
  value,
  options,
  disabled,
  onChange,
}: {
  label?: ReactNode;
  title: string;
  value: string | undefined;
  options: readonly SelectOption<T>[];
  disabled?: boolean | undefined;
  onChange: (value: T) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const menu = useDropdown(button);
  const shown =
    value === 'mixed'
      ? MIXED
      : (options.find((o) => o.value === value)?.label ?? (value === undefined ? '' : value));
  const entries = (): MenuEntry[] =>
    options.flatMap((o, i): MenuEntry[] => [
      ...(i > 0 && o.group !== options[i - 1]?.group ? [{ type: 'divider' as const }] : []),
      { label: o.label, checked: o.value === value, run: () => onChange(o.value) },
    ]);
  return (
    <div
      ref={field}
      className="cv-ui-field cv-ui-select cv-de-menu-select"
      data-disabled={disabled || undefined}
    >
      {label !== undefined ? <span className="cv-ui-field-label">{label}</span> : null}
      <button
        ref={button}
        type="button"
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        disabled={disabled}
        onClick={() => {
          if (field.current) menu.toggle(field.current);
        }}
      >
        {shown}
      </button>
      <span className="cv-ui-select-chevron" aria-hidden="true">
        <Icon icon="chevron-down" size={12} />
      </span>
      <Dropdown state={menu} label={title}>
        {() => <MenuEntries entries={entries()} />}
      </Dropdown>
    </div>
  );
}
