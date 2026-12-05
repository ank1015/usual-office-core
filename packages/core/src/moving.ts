import type { Op } from './index.ts';

/**
 * Kinds of operation that move no place and take nothing away: past them, every operation is
 * applied as it is (decision 0011), so nothing need be moved. What people do most (typing,
 * formatting) is among them.
 */
const IN_PLACE = new Set<Op['type']>([
  'setCell',
  'clearCells',
  'setFormat',
  'clearFormat',
  'setBorders',
  'clearSelection',
  'applyBorderPreset',
  'applyCellStyle',
  'setNote',
  'setLink',
  'setColumnWidth',
  'setRowHeight',
  'setCheckboxes',
  'toggleCheckboxes',
]);

/** Whether other operations are moved past these as they are. */
export function inPlace(ops: readonly Op[]): boolean {
  return ops.every((op) => IN_PLACE.has(op.type));
}
