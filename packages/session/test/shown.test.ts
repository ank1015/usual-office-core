import { expect, test } from 'vitest';

import { ShownUpdates } from '../src/shown.ts';

/** An engine of one list: `push` adds a value, `pop` takes the last, refused when it differs. */
type Op = { push: string } | { pop: string };
function engine() {
  const list: string[] = [];
  const apply = (ops: Op[]): Op[] => {
    const reverse: Op[] = [];
    for (const op of ops) {
      if ('push' in op) {
        list.push(op.push);
        reverse.unshift({ pop: op.push });
      } else {
        if (list.at(-1) !== op.pop) throw new Error('refused');
        list.pop();
        reverse.unshift({ push: op.pop });
      }
    }
    return reverse;
  };
  return { list, apply };
}

test('[LINK-RESOLVE-003] shown updates are taken back while the copy applies, and applied again after', async () => {
  const e = engine();
  let drawn = 0;
  const shown = new ShownUpdates<Op>(e.apply, () => drawn++);
  e.apply([{ push: 'a' }]);
  shown.add([{ push: 'b' }], e.apply([{ push: 'b' }]), undefined);
  shown.add([{ push: 'c' }], e.apply([{ push: 'c' }]), undefined);
  shown.hold();
  expect(e.list).toEqual(['a']);
  e.apply([{ push: 'x' }]);
  shown.hold();
  expect(e.list).toEqual(['a', 'x']);
  await Promise.resolve();
  expect(e.list).toEqual(['a', 'x', 'b', 'c']);
  expect(drawn).toBe(1);
  expect(shown.size).toBe(2);
});

test('[LINK-RESOLVE-003] a shown update that no longer applies is dropped', async () => {
  const e = engine();
  const shown = new ShownUpdates<Op>(e.apply, () => undefined);
  e.apply([{ push: 'a' }]);
  shown.add([{ pop: 'a' }], e.apply([{ pop: 'a' }]), undefined);
  shown.hold();
  e.apply([{ push: 'x' }]);
  await Promise.resolve();
  expect(e.list).toEqual(['a', 'x']);
  expect(shown.size).toBe(0);
});

test('[CHANGE-LOG-006] content is read without shown updates; taking them puts them back first', () => {
  const e = engine();
  const shown = new ShownUpdates<Op>(e.apply, () => undefined);
  shown.add([{ push: 'b' }], e.apply([{ push: 'b' }]), undefined);
  expect(shown.without(() => [...e.list])).toEqual([]);
  expect(e.list).toEqual(['b']);
  shown.hold();
  // Shown while held: applied after the others.
  shown.add([{ push: 'c' }], e.apply([{ push: 'c' }]), undefined);
  expect(e.list).toEqual([]);
  expect(shown.take().map((b) => b.ops)).toEqual([[{ push: 'b' }], [{ push: 'c' }]]);
  expect(e.list).toEqual(['b', 'c']);
  expect(shown.size).toBe(0);
});

test('[CHANGE-LOG-002] shown updates taken to commit are applied again under its context', () => {
  const applied: string[] = [];
  const shown = new ShownUpdates<string, string>(
    (ops, context) => {
      applied.push(`${ops.join()}@${context}`);
      return ops.map((op) => `un${op}`);
    },
    () => undefined,
  );
  shown.add(['a'], ['una'], 'shown');
  const taken = shown.take('change');
  expect(applied).toEqual(['una@shown', 'a@change']);
  expect(taken).toEqual([{ ops: ['a'], reverse: ['una'], context: 'change' }]);
});
