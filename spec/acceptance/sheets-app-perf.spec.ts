// The Sheets app's performance (`.notes/SHEETPERF.md`, App): typing and committing cells,
// React's work per key, scrolling, a drag selection, the ribbon and Format Cells, and the heap.
// Local measurements only: skipped unless PERF=1. React components are named in the results
// when the app is built without minifying (`pnpm --filter @usual-office/web build --minify false`).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { newDocument } from './doc-fixtures.ts';
import { sheetPerfWorkbook } from './sheet-perf-fixture.ts';

test.use({ trace: 'off' });
test.skip(process.env['PERF'] !== '1', 'Local performance measurements');
const dir = '.notes/perf';
const label = process.env['PERF_RUN'] ?? 'run';

type Fiber = {
  type?: { name?: string; displayName?: string; type?: { name?: string } };
  flags: number;
  alternate?: Fiber;
  child?: Fiber;
  sibling?: Fiber;
};
type Probe = {
  commits: number;
  renders: Record<string, number>;
  /** With PERF_TRACE: the first components drawn in each commit. */
  trace?: string[][];
  counting: boolean;
  shown?: number;
  tasks: { start: number; ms: number }[];
  pending?: Promise<number>;
  arm: (type: string, ready?: string) => void;
};
declare global {
  interface Window {
    sheetProbe: Probe;
    sheetWorkload?: typeof sheetPerfWorkbook;
  }
}

function installProbe() {
  const probe: Probe = (window.sheetProbe = {
    commits: 0,
    renders: {},
    counting: false,
    tasks: [],
    /**
     * Times the next `type` event: from its timestamp to the end of the first frame after it in
     * which `ready` (a selector) matches, measured after that frame's paint (a message posted
     * from its animation frame callback runs once the frame is done).
     */
    arm(type, ready) {
      probe.pending = new Promise((resolve) => {
        addEventListener(
          type,
          (e) => {
            const start = e.timeStamp;
            const check = () =>
              requestAnimationFrame(() => {
                if (ready && !document.querySelector(ready)) return check();
                const channel = new MessageChannel();
                channel.port1.addEventListener('message', () => resolve(performance.now() - start));
                channel.port1.start();
                channel.port2.postMessage(0);
              });
            check();
          },
          { capture: true, once: true },
        );
      });
    },
  });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) probe.tasks.push({ start: e.startTime, ms: e.duration });
  }).observe({ type: 'longtask', buffered: true });
  // React's DevTools commit hook. A reused child pointer marks a bailed-out subtree.
  Object.assign(window, {
    __REACT_DEVTOOLS_GLOBAL_HOOK__: {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberUnmount: () => {},
      onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
        if (!probe.counting) return;
        probe.commits++;
        const drawn: string[] = [];
        probe.trace?.push(drawn);
        function visit(f: Fiber) {
          const name = f.type?.name || f.type?.displayName || f.type?.type?.name;
          if (name && f.flags & 1) {
            probe.renders[name] = (probe.renders[name] ?? 0) + 1;
            if (drawn.length < 12) drawn.push(name);
          }
          if (f.child !== f.alternate?.child) for (let c = f.child; c; c = c.sibling) visit(c);
        }
        visit(root.current);
      },
    },
  });
  function frame() {
    if (document.querySelector('[role="gridcell"][aria-label="A1"]'))
      probe.shown = performance.now();
    else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/** Opens the workload, generated in the page, as the shipped native snapshot. */
async function openWorkload(page: Page, size: 'small' | 'large') {
  await newDocument(page);
  const book = page.url().split('#/book/')[1]?.split('/')[0];
  if (!book) throw new Error('Workbook did not open');
  await page.addScriptTag({ content: `window.sheetWorkload = ${sheetPerfWorkbook.toString()};` });
  const tab = await page.evaluate(
    async ({ workbook, workload }) => {
      const content = window.sheetWorkload?.(workload) ?? '';
      delete window.sheetWorkload;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('usual-office-documents', 1);
        req.addEventListener('success', () => resolve(req.result));
        req.addEventListener('error', () => reject(req.error));
      });
      const tx = db.transaction('documents', 'readwrite');
      const store = tx.objectStore('documents');
      const common = {
        book: workbook,
        bookName: 'Performance',
        createdAt: 1,
        updatedAt: 1,
        lastOpenedAt: 1,
      };
      // Written as a workbook saved before the log: its book is worked out from these records
      // when it opens (spec/changes CHANGE-LOG-009).
      store.delete(workbook + '/book');
      store.add({
        ...common,
        id: workbook + '/sheets',
        kind: 'sheets',
        name: '',
        tab: -1,
        content,
      });
      const count = workload === 'large' ? 5 : 1;
      const ids = Array.from({ length: count }, (_, i) => {
        const tabId = crypto.randomUUID();
        store.add({
          ...common,
          id: tabId,
          name: 'Sheet' + (i + 1),
          sheet: 'sheet-' + (i + 1),
          kind: 'sheet',
          tab: i + 1,
          content: '',
        });
        return tabId;
      });
      await new Promise<void>((resolve, reject) => {
        tx.addEventListener('complete', () => resolve());
        tx.addEventListener('abort', () => reject(tx.error));
      });
      db.close();
      return ids[0];
    },
    { workbook: book, workload: size },
  );
  // Loaded again, on the workspace: the page's open copy of the workbook had the book replaced.
  await page.goto('/#/');
  await page.reload();
  const start = Date.now();
  await page.goto('/#/book/' + book + '/' + tab);
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toBeVisible({
    timeout: 120_000,
  });
  return Date.now() - start;
}

async function frames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

/** Times an action: its `type` event to the frame painted after it in which `ready` matches. */
async function timed(page: Page, type: string, action: () => Promise<unknown>, ready?: string) {
  await page.evaluate(([t, r]) => window.sheetProbe.arm(t ?? '', r), [type, ready] as const);
  await action();
  return page.evaluate(() => window.sheetProbe.pending ?? Promise.resolve(NaN));
}

const round = (n: number | undefined) => Math.round((n ?? NaN) * 10) / 10;

function stats(samples: number[], skip = 0) {
  const sorted = samples.slice(skip).toSorted((a, b) => a - b);
  return {
    n: sorted.length,
    median: round(sorted[Math.floor(sorted.length / 2)]),
    p95: round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
  };
}

/** React's commits and the components rendered, per action, over `times` of them. */
async function countRenders(page: Page, times: number, action: (i: number) => Promise<unknown>) {
  await page.evaluate(() => {
    const probe = window.sheetProbe;
    probe.commits = 0;
    probe.renders = {};
    probe.counting = true;
  });
  if (process.env['PERF_TRACE'] === '1') await page.evaluate(() => (window.sheetProbe.trace = []));
  for (let i = 0; i < times; i++) {
    await action(i);
    await frames(page);
  }
  return page.evaluate((n) => {
    const p = window.sheetProbe;
    p.counting = false;
    return {
      ...(p.trace ? { trace: p.trace.splice(0) } : {}),
      commits: p.commits / n,
      renders: Object.fromEntries(
        Object.entries(p.renders)
          .toSorted((a, b) => b[1] - a[1])
          .map(([name, count]) => [name, Math.round((count / n) * 100) / 100]),
      ),
    };
  }, times);
}

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const cellInput = (page: Page) => page.getByRole('textbox', { name: 'Cell input', exact: true });

async function goTo(page: Page, address: string) {
  await nameBox(page).click();
  await nameBox(page).fill(address);
  await page.keyboard.press('Enter');
  await expect(cellInput(page)).toBeFocused();
  await frames(page);
}

/** Scrolls the grid along an axis, one step per frame, and reports the frames' intervals. */
async function scrollFrames(page: Page, axis: 'x' | 'y', steps: number) {
  return grid(page).evaluate(
    async (el, { along, count }) => {
      const vertical = along === 'y';
      const set = (v: number) => (vertical ? (el.scrollTop = v) : (el.scrollLeft = v));
      set(0);
      let prev = await new Promise<number>((r) => requestAnimationFrame(r));
      const intervals: number[] = [];
      for (let n = 1; n <= count; n++) {
        // The extent grows as the view goes on: always to the end of what is there now.
        const end = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
        set(Math.round((end * n) / count));
        const now = await new Promise<number>((r) => requestAnimationFrame(r));
        intervals.push(now - prev);
        prev = now;
      }
      const sorted = intervals.toSorted((a, b) => a - b);
      return {
        frames: intervals.length,
        over16: intervals.filter((n) => n > 16.8).length,
        over25: intervals.filter((n) => n > 25).length,
        over50: intervals.filter((n) => n > 50).length,
        p50: Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 10) / 10,
        p95: Math.round((sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0) * 10) / 10,
        total: Math.round(intervals.reduce((a, b) => a + b, 0)),
      };
    },
    { along: axis, count: steps },
  );
}

for (const size of ['small', 'large'] as const)
  test('[SHEETPERF] sheets app performance ' + size, async ({ page }) => {
    test.setTimeout(900_000);
    await mkdir(dir, { recursive: true });
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.addInitScript(installProbe);
    const result: Record<string, unknown> = {};
    result['open'] = { elapsed: await openWorkload(page, size) };
    await expect(cellInput(page)).toBeFocused();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await frames(page);
    const client = await page.context().newCDPSession(page);
    await client.send('HeapProfiler.collectGarbage');
    result['heap'] = Math.round((await client.send('Runtime.getHeapUsage')).usedSize / 1024 / 1024);

    async function phase(name: string, action: () => Promise<unknown>) {
      const start = await page.evaluate(() => performance.now());
      const value = await action();
      await frames(page);
      const after = await page.evaluate(
        (since) => ({
          elapsed: Math.round(performance.now() - since),
          tasks: window.sheetProbe.tasks.filter((t) => t.start >= since),
        }),
        start,
      );
      result[name] = {
        value,
        elapsed: after.elapsed,
        longTasks: after.tasks.length,
        longTaskMs: Math.round(after.tasks.reduce((a, t) => a + t.ms, 0)),
      };
    }
    async function profile(name: string, action: () => Promise<unknown>) {
      if (process.env['PERF_PROFILE'] !== '1') return action();
      await client.send('Profiler.enable');
      await client.send('Profiler.setSamplingInterval', { interval: 200 });
      await client.send('Profiler.start');
      const value = await action();
      const stopped = await client.send('Profiler.stop');
      await writeFile(
        join(dir, `sheets-${label}-${size}-${name}.cpuprofile`),
        JSON.stringify(stopped.profile),
      );
      return value;
    }

    // Typing in a cell: each key to the frame painted after it, the first (starting the edit)
    // apart from the rest.
    const typingCell = size === 'large' ? 'V5' : 'L5';
    await goTo(page, typingCell);
    await phase('typing', () =>
      profile('typing', async () => {
        const samples: number[] = [];
        for (const key of 'Warmupabcdefghijklmnopqrstuvwxyz') {
          samples.push(await timed(page, 'keydown', () => page.keyboard.press(key)));
        }
        await page.keyboard.press('Escape');
        await frames(page);
        return { start: Math.round(samples[0] ?? NaN), keys: stats(samples, 6) };
      }),
    );

    // Committing: Enter to the frame painted after it.
    await goTo(page, typingCell);
    await phase('commit', () =>
      profile('commit', async () => {
        const samples: number[] = [];
        for (let i = 0; i < 12; i++) {
          await page.keyboard.type(String(100 + i));
          await frames(page);
          samples.push(await timed(page, 'keydown', () => page.keyboard.press('Enter')));
          await frames(page);
        }
        return stats(samples, 2);
      }),
    );

    // React's work: the components rendered per key while editing, per commit, per move.
    await goTo(page, typingCell);
    await page.keyboard.type('1');
    await frames(page);
    const keys = await countRenders(page, 4, (i) => page.keyboard.press('abcd'[i] ?? 'a'));
    const commits = await countRenders(page, 3, async () => {
      await page.keyboard.press('Enter');
      await frames(page);
      await page.keyboard.type('7');
    });
    await page.keyboard.press('Escape');
    await frames(page);
    const moves = await countRenders(page, 4, () => page.keyboard.press('ArrowDown'));
    const startEdit = await countRenders(page, 3, async () => {
      await page.keyboard.press('x');
      await frames(page);
      await page.keyboard.press('Escape');
    });
    result['react'] = {
      perKey: keys,
      perCommit: commits,
      perMove: moves,
      startAndCancel: startEdit,
    };

    // Moving the active cell with the arrows.
    await goTo(page, 'B3');
    await phase('arrows', async () => {
      const samples: number[] = [];
      for (let i = 0; i < 20; i++)
        samples.push(await timed(page, 'keydown', () => page.keyboard.press('ArrowDown')));
      return stats(samples, 2);
    });

    if (size === 'large') {
      await goTo(page, 'A1');
      await phase('scrollDown', () => profile('scroll', () => scrollFrames(page, 'y', 240)));
      await grid(page).evaluate((el) => (el.scrollTop = 0));
      await frames(page);
      await phase('scrollAcross', () => scrollFrames(page, 'x', 120));
      await grid(page).evaluate((el) => (el.scrollLeft = 0));
      await frames(page);

      // Dragging a selection down 1,000 rows: the grid is scrolled a step at a time while the
      // pointer is held at its bottom, as autoscroll does.
      await goTo(page, 'B3');
      await phase('dragSelect', async () => {
        const box = await grid(page).boundingBox();
        const b3 = await page.getByRole('gridcell', { name: 'B3', exact: true }).boundingBox();
        if (!box || !b3) throw new Error('Missing grid');
        await page.mouse.move(b3.x + 10, b3.y + 5);
        await page.mouse.down();
        const samples: number[] = [];
        const y = box.y + box.height - 40;
        for (let i = 1; i <= 50; i++) {
          await grid(page).evaluate((el) => (el.scrollTop += 400));
          samples.push(
            await timed(page, 'pointermove', () => page.mouse.move(b3.x + 10, y - (i % 2))),
          );
        }
        // Read while dragging: the name box shows the size of the selection being made.
        const shown = await nameBox(page).inputValue();
        await page.mouse.up();
        return { name: shown, step: stats(samples, 2) };
      });
    }

    // The ribbon: a menu, the tabs, and Format Cells.
    await goTo(page, 'B3');
    await phase('menu', async () => {
      const samples: number[] = [];
      for (let i = 0; i < 5; i++) {
        samples.push(
          await timed(
            page,
            'click',
            () =>
              page
                .getByRole('tabpanel', { name: 'Home' })
                .getByRole('button', { name: 'Borders options', exact: true })
                .click(),
            '[role="menu"]',
          ),
        );
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toHaveCount(0);
      }
      return stats(samples, 1);
    });
    await phase('tabs', async () => {
      const samples: number[] = [];
      for (const name of ['Insert', 'Formulas', 'Data', 'Review', 'View', 'Home', 'Insert', 'Home'])
        samples.push(
          await timed(
            page,
            'click',
            () => page.getByRole('tab', { name, exact: true }).click(),
            `[role="tab"][aria-selected="true"] [data-text="${name}"]`,
          ),
        );
      return stats(samples);
    });
    await cellInput(page).focus();
    await phase('formatCells', async () => {
      const samples: number[] = [];
      for (let i = 0; i < 4; i++) {
        samples.push(
          await timed(
            page,
            'keydown',
            () => page.keyboard.press('ControlOrMeta+1'),
            'aside[aria-label="All formatting options"]',
          ),
        );
        await page.getByRole('button', { name: 'Close', exact: true }).last().click();
        await expect(
          page.getByRole('complementary', { name: 'All formatting options' }),
        ).toHaveCount(0);
        await cellInput(page).focus();
      }
      return stats(samples, 1);
    });

    await writeFile(
      join(dir, `sheets-${label}-${size}.json`),
      JSON.stringify(result, null, 2) + '\n',
    );
  });
