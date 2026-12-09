// The sheet's dialog, shown by `openDialog` (`hosts.tsx`) inside `.sheet-surface`.

import { type FormEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useEditor } from '../editor.tsx';

/**
 * Excel's dialog: a centred modal card over a dimmed page, its title in green, ✕ at its top
 * right, then the fields, then the buttons: the primary one (`action`, running `submit`) green.
 * Escape and ✕ cancel (`close`). Without `submit`, it has one button, Close.
 */
export function RibbonDialog({
  title,
  children,
  close,
  submit,
  action = 'Apply',
  disabled,
  className,
  buttons,
  modeless = false,
  showCancel = true,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  submit?: (() => void) | undefined;
  action?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  /** More buttons, left of the primary one (Data Validation's Clear All). */
  buttons?: ReactNode | undefined;
  /**
   * The sheet stays usable while it is open, its page not dimmed: Function Arguments, whose
   * boxes take ranges picked on the grid.
   */
  modeless?: boolean | undefined;
  showCancel?: boolean | undefined;
}) {
  const { cellInput, focusGrid, error } = useEditor();
  const [previousError] = useState(error);
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const input = cellInput.current;
    if (modeless) dialog?.show();
    else dialog?.showModal();
    // The keyboard starts in the first field, as Excel's dialogs do, not on ✕.
    dialog
      ?.querySelector<HTMLElement>(
        '.ribbon-dialog-fields :is(input:not([type=hidden]), [role=combobox], textarea), .sheet-dialog-buttons .primary',
      )
      ?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      // Chromium can restore the input as active when a modal is removed without
      // restoring its editing focus. Keep any focus a command gave to another control.
      queueMicrotask(() => {
        if (input && document.activeElement === input) {
          input.blur();
          input.focus({ preventScroll: true });
        }
      });
    };
  }, [cellInput, modeless]);

  function dismiss() {
    ref.current?.close();
    close();
    focusGrid();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled) submit?.();
  }

  return (
    <dialog
      className={
        className === undefined
          ? 'sheet-dialog ribbon-dialog x-dialog'
          : `sheet-dialog ribbon-dialog x-dialog ${className}`
      }
      ref={ref}
      aria-label={title}
      data-modeless={modeless || undefined}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      // Not modal, it has no Escape of its own.
      onKeyDown={(event) => {
        if (!modeless || event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        dismiss();
      }}
    >
      <form onSubmit={onSubmit}>
        <header className="x-dialog-header">
          <h2>{title}</h2>
          <button type="button" className="x-dialog-close" aria-label="Close" onClick={dismiss}>
            <Icon icon="dismiss" />
          </button>
        </header>
        <div className="ribbon-dialog-fields">
          {children}
          {error && error !== previousError ? (
            <p className="ribbon-error" role="alert">
              {error.message}
            </p>
          ) : null}
        </div>
        <div className="sheet-dialog-buttons ribbon-dialog-actions">
          {buttons}
          {submit === undefined ? null : (
            <button type="submit" className="primary" disabled={disabled}>
              {action}
            </button>
          )}
          {showCancel ? (
            <button type="button" onClick={dismiss}>
              {submit === undefined ? 'Close' : 'Cancel'}
            </button>
          ) : null}
        </div>
      </form>
    </dialog>
  );
}
