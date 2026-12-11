// Excel's toasts, the sheet's own, shown inside `.sheet-surface` (see `createToasts`). Each
// editor has its own (`scope.ts`): a toast shown in one is not shown in another.

import { createToasts, type ToastInput } from '../editor/toast.tsx';
import { spriteHref } from '../ui/assets.ts';
import { type InScope, perEditor, useSheetScope } from './scope.ts';

const toastsOf = perEditor(() => createToasts());

/** Shows a toast in the sheet of the editor `at` is. */
export function showToast(at: InScope, input: ToastInput) {
  toastsOf(at).showToast(input);
}

/** Shows this editor's toast. Rendered once, in the sheet. */
export function Toasts() {
  const { Toasts: Shown } = toastsOf(useSheetScope());
  return <Shown />;
}

export function showProtectionToast(at: InScope) {
  showToast(at, {
    icon: spriteHref('protection:lock'),
    title: 'This sheet is protected',
    text: "Some parts may be view-only and can't be changed.",
    className: 'protection-toast',
  });
}
