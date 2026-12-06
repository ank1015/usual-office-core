import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { Document as Model, loadCoreNode, snapshotFromDocx } from '../../packages/core/src/node.ts';
import { longDocument } from '../../packages/core/test/perf-fixture.ts';
import { openFixture, text } from './doc-fixtures.ts';

test.skip(process.env['PERF'] !== '1', 'Build the opt-in boundary profiler first');
test.describe.configure({ mode: 'serial', timeout: 180000 });

async function totals(page: Page, action: string) {
  const samples = await page.evaluate(() => globalThis.boundarySamples.splice(0));
  const workers = await page.evaluate(() => globalThis.boundaryWorkerSamples?.splice(0) ?? []);
  const counts: Record<string, number> = {};
  for (const s of samples) counts[s.method] = (counts[s.method] ?? 0) + 1;
  const sum = (key: 'input' | 'output' | 'elapsed' | 'serde', method?: string) =>
    +samples.reduce((n, s) => n + (!method || s.method === method ? s[key] : 0), 0).toFixed(2);
  process.stdout.write(
    JSON.stringify({
      action,
      calls: samples.length,
      counts,
      workers,
      input: sum('input'),
      output: sum('output'),
      ms: sum('elapsed'),
      serde: sum('serde'),
      snapshot: {
        ms: sum('elapsed', 'toJson'),
        serde: sum('serde', 'toJson'),
        output: sum('output', 'toJson'),
      },
    }) + '\n',
  );
}

for (const name of ['long', 'thesis', 'assurance']) {
  test('boundary on ' + name, async ({ page }) => {
    globalThis.boundarySerde = () => {};
    loadCoreNode();
    let content: string;
    if (name === 'long') {
      const { doc, comments } = longDocument();
      using model = Model.fromDoc(doc, comments);
      content = model.toJson();
    } else {
      const path = process.env[name === 'thesis' ? 'THESIS_DOCX' : 'ASSURANCE_DOCX'];
      if (!path) return test.skip(true, 'Local Word fixture unavailable');
      content = snapshotFromDocx(readFileSync(path)).content;
    }
    await openFixture(page, name, content);
    await expect(text(page)).toBeVisible();
    const hash = new URL(page.url()).hash;
    await page.getByRole('link', { name: 'Back to the workspace' }).click();
    await expect(text(page)).toHaveCount(0);
    const ms = await page.evaluate(async (route) => {
      globalThis.boundarySamples.length = 0;
      const start = performance.now();
      location.hash = route;
      do {
        await new Promise(requestAnimationFrame);
      } while (!document.querySelector('[contenteditable] p'));
      await new Promise(requestAnimationFrame);
      return performance.now() - start;
    }, hash);
    process.stdout.write(name + ' route to first paint (ms) ' + ms + '\n');
    await totals(page, 'open ' + name);
    if (name !== 'assurance') {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Export', exact: true }).hover();
      await page.getByRole('menuitem', { name: 'This Document', exact: true }).hover();
      const download = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
      await download;
      await totals(page, 'export ' + name);
    }
    if (name !== 'long') return;
    const target = text(page).getByText('Evidence on page 60.', { exact: false }).first();
    await target.click({ position: { x: 16, y: 8 } });
    await expect(page.getByRole('group', { name: 'Document status' })).toContainText('of 120');
    for (const [action, edit] of [
      ['keystroke', () => page.keyboard.insertText('x')],
      ['Enter', () => page.keyboard.press('Enter')],
      [
        'paste',
        () =>
          text(page).evaluate((el) => {
            const data = new DataTransfer();
            data.setData(
              'text/plain',
              Array<string>(4).fill('New evidence. '.repeat(40)).join('\n'),
            );
            el.dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
            );
          }),
      ],
      ['undo', () => page.keyboard.press('ControlOrMeta+z')],
      [
        'format',
        async () => {
          await page.keyboard.press('Shift+ArrowLeft');
          await page.keyboard.press('ControlOrMeta+b');
        },
      ],
    ] as const) {
      await page.evaluate(() => {
        globalThis.boundarySamples.length = 0;
      });
      await edit();
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
      });
      await totals(page, action);
      await expect(page.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
      await totals(page, action + ' deferred');
    }
  });
}
