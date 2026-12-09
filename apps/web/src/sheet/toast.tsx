// Excel's toasts, the sheet's own, shown inside `.sheet-surface` (see `createToasts`).

import { createToasts } from '../editor/toast.tsx';

export const { showToast, showProtectionToast, Toasts } = createToasts();
