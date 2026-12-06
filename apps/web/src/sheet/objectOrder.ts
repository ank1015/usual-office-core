// A sheet's one stack of floating objects, as the engine keeps it (`Workbook::object_order`,
// SHEETS-OBJECTS-005): charts and drawings by their `z`, charts under drawings where `z` is the
// same (a workbook from before the shared order), each in its list's order. The grid draws
// them so: each frame's z-index is its `z`, the charts before the drawings and each kind in its
// list's order. Bring Forward, Send Backward, Bring to Front and Send to Back move an object to
// another place in the stack.

import type { Chart, Drawing, Op, ObjectKind } from '@usual-office/core/sheets';

export type Stacked = { kind: ObjectKind; id: string };

export function objectStack(charts: readonly Chart[], drawings: readonly Drawing[]): Stacked[] {
  const all = [
    ...charts.map((c, i) => ({ z: c.z ?? 0, rank: 0, i, kind: 'chart' as const, id: c.id })),
    ...drawings.map((d, i) => ({ z: d.z ?? 0, rank: 1, i, kind: 'drawing' as const, id: d.id })),
  ];
  all.sort((a, b) => a.z - b.z || a.rank - b.rank || a.i - b.i);
  return all.map(({ kind, id }) => ({ kind, id }));
}

export type Arrange = 'front' | 'forward' | 'backward' | 'back';

/** Where an arrange command puts the object, or `undefined` when it is already there. */
export function arranged(stack: readonly Stacked[], object: Stacked, how: Arrange) {
  const at = stack.findIndex((o) => o.kind === object.kind && o.id === object.id);
  if (at < 0) return undefined;
  const to = { front: stack.length - 1, forward: at + 1, backward: at - 1, back: 0 }[how];
  return to === at || to < 0 || to >= stack.length ? undefined : to;
}

/** The change an arrange command makes, if any. */
export function arrangeOp(
  sheet: string,
  stack: readonly Stacked[],
  object: Stacked,
  how: Arrange,
): Op | undefined {
  const to = arranged(stack, object, how);
  return to === undefined ? undefined : { type: 'reorderObject', sheet, object, to };
}
