import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { workload } from './app-perf-fixture.ts';
import { openFixture, text } from './doc-fixtures.ts';

test.use({ trace: 'off' });
test.skip(process.env['PERF'] !== '1', 'Local performance measurements');
const dir = '.notes/perf';
const label =
  process.env['PERF_RUN'] ??
  (existsSync(join(dir, 'page-baseline', '119.png')) ? 'after' : 'before');
type Fiber = {
  type?: { name?: string };
  flags: number;
  alternate?: Fiber;
  child?: Fiber;
  sibling?: Fiber;
};
declare global {
  interface Window {
    perfProbe: {
      commits: number;
      renders: Record<string, number>;
      counting: boolean;
      first?: number;
      full?: number;
      tasks: { start: number; ms: number }[];
    };
  }
}

function installProbe(pages: number) {
  const probe: Window['perfProbe'] = (window.perfProbe = {
    commits: 0,
    renders: {},
    counting: false,
    tasks: [],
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
        function visit(f: Fiber) {
          const name = f.type?.name;
          if (name && f.flags & 1) probe.renders[name] = (probe.renders[name] ?? 0) + 1;
          if (f.child !== f.alternate?.child) for (let c = f.child; c; c = c.sibling) visit(c);
        }
        visit(root.current);
      },
    },
  });
  function frame() {
    const now = performance.now();
    if (!probe.first && document.querySelector('[data-p="body0"]')) probe.first = now;
    if (probe.first && document.querySelectorAll('.doc-page').length === pages) probe.full = now;
    else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
async function frames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}
async function countRenders(page: Page) {
  await page.evaluate(() => {
    const probe = window.perfProbe;
    probe.commits = 0;
    probe.renders = {};
    probe.counting = true;
  });
  for (const key of 'xyz') {
    await page.keyboard.type(key);
    await frames(page);
  }
  return page.evaluate(() => {
    const p = window.perfProbe;
    p.counting = false;
    return {
      commits: p.commits / 3,
      perKey: Object.fromEntries(
        Object.entries(p.renders)
          .toSorted((a, b) => b[1] - a[1])
          .map(([name, n]) => [name, n / 3]),
      ),
    };
  });
}
async function typeSamples(page: Page, id: string, keys: string) {
  const p = text(page)
    .locator('[data-p="' + id + '"]')
    .first();
  await p.click({ position: { x: 12, y: 6 } });
  return p.evaluate(async (paragraph, chars) => {
    const editor = paragraph.closest('[contenteditable]');
    if (!editor) throw Error('Missing editable surface');
    const mutations: number[] = [],
      paints: number[] = [];
    for (const key of chars) {
      await new Promise(requestAnimationFrame);
      const start = performance.now();
      await new Promise<void>((done) => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          done();
        });
        observer.observe(paragraph, { subtree: true, characterData: true, childList: true });
        editor.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: key,
          }),
        );
      });
      mutations.push(performance.now() - start);
      await new Promise(requestAnimationFrame);
      paints.push(performance.now() - start);
    }
    return { mutations, paints };
  }, keys);
}
function stats(samples: number[]) {
  const sorted = samples.slice(5).toSorted((a, b) => a - b);
  return {
    median: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}
async function comparePages(page: Page) {
  const images = join(dir, 'page-baseline');
  await mkdir(images, { recursive: true });
  const pages = page.locator('.doc-page');
  for (let i = 0; i < (await pages.count()); i++) {
    const shot = await pages.nth(i).screenshot({ caret: 'hide', animations: 'disabled' });
    const path = join(images, String(i) + '.png');
    if (label === 'before') {
      await writeFile(path, shot);
      continue;
    }
    const original = await readFile(path);
    if (original.equals(shot)) continue;
    const changed = await page.evaluate(
      async (pair) => {
        const [a, b] = await Promise.all(
          pair.map(async (png) => {
            const img = new Image();
            img.src = 'data:image/png;base64,' + png;
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw Error('Missing 2D canvas');
            ctx.drawImage(img, 0, 0);
            return ctx.getImageData(0, 0, img.width, img.height).data;
          }),
        );
        if (!a || !b || a.length !== b.length) return -1;
        let count = 0;
        for (let p = 0; p < a.length; p += 4)
          if (
            a[p] !== b[p] ||
            a[p + 1] !== b[p + 1] ||
            a[p + 2] !== b[p + 2] ||
            a[p + 3] !== b[p + 3]
          )
            count++;
        return count;
      },
      [original.toString('base64'), shot.toString('base64')],
    );
    if (changed) await writeFile(join(dir, label + '-page-' + i + '.png'), shot);
    expect(changed, 'Page ' + (i + 1) + ' changed pixels').toBe(0);
  }
}

for (const long of [false, true])
  test('[DOCS-EDIT-007] app performance ' + (long ? 'long' : 'small'), async ({ page }) => {
    test.setTimeout(900_000);
    await mkdir(dir, { recursive: true });
    await page.setViewportSize({ width: 1600, height: 1380 });
    await page.addInitScript(installProbe, long ? 120 : 1);
    await openFixture(page, 'Performance', workload(long));
    await expect(page.locator('.doc-page')).toHaveCount(long ? 120 : 1, { timeout: 90_000 });
    await expect(text(page)).toBeFocused();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await frames(page);
    const result: Record<string, unknown> = {};
    const probe = await page.evaluate(() => window.perfProbe);
    result['open'] = {
      first: probe.first,
      full: probe.full,
      tasks: probe.tasks.filter((t) => t.start < (probe.full ?? 0)),
    };
    const client = await page.context().newCDPSession(page);
    await client.send('HeapProfiler.collectGarbage');
    result['heap'] = (await client.send('Runtime.getHeapUsage')).usedSize;
    async function phase(name: string, action: () => Promise<unknown>) {
      const start = await page.evaluate(() => performance.now());
      const value = await action();
      await frames(page);
      result[name] = {
        value,
        ...(await page.evaluate(
          (since) => ({
            elapsed: performance.now() - since,
            tasks: window.perfProbe.tasks.filter((t) => t.start >= since),
          }),
          start,
        )),
      };
    }
    async function recordProfile(name: string, action: () => Promise<unknown>) {
      await client.send('Profiler.enable');
      // 0.2 ms samples: ten keys at the default 1 ms leave too few to attribute.
      await client.send('Profiler.setSamplingInterval', { interval: 200 });
      await client.send('Profiler.start');
      await action();
      const { profile } = await client.send('Profiler.stop');
      await writeFile(join(dir, label + '-' + name + '.cpuprofile'), JSON.stringify(profile));
    }
    if (long) await comparePages(page);
    for (const i of long ? [0, 59, 119] : [0]) {
      await phase('typing' + i, async () => {
        const sample = await typeSamples(page, 'body' + i, 'Warmupabcdefghijklmnopqrstuv');
        return { dom: stats(sample.mutations), paintOpportunity: stats(sample.paints) };
      });
    }
    const target = long ? 'body59' : 'body0';
    await text(page)
      .locator('[data-p="' + target + '"]')
      .first()
      .click();
    await frames(page);
    const react = await countRenders(page);
    result['react'] = react;
    // Function names are available in an unminified production Vite build.
    if (process.env['PERF_ASSERT_RENDERS'] === '1' && long) {
      expect(react.perKey['ParagraphText']).toBe(1);
      for (const name of [
        'DocRibbon',
        'DocStatus',
        'DocRuler',
        'PaperStack',
        'TableBlock',
        'PageMargins',
        'Note',
        'Field',
        'EditablePicture',
        'PictureOptions',
        'ObjectMenu',
        'DocTabRibbon',
        'RibbonTab',
        'RibbonKeyTips',
        'DocLayout',
        'LayoutParagraph',
        'TrackingGroup',
        'CommentGroup',
        'Group',
        'Button',
        'Dropdown',
        'MenuButton',
        'SplitButton',
        'ParagraphSpinBox',
        'ComboBox',
        'ThreadSummary',
      ])
        expect(react.perKey[name] ?? 0, name).toBe(0);
    }
    if (long) {
      await recordProfile('typing', () => typeSamples(page, target, 'abcdefghij'));
      await recordProfile('scroll', () =>
        phase('scroll', () =>
          page.locator('.doc-canvas').evaluate(async (el) => {
            el.scrollTop = 0;
            const end = el.scrollHeight - el.clientHeight;
            let prev = await new Promise<number>((r) => requestAnimationFrame(r));
            const intervals: number[] = [];
            for (let n = 1; n <= 240; n++) {
              el.scrollTop = (end * n) / 240;
              const now = await new Promise<number>((r) => requestAnimationFrame(r));
              intervals.push(now - prev);
              prev = now;
            }
            return {
              frames: intervals.length,
              over16: intervals.filter((n) => n > 16).length,
              over25: intervals.filter((n) => n > 25).length,
              p95: intervals.toSorted((a, b) => a - b)[Math.ceil(intervals.length * 0.95) - 1],
            };
          }),
        ),
      );
      await page.setViewportSize({ width: 1600, height: 3900 });
      await page.locator('.doc-canvas').evaluate((el) => (el.scrollTop = 0));
      await frames(page);
      await phase('selection', async () => {
        const at = async (id: string) =>
          text(page)
            .locator('[data-p="' + id + '"] [data-at="0"]')
            .first()
            .evaluate((el) => {
              const r = new Range();
              r.selectNodeContents(el);
              const box = r.getClientRects()[0];
              if (!box) throw Error('Missing glyph bounds');
              return { x: box.left + 2, y: box.top + box.height / 2 };
            });
        const a = await at('body0');
        const b = await at('body2');
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 16 });
        await page.mouse.up();
        expect(
          await page.evaluate(() => document.getSelection()?.toString().length),
        ).toBeGreaterThan(10);
      });
      await page.setViewportSize({ width: 1600, height: 1380 });
      await phase('menu', async () => {
        await page
          .getByRole('tabpanel', { name: 'Home' })
          .getByRole('button', { name: 'Bullets options', exact: true })
          .click();
        await expect(page.getByRole('menu').first()).toBeVisible();
        await page.keyboard.press('Escape');
      });
      await phase('tabs', async () => {
        for (const name of ['Insert', 'Review', 'Home'])
          await page.getByRole('tab', { name, exact: true }).click();
      });
      await phase('styles', async () => {
        await page.getByRole('button', { name: 'Styles list', exact: true }).click();
        await page.getByRole('menuitem', { name: 'See More Styles', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Styles', exact: true })).toBeVisible();
      });
      await phase('comments', async () => {
        await page.getByRole('button', { name: 'Comments', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Comments', exact: true })).toBeVisible();
      });
    }
    await writeFile(
      join(dir, label + '-' + (long ? 'long' : 'small') + '.json'),
      JSON.stringify(result, null, 2),
    );
  });

for (const file of [
  'Thesis-Dissertation-Template-2024.docx',
  'Assurance_Review_Report_Template_V3.1_August_2025.docx',
]) {
  test('Local Word opening ' + file, async ({ page }) => {
    const folder = process.env['PERF_WORD_DIR'];
    test.skip(!folder, 'Supply the local Word comparison folder');
    const { loadCoreNode, snapshotFromDocx } = await import('../../packages/core/src/node.ts');
    loadCoreNode();
    const { content } = snapshotFromDocx(await readFile(join(folder ?? '', file)));
    await page.addInitScript(() => {
      const selector = '.doc-body-input p';
      function first() {
        if (document.querySelector(selector)) performance.mark('first-page');
        else requestAnimationFrame(first);
      }
      requestAnimationFrame(first);
    });
    await openFixture(page, file, content);
    await expect(text(page)).toBeFocused();
    await frames(page);
    const result = await page.evaluate(() => ({
      first: performance.getEntriesByName('first-page')[0]?.startTime,
      pages: document.querySelectorAll('.doc-page').length,
    }));
    await writeFile(join(dir, label + '-' + file + '.json'), JSON.stringify(result));
  });
}

test('[DOCS-EDIT-007] typing with the ruler and panes visible', async ({ page }) => {
  test.setTimeout(120_000);
  await mkdir(dir, { recursive: true });
  await page.setViewportSize({ width: 1600, height: 1380 });
  await page.addInitScript(installProbe, 120);
  await openFixture(page, 'Pane performance', workload(true));
  await expect(page.locator('.doc-page')).toHaveCount(120);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  const ruler = page.getByRole('group', { name: 'Ruler', exact: true });
  if (!(await ruler.isVisible()))
    await page.getByRole('button', { name: 'Ruler', exact: true }).click();
  await expect(ruler).toBeVisible();
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  const result: Record<string, Awaited<ReturnType<typeof countRenders>>> = {};
  for (const pane of ['Styles Pane', 'Comments']) {
    if (pane === 'Comments') await page.getByRole('button', { name: pane, exact: true }).click();
    else {
      // Word opens the Styles pane from the Styles list's See More Styles.
      await page.getByRole('button', { name: 'Styles list', exact: true }).click();
      await page.getByRole('menuitem', { name: 'See More Styles', exact: true }).click();
    }
    await expect(
      page.getByRole('heading', { name: pane === 'Comments' ? pane : 'Styles', exact: true }),
    ).toBeVisible();
    // An ordinary word in an unannotated paragraph, with the same style and indent throughout.
    await text(page)
      .locator('[data-p="body59"]')
      .first()
      .click({ position: { x: 12, y: 6 } });
    await page.keyboard.type('a');
    await frames(page);
    result[pane] = await countRenders(page);
  }
  await writeFile(join(dir, label + '-panes.json'), JSON.stringify(result, null, 2));
  if (process.env['PERF_ASSERT_RENDERS'] === '1') {
    for (const measured of Object.values(result)) {
      expect(measured.perKey['ParagraphText']).toBe(1);
      for (const name of [
        'DocRuler',
        'StylesList',
        'CommentsPaneBody',
        'TaskPaneHost',
        'ThreadBody',
        'ThreadSummary',
      ])
        expect(measured.perKey[name] ?? 0, name).toBe(0);
    }
  }
});
