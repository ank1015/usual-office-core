export const PIVOT_PANE = 'pivot-fields';

export function openPivotFields(id: string) {
  void import('./PivotFieldsPane.tsx').then((m) => m.openPivotFields(id));
}
