import { describe, expect, test } from 'vitest';

import {
  CanvasSaver,
  FIRST_RETRY_MS,
  MAX_RETRY_MS,
  SAVE_FAILED,
  type SaveStatus,
} from './canvasSaver.ts';

const settle = () => new Promise((r) => setTimeout(r));

/** A saver over a counter, with a hand-run clock: `tick()` runs what is due. */
function rig(fails: () => boolean) {
  let now = 0;
  const timers: { at: number; f: () => void }[] = [];
  const later = (f: () => void, ms: number) => {
    const timer = { at: now + ms, f };
    timers.push(timer);
    return () => {
      const i = timers.indexOf(timer);
      if (i >= 0) timers.splice(i, 1);
    };
  };
  const writes: number[] = [];
  const reports: string[] = [];
  const statuses: SaveStatus[] = [];
  let value = 0;
  const saver = new CanvasSaver<object, number>(() => value, {
    write: (v) => {
      writes.push(v);
      return fails() ? Promise.reject(new Error('quota')) : Promise.resolve();
    },
    status: (s) => statuses.push(s),
    report: (m) => reports.push(m),
    afterPaint: (f) => later(f, 0),
    later,
  });
  saver.attach({});
  return {
    saver,
    writes,
    reports,
    statuses,
    edit: () => {
      value += 1;
      saver.changed();
    },
    /** Moves the clock by `ms`, running what comes due, and lets the writes finish. */
    tick: async (ms: number) => {
      now += ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= now).toSorted((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        due.f();
        await settle();
      }
      await settle();
    },
    pending: () => timers.length,
  };
}

describe('CANVAS-IO-001 saving', () => {
  test('a failing write is retried after 1 s, 2 s, 4 s …, said once', async () => {
    let failing = true;
    const r = rig(() => failing);
    r.edit();
    await r.tick(0);
    expect(r.writes).toHaveLength(1);
    expect(r.reports).toEqual([SAVE_FAILED]);
    // Not every frame: nothing before the first pause.
    await r.tick(FIRST_RETRY_MS - 1);
    expect(r.writes).toHaveLength(1);
    await r.tick(1);
    expect(r.writes).toHaveLength(2);
    await r.tick(2 * FIRST_RETRY_MS - 1);
    expect(r.writes).toHaveLength(2);
    await r.tick(1);
    expect(r.writes).toHaveLength(3);
    // Edits while failing wait for the retry.
    r.edit();
    await r.tick(0);
    expect(r.writes).toHaveLength(3);
    expect(r.reports).toEqual([SAVE_FAILED]);
    failing = false;
    await r.tick(4 * FIRST_RETRY_MS);
    expect(r.writes).toHaveLength(4);
    expect(r.statuses.at(-1)).toBe('saved');
    expect(r.saver.failures).toBe(0);
    // A new failure after a success is said again.
    failing = true;
    r.edit();
    await r.tick(0);
    expect(r.reports).toEqual([SAVE_FAILED, SAVE_FAILED]);
  });

  test('the pause stops growing at 30 s', async () => {
    const r = rig(() => true);
    r.edit();
    await r.tick(0);
    for (let i = 0; i < 8; i++) await r.tick(MAX_RETRY_MS);
    const before = r.writes.length;
    await r.tick(MAX_RETRY_MS);
    expect(r.writes.length).toBe(before + 1);
  });

  test('stop() ends saving and retrying (the tab was deleted elsewhere)', async () => {
    const r = rig(() => true);
    r.edit();
    await r.tick(0);
    r.saver.stop();
    await r.tick(MAX_RETRY_MS * 4);
    r.edit();
    await r.tick(MAX_RETRY_MS);
    await r.saver.flush();
    expect(r.writes).toHaveLength(1);
    expect(r.pending()).toBe(0);
  });

  test('flush writes what is unsaved even while detaching is pending', async () => {
    const r = rig(() => false);
    r.edit();
    await r.saver.flush();
    expect(r.writes).toEqual([1]);
    expect(r.saver.dirty).toBe(false);
  });
});
