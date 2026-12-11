// Shared modal/modeless dialog behaviors: backdrop click-to-close, Tab focus trap, and draggable
// header (clamped inside the viewport). Used by both Docs/Slides/Canvas and Sheets RibbonDialogs.

import { type KeyboardEvent, type PointerEvent, type RefObject, useRef } from 'react';
import { deepActiveElement } from '../shadow.ts';

/** Whether a pointer event lands on a modal dialog's backdrop (outside its content box). */
export function isDialogBackdrop(event: PointerEvent<HTMLDialogElement>): boolean {
  const box = event.currentTarget.getBoundingClientRect();
  return (
    event.target === event.currentTarget &&
    (event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom)
  );
}

/** Keeps Tab / Shift+Tab cycling inside a modal `<dialog>`. Returns true if handled. */
export function trapDialogTab(event: KeyboardEvent<HTMLDialogElement>): boolean {
  if (event.key !== 'Tab') return false;
  const controls = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
    ),
  ).filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (edge === deepActiveElement()) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
  }
  return true;
}

/** Pointer handlers that make a dialog's `<header>` drag the dialog within the viewport. */
export function useDialogDrag(dialogRef: RefObject<HTMLDialogElement | null>) {
  const drag = useRef<{ x: number; y: number }>(undefined);

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
      const box = dialogRef.current?.getBoundingClientRect();
      if (!box) return;
      drag.current = { x: event.clientX - box.left, y: event.clientY - box.top };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const dialog = dialogRef.current;
      if (!dialog || !drag.current) return;
      const x = Math.max(
        0,
        Math.min(innerWidth - dialog.offsetWidth, event.clientX - drag.current.x),
      );
      const y = Math.max(
        0,
        Math.min(innerHeight - dialog.offsetHeight, event.clientY - drag.current.y),
      );
      Object.assign(dialog.style, {
        position: 'fixed',
        inset: 'auto',
        left: x + 'px',
        top: y + 'px',
        margin: '0',
      });
    },
    onLostPointerCapture() {
      drag.current = undefined;
    },
  };
}
