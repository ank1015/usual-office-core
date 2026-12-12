// The dropdown of Excel's dialogs and panes (Fluent's Dropdown): a box showing the chosen
// option with ⌄ at its right, opening a list under it. Used everywhere a dialog chooses one of
// several, in place of the browser's own `<select>`, and written like one: `<option>` children,
// `value` (or `defaultValue`), and `onChange` given the new value as `e.currentTarget.value`.
//
// The keyboard, as the ARIA select-only combobox: the focus stays on the box. Closed, ↓ ↑ Enter
// Space and Alt+↓ open the list; open, ↓ ↑ Home End move, Enter Space or Tab choose, Escape
// closes the list only. A letter goes to the next option starting with it, open or not.

import {
  Children,
  type CSSProperties,
  isValidElement,
  type KeyboardEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { placeUnder } from '../../editor/ribbon/menu.tsx';
import { byId } from '../../shadow.ts';

type Choice = { value: string; label: string; disabled: boolean };

/** What `onChange` is given: as a `<select>`'s change event, its new value. */
export type SelectChange = { currentTarget: { value: string }; target: { value: string } };

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** The `<option>`s among the children, fragments and lists of them included. */
function choicesOf(children: ReactNode): Choice[] {
  return Children.toArray(children).flatMap((child): Choice[] => {
    if (!isValidElement<{ children?: ReactNode; value?: unknown; disabled?: boolean }>(child))
      return [];
    if (child.type !== 'option') return choicesOf(child.props.children);
    const label = textOf(child.props.children);
    const { value } = child.props;
    return [
      {
        value: value === undefined || value === null ? label : String(value),
        label,
        disabled: child.props.disabled === true,
      },
    ];
  });
}

export function Select({
  value,
  defaultValue,
  displayLabel,
  optionIcons,
  onChange,
  onFocus,
  disabled,
  children,
  className,
  style,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': labelledBy,
}: {
  value?: string | number | undefined;
  defaultValue?: string | number | undefined;
  /** Short label for the closed control when options need their full names in the list. */
  optionIcons?: Readonly<Record<string, string>>;
  displayLabel?: string | undefined;
  onChange?: ((e: SelectChange) => void) | undefined;
  onFocus?: (() => void) | undefined;
  disabled?: boolean | undefined;
  children: ReactNode;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  id?: string | undefined;
  'aria-label'?: string | undefined;
  'aria-labelledby'?: string | undefined;
}) {
  const choices = choicesOf(children);
  const [own, setOwn] = useState(defaultValue === undefined ? undefined : String(defaultValue));
  const current = value === undefined ? own : String(value);
  // As a `<select>`: a value no option has shows the first option.
  const at = Math.max(
    0,
    choices.findIndex((c) => c.value === current),
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(at);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const ownId = useId();
  const listId = `${ownId}-list`;
  const optionId = (i: number) => `${ownId}-option-${i}`;

  // Inside a label, the box is named by the label's words alone, not with its own text too
  // (which the label's text would otherwise take in); its list is named the same.
  const [labelName, setLabelName] = useState<string>();
  useLayoutEffect(() => {
    const box = button.current;
    const label = box?.labels?.[0];
    if (box === null || label === undefined || ariaLabel !== undefined) return;
    if (labelledBy !== undefined) return;
    const words = Array.from(label.childNodes)
      .filter((node) => !node.contains(box) && !(node instanceof HTMLElement && node.role))
      .map((node) => node.textContent ?? '')
      .join(' ')
      .trim();
    setLabelName(words === '' ? undefined : words);
  }, [ariaLabel, labelledBy]);
  const name = ariaLabel ?? labelName;

  useLayoutEffect(() => {
    const el = list.current;
    const from = button.current;
    if (el === null || from === null) return;
    if (!open) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    el.style.minWidth = `${from.getBoundingClientRect().width}px`;
    if (!el.matches(':popover-open')) el.showPopover();
    placeUnder(el, from);
  }, [open]);

  // The active option kept in sight in a long list.
  useLayoutEffect(() => {
    if (open) byId(list.current, optionId(active))?.scrollIntoView({ block: 'nearest' });
  });

  function show(index = at) {
    setActive(index);
    setOpen(true);
  }

  function pick(index: number) {
    const choice = choices[index];
    setOpen(false);
    if (choice === undefined || choice.disabled) return;
    if (choice.value === choices[at]?.value && current !== undefined) return;
    setOwn(choice.value);
    const change = { value: choice.value };
    onChange?.({ currentTarget: change, target: change });
  }

  /** The next option that can be chosen from `from`, going `step` (±1), else `from`. */
  function next(from: number, step: number) {
    for (let i = from + step; i >= 0 && i < choices.length; i += step)
      if (!choices[i]?.disabled) return i;
    return from;
  }

  /** The next option after the active one whose label starts with `key`. */
  function byLetter(key: string, from: number) {
    const lower = key.toLowerCase();
    for (let k = 1; k <= choices.length; k++) {
      const i = (from + k) % choices.length;
      const choice = choices[i];
      if (choice && !choice.disabled && choice.label.toLowerCase().startsWith(lower)) return i;
    }
    return undefined;
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const key = e.key;
    const letter = key.length === 1 && key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) {
        e.preventDefault();
        show();
      } else if (key === 'Home' || key === 'End') {
        e.preventDefault();
        show(key === 'Home' ? next(-1, 1) : next(choices.length, -1));
      } else if (letter) {
        const found = byLetter(key, at);
        if (found !== undefined) pick(found);
      }
      return;
    }
    let to: number | undefined;
    switch (key) {
      case 'ArrowDown':
        to = e.altKey ? active : next(active, 1);
        break;
      case 'ArrowUp':
        if (e.altKey) {
          e.preventDefault();
          pick(active);
          return;
        }
        to = next(active, -1);
        break;
      case 'Home':
        to = next(-1, 1);
        break;
      case 'End':
        to = next(choices.length, -1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        pick(active);
        return;
      case 'Tab':
        pick(active);
        return;
      case 'Escape':
        // The list closes; the dialog stays.
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      default:
        if (letter) to = byLetter(key, active);
    }
    if (to === undefined) return;
    e.preventDefault();
    setActive(to);
  }

  const shown = choices[at];
  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        id={id}
        className={className === undefined ? 'x-select' : `x-select ${className}`}
        style={style}
        aria-label={name}
        aria-labelledby={name === undefined ? labelledBy : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(active) : undefined}
        disabled={disabled}
        onFocus={onFocus}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          // A label's click comes here too: it opens the list, as clicking the box does.
          e.preventDefault();
          if (open) setOpen(false);
          else show();
        }}
      >
        <span className="x-select-text">{displayLabel ?? shown?.label ?? ''}</span>
        <Icon icon="chevron-down" size={16} />
      </button>
      <div
        ref={list}
        id={listId}
        className="x-menu x-select-list"
        role="listbox"
        // Named as the box is.
        aria-label={name}
        aria-labelledby={name === undefined ? labelledBy : undefined}
        popover="auto"
        tabIndex={-1}
        onToggle={(e) => {
          if (e.target === e.currentTarget && e.newState === 'closed') setOpen(false);
        }}
        // Inside a label, a click would also press the box: the list's own clicks are its.
        onClick={(e) => e.preventDefault()}
        onPointerDown={(e) => e.preventDefault()}
      >
        {open
          ? choices.map((choice, i) => (
              <div
                key={`${i}:${choice.value}`}
                id={optionId(i)}
                role="option"
                className="x-select-option"
                aria-selected={i === at}
                aria-disabled={choice.disabled || undefined}
                data-active={i === active || undefined}
                onPointerEnter={() => {
                  if (!choice.disabled) setActive(i);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
              >
                {optionIcons?.[choice.value] && <Icon icon={optionIcons[choice.value]} size={16} />}
                {choice.label}
              </div>
            ))
          : null}
      </div>
    </>
  );
}
