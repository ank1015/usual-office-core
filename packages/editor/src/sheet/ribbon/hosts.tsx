// The sheet's own dialog and task pane, shown inside `.sheet-surface` (see `createHosts`).

import { createHosts } from '../../editor/ribbon/hosts.tsx';

export const { openDialog, closeDialog, openPane, closePane, usePaneId, DialogHost, TaskPaneHost } =
  createHosts();
