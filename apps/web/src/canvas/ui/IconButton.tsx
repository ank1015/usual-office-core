// An icon button: 24 px in panels, 28 px in the menubar, 36 px with a 20 px icon in the toolbar, a hover fill and no outline; its name is
// its tooltip (with `shortcut` beside it) and its accessible name.
import { forwardRef, type ButtonHTMLAttributes } from 'react';

import { Icon, type IconRef } from '../../editor/ribbon/Icon.tsx';
import './ui.css';

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: IconRef;
  label: string;
  /** Shown in the tooltip after the name: "⌘D", "F". */
  shortcut?: string | undefined;
  size?: 24 | 28 | 32 | 36;
  /** A toggle's state; a chosen tool is filled with the accent. */
  pressed?: boolean | undefined;
  /** `accent`: filled with the accent while pressed (the toolbar's chosen tool). */
  tone?: 'quiet' | 'accent';
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, shortcut, size = 24, pressed, tone = 'quiet', className, ...rest },
  ref,
) {
  // `data-shortcut-label=""`: the documents' shortcuts are not the canvas's, so the tooltip
  // shows only `shortcut`.
  return (
    <button
      ref={ref}
      type="button"
      className={className ? `cv-ui-icon-button ${className}` : 'cv-ui-icon-button'}
      data-size={size}
      data-tone={tone}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={label}
      data-tip-key={shortcut}
      data-shortcut-label=""
      {...rest}
    >
      <Icon icon={icon} size={size === 36 ? 20 : 16} />
    </button>
  );
});
