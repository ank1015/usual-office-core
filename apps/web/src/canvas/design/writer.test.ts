import { describe, expect, it } from 'vitest';

import type { EditController } from '../edit/controller.ts';
import type { ElementInfo, StyleTarget } from '../runtime/protocol.ts';
import { Writer } from './writer.ts';

const info = (id: string, width: string) => ({ id, width }) as unknown as ElementInfo;

/** An editor whose frame answers `uo:inspect` with `fresh`, recording each style batch. */
function editor(fresh: ElementInfo[]) {
  const batches: StyleTarget[][] = [];
  const asked: unknown[] = [];
  const edit = {
    scrubbing: false,
    bus: () => ({
      request: (type: string, body: unknown) => {
        asked.push({ type, body });
        return Promise.resolve(fresh);
      },
    }),
    style: (targets: StyleTarget[]) => {
      batches.push(targets);
      return Promise.resolve();
    },
  } as unknown as EditController;
  return { edit, batches, asked };
}

const doubled = (i: ElementInfo) => ({
  width: `${Number.parseFloat((i as unknown as { width: string }).width) * 2}px`,
});

describe('[CANVAS-EDIT-011] writes while the previous pick is shown', () => {
  it('works a per-element write out from the current pick, read first', async () => {
    const { edit, batches, asked } = editor([info('b', '30px')]);
    // The pane still shows `a` while `b` is read.
    const writer = new Writer(edit, 'f1', ['b'], [info('a', '10px')], false);
    expect(writer.stale).toBe(true);
    writer.set(doubled);
    await expect.poll(() => batches.length).toBe(1);
    expect(asked).toEqual([{ type: 'uo:inspect', body: { elements: ['b'] } }]);
    expect(batches[0]).toEqual([{ element: 'b', styles: { width: '60px' } }]);
  });

  it('uses the shown values when they are the current pick', async () => {
    const { edit, batches, asked } = editor([]);
    const writer = new Writer(edit, 'f1', ['a'], [info('a', '10px')], false);
    writer.style(doubled);
    await expect.poll(() => batches.length).toBe(1);
    expect(asked).toEqual([]);
    expect(batches[0]).toEqual([{ element: 'a', styles: { width: '20px' } }]);
  });
});
