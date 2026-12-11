// Excel's toasts, the sheet's own, shown inside `.sheet-surface` (see `createToasts`).

import { createToasts } from '../editor/toast.tsx';

export const { showToast, Toasts } = createToasts();

export function showProtectionToast() {
  showToast({
    icon: '/sheet/ribbon-protection.svg#lock',
    title: 'This sheet is protected',
    text: "Some parts may be view-only and can't be changed.",
    className: 'protection-toast',
  });
}
