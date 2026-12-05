import { expect, test } from 'vitest';

import { envelope } from './changes.ts';

test('a change says it is an undo only when it is one', () => {
  const ops = [{ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'x' }] as const;
  expect(envelope([...ops])).not.toHaveProperty('undo');
  expect(envelope([...ops], true)).toMatchObject({ undo: true, ops });
});
