// The workbook container (decision 0041): any engine with a kind, changes built part by part and
// applied all or none, the book checked against a shared engine, links routed to a tab's engine.

import { expect, test } from 'vitest';

import { CoreError } from '../src/errors.ts';
import { loadBookNode } from '../src/node.ts';
import { ChangeBuilder, timeIn, Workbook, type WorkbookEngine } from '../src/book.ts';

loadBookNode();

const bot = { id: 'bot', kind: 'agent', name: 'Bot' } as const;

/** A counter per tab, written in TypeScript: the container needs only `applyPart`. */
function counter(): WorkbookEngine & { n: number } {
  const engine = {
    kind: 'counter',
    n: 0,
    applyPart(ops: readonly unknown[]) {
      const by = (ops as { add: number }[]).reduce((sum, op) => sum + op.add, 0);
      if (engine.n + by < 0) throw new CoreError('invalid_value', 'A counter is never below 0.');
      engine.n += by;
      return { reverse: [{ add: -by }] };
    },
    linkValue: (_part: string | undefined, at: { anchor: string } | { range: string }) =>
      'anchor' in at && at.anchor === 'n' ? engine.n : undefined,
  };
  return engine;
}

/** Lanes shared by every lane tab, as the sheets are by sheet tabs. */
function lanes(): WorkbookEngine & { names: Map<string, string> } {
  const names = new Map([['l1', 'Todo']]);
  return {
    kind: 'lanes',
    names,
    applyPart(ops) {
      const reverse = (ops as { lane: string; name: string }[]).map(({ lane, name }) => {
        const was = names.get(lane) ?? '';
        names.set(lane, name);
        return { lane, name: was };
      });
      return { reverse: reverse.toReversed() };
    },
    shared: {
      tabKinds: ['lane'],
      parts: () => [...names].map(([id, name]) => ({ id, name, hidden: false })),
    },
  };
}

function workbook() {
  const wb = Workbook.fromJson(
    JSON.stringify({
      id: 'w1',
      name: 'Board',
      timezone: 'Europe/Berlin',
      tabs: [
        { id: 'k1', kind: 'counter', name: 'Visitors' },
        { id: 'l', kind: 'lane', name: 'Todo', part: 'l1' },
      ],
    }),
  );
  const k1 = counter();
  wb.mount('k1', k1);
  wb.mount(undefined, lanes());
  return { wb, k1 };
}

test('a change across engines of any kind applies all or none, and reverses', () => {
  const { wb, k1 } = workbook();
  const reverse = wb.apply(
    wb
      .change({ author: bot, id: 'c1' })
      .part('counter', 'k1', [{ add: 2 }])
      .book({ type: 'renameTab', id: 'k1', name: 'Guests' }),
  );
  expect(k1.n).toBe(2);
  expect(wb.book.value.tabs[0]?.name).toBe('Guests');
  expect(reverse.id).toBe('c1:undo');
  expect(reverse.parts.map((p) => p.kind)).toEqual(['book', 'counter']);

  expect(() =>
    wb.apply(
      wb
        .change({ author: bot })
        .part('counter', 'k1', [{ add: 1 }])
        .part('counter', 'k1', [{ add: -10 }]),
    ),
  ).toThrow(/Part 2 of the change/);
  expect(k1.n).toBe(2);

  wb.apply(reverse);
  expect(k1.n).toBe(0);
  expect(wb.book.value.tabs[0]?.name).toBe('Visitors');
  expect(() => wb.apply(new ChangeBuilder({ author: bot }).part('kanban', 'x', []))).toThrow(
    /names the kanban x, not open here/,
  );
});

test("a shared engine's parts and the book's tabs change together (CHANGE-BOOK-004)", () => {
  const { wb } = workbook();
  // Renaming the lane alone leaves its tab behind: refused, and put back.
  expect(() =>
    wb.apply(wb.change({ author: bot }).part('lanes', undefined, [{ lane: 'l1', name: 'Doing' }])),
  ).toThrow();
  expect(wb.engine<ReturnType<typeof lanes>>('lanes')?.names.get('l1')).toBe('Todo');
  wb.apply(
    wb
      .change({ author: bot })
      .part('lanes', undefined, [{ lane: 'l1', name: 'Doing' }])
      .book({ type: 'renameTab', id: 'l', name: 'Doing' }),
  );
  expect(wb.book.value.tabs[1]?.name).toBe('Doing');
});

test("a link reads the tab's engine", () => {
  const { wb } = workbook();
  wb.apply(wb.change({ author: bot }).part('counter', 'k1', [{ add: 7 }]));
  expect(wb.linkValue('k1', { anchor: 'n' })).toBe(7);
  expect(() => wb.linkValue('l', { anchor: 'n' })).toThrow(/has no values/);
  expect(() => wb.linkValue('zz', { anchor: 'n' })).toThrow(/no tab/);
});

test("a change is timed in the workbook's timezone (CHANGE-SAME-001)", () => {
  const summer = Date.UTC(2026, 6, 1, 12);
  expect(timeIn('Europe/Berlin', summer)).toEqual({ unixMs: summer, utcOffsetMinutes: 120 });
  expect(timeIn('America/New_York', summer).utcOffsetMinutes).toBe(-240);
  expect(timeIn('UTC', summer).utcOffsetMinutes).toBe(0);
  const { wb } = workbook();
  const change = wb.change({ author: bot }).book({ type: 'renameBook', name: 'B' }).build();
  expect([60, 120]).toContain(change.time.utcOffsetMinutes);
  expect(() => new ChangeBuilder({ author: bot }).build()).toThrow(/at least one part/);
});
