// The sheet's own dialog and task pane, shown inside `.sheet-surface` (see `createHosts`). Each
// editor has its own (`scope.ts`): a dialog opened in one is not shown in another.

import { createHosts, type Pane } from '../../editor/ribbon/hosts.tsx';
import { type InScope, perEditor, useSheetScope } from '../scope.ts';

type Hosts = ReturnType<typeof createHosts>;

const hostsOf = perEditor(createHosts);

/** This editor's dialog and pane, for a component's handlers. */
export function useSheetHosts(): Hosts {
  return hostsOf(useSheetScope());
}

export function openDialog(at: InScope, render: Parameters<Hosts['openDialog']>[0]) {
  hostsOf(at).openDialog(render);
}

export function closeDialog(at: InScope) {
  hostsOf(at).closeDialog();
}

export function openPane(at: InScope, pane: Pane) {
  hostsOf(at).openPane(pane);
}

export function closePane(at: InScope) {
  hostsOf(at).closePane();
}

export function usePaneId(): string | undefined {
  const { usePaneId: useId } = useSheetHosts();
  // oxlint-disable-next-line react/hooks -- an editor's hosts are the same while it shows
  return useId();
}

export function DialogHost() {
  const { DialogHost: Host } = useSheetHosts();
  return <Host />;
}

export function TaskPaneHost() {
  const { TaskPaneHost: Host } = useSheetHosts();
  return <Host />;
}
