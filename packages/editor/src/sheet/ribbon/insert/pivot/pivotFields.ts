import type { InScope } from '../../../scope.ts';

export const PIVOT_PANE = 'pivot-fields';

export function openPivotFields(scope: InScope, id: string) {
  void import('./PivotFieldsPane.tsx').then((m) => m.openPivotFields(scope, id));
}
