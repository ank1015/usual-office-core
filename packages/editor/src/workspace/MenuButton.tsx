import { type ReactNode, useId, useRef } from 'react';

import { Artwork, type Mark } from './Artwork.tsx';
import { deepActiveElement } from '../shadow.ts';

type Item = { label: string; action: () => void; danger?: boolean; submenu?: Item[]; icon?: Mark };

export function MenuButton({
  label,
  menuLabel,
  nested,
  className,
  items,
  children,
}: {
  label: string;
  menuLabel: string;
  nested?: boolean;
  className: string;
  items: Item[];
  children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  return (
    <>
      <button
        ref={button}
        role={nested ? 'menuitem' : undefined}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        popoverTarget={id}
        onKeyDown={(e) => {
          if (e.key !== (nested ? 'ArrowRight' : 'ArrowDown')) return;
          e.preventDefault();
          menu.current?.showPopover({ source: e.currentTarget });
        }}
      >
        {children}
      </button>
      <div
        id={id}
        ref={menu}
        className="workspace-menu"
        role="menu"
        aria-label={menuLabel}
        popover="auto"
        onToggle={(e) => {
          // React passes a nested popover's toggle up to this one's handler.
          if (e.target !== e.currentTarget) return;
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
        }}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest('[popover]') !== e.currentTarget) return;
          const buttons = Array.from(e.currentTarget.querySelectorAll('button')).filter(
            (b) => b.closest('[popover]') === e.currentTarget,
          );
          const active = buttons.findIndex((item) => item === deepActiveElement());
          let next: number;
          switch (e.key) {
            case 'Tab':
              e.currentTarget.hidePopover();
              button.current?.focus();
              return;
            case 'ArrowDown':
              next = (active + 1) % buttons.length;
              break;
            case 'ArrowUp':
              next = (active + buttons.length - 1) % buttons.length;
              break;
            case 'Home':
              next = 0;
              break;
            case 'End':
              next = buttons.length - 1;
              break;
            default:
              return;
          }
          e.preventDefault();
          buttons[next]?.focus();
        }}
      >
        {items.map(({ label: item, action, danger, icon, submenu }) =>
          submenu ? (
            <MenuButton
              key={item}
              nested
              label={item}
              menuLabel={item}
              className="download-submenu"
              items={submenu.map((entry) => ({
                ...entry,
                action: () => {
                  menu.current?.hidePopover();
                  entry.action();
                },
              }))}
            >
              {icon && <Artwork name={icon} />} {item} <span aria-hidden="true">›</span>
            </MenuButton>
          ) : (
            <button
              key={item}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={danger ? 'danger' : undefined}
              onClick={() => {
                menu.current?.hidePopover();
                button.current?.focus();
                action();
              }}
            >
              {icon && <Artwork name={icon} />}
              {item}
            </button>
          ),
        )}
      </div>
    </>
  );
}
