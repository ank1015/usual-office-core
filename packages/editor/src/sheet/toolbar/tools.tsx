// The toolbar's building blocks: a button, a button that opens a popup (a menu or a picker),
// and the menu's items. They keep the keyboard on the cells: a pointer press on them does not
// take the focus from the formula bar's input, and closing a popup gives it back.

import { type CSSProperties, type KeyboardEvent, type ReactNode, useId, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { surfaceOf } from '../scope.ts';
import { SheetIcon, type SheetIconName } from '../SheetIcon.tsx';
import { byId, deepActiveElement, focusIsNowhere } from '../../shadow.ts';

type ToolProps = {
  label: string;
  icon?: SheetIconName;
  children?: ReactNode;
  caret?: boolean;
  /** For a toggle (Bold): whether it is on. Leave out for a plain button. */
  pressed?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Without it, the tool is shown disabled: a later change makes it work. */
  onClick?: () => void;
  disabled?: boolean;
};

/** A toolbar button. With no `onClick`, or `disabled`, it is shown but disabled. */
export function Tool({
  label,
  icon,
  children,
  caret,
  pressed,
  className,
  style,
  onClick,
  disabled,
}: ToolProps) {
  const off = disabled === true || onClick === undefined;
  return (
    <button
      type="button"
      className={className === undefined ? 'sheet-tool' : `sheet-tool ${className}`}
      style={style}
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={off ? 'true' : undefined}
      disabled={off}
      // Keep the focus on the cells' input.
      onPointerDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon === undefined ? null : <SheetIcon name={icon} />}
      {children}
      {caret ? <SheetIcon name="caret" size={10} /> : null}
    </button>
  );
}

/** Moves the focus among a popup's items with the arrow keys, Home and End. */
function moveFocus(e: KeyboardEvent<HTMLElement>, close: () => void) {
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([aria-disabled="true"]), [data-focusable]',
    ),
  );
  const at = items.findIndex((item) => item === deepActiveElement());
  let next: number;
  switch (e.key) {
    case 'Escape':
    case 'Tab':
      e.preventDefault();
      close();
      return;
    case 'ArrowDown':
    case 'ArrowRight':
      next = (at + 1) % items.length;
      break;
    case 'ArrowUp':
    case 'ArrowLeft':
      next = (at + items.length - 1) % items.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = items.length - 1;
      break;
    default:
      return;
  }
  e.preventDefault();
  items[next]?.focus();
}

export type PopupControl = { close: () => void };

/** Focuses a popup's chosen item, as Sheets opens a menu on it; else its first one. */
function focusFirst(el: HTMLElement) {
  const first =
    el.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ??
    el.querySelector<HTMLElement>(
      '[role^="menuitem"]:not([aria-disabled="true"]), [data-focusable]',
    );
  first?.focus();
}

/**
 * A toolbar button that opens a popup under it: a `menu` (items from `MenuItem`) or a `dialog`
 * (a picker), named `popupLabel` (the button's label by default). `children` of the popup are
 * given a `close` that shuts it and gives the keyboard back to the cells.
 */
export function PopupTool({
  label,
  icon,
  content,
  caret = true,
  className,
  style,
  role = 'menu',
  popupLabel,
  popupClassName,
  disabled,
  children,
}: Omit<ToolProps, 'onClick' | 'pressed' | 'children'> & {
  content?: ReactNode;
  role?: 'menu' | 'dialog';
  popupLabel?: string;
  popupClassName?: string;
  children?: (control: PopupControl) => ReactNode;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const { focusGrid, scope } = useEditor();
  const off = disabled === true || children === undefined;

  function close() {
    byId(surfaceOf(scope), id)?.hidePopover();
    focusGrid();
  }

  return (
    <>
      <button
        type="button"
        className={className === undefined ? 'sheet-tool' : `sheet-tool ${className}`}
        style={style}
        aria-label={label}
        aria-haspopup={role}
        aria-disabled={off ? 'true' : undefined}
        disabled={off}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const el = popup.current;
          if (el === null) return;
          if (el.matches(':popover-open')) el.hidePopover();
          else {
            el.showPopover({ source: e.currentTarget });
            // At once, not on the toggle that follows: a key pressed next (Escape) is the menu's.
            focusFirst(el);
          }
        }}
      >
        {icon === undefined ? null : <SheetIcon name={icon} />}
        {content}
        {caret ? <SheetIcon name="caret" size={10} /> : null}
      </button>
      {off ? null : (
        <div
          id={id}
          ref={popup}
          className={popupClassName === undefined ? 'sheet-popup' : `sheet-popup ${popupClassName}`}
          role={role}
          aria-label={popupLabel ?? label}
          popover="auto"
          onToggle={(e) => {
            // React passes a nested popover's toggle up to this one's handler.
            if (e.target !== e.currentTarget) return;
            if (e.newState === 'open') {
              if (!e.currentTarget.contains(deepActiveElement())) focusFirst(e.currentTarget);
            } else if (focusIsNowhere()) {
              focusGrid();
            }
          }}
          onKeyDown={(e) => moveFocus(e, close)}
        >
          {children?.({ close })}
        </div>
      )}
    </>
  );
}

/** An item of a popup menu. `checked` makes it a `menuitemradio`. */
export function MenuItem({
  children,
  checked,
  shortcut,
  disabled,
  onSelect,
  label,
  style,
  className,
}: {
  children: ReactNode;
  checked?: boolean;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
  label?: string;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled ? 'true' : undefined}
      tabIndex={-1}
      className={className}
      style={style}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!disabled) onSelect();
      }}
    >
      {checked === undefined ? null : (
        <span className="menu-check">{checked ? <SheetIcon name="check" size={16} /> : null}</span>
      )}
      <span className="menu-text">{children}</span>
      {shortcut === undefined ? null : <span className="menu-key">{shortcut}</span>}
    </button>
  );
}

export function MenuDivider() {
  return <hr className="menu-divider" />;
}

/** The modifier key's name where the app runs: ⌘ on a Mac, Ctrl elsewhere. */
export const MOD = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl+';
