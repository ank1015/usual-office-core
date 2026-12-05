import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openFixture, paragraphs, text } from './doc-fixtures.ts';

test('[DOCS-EDIT-007] typing latency on 32 pages', async ({ page }) => {
  const blocks = Array.from({ length: 32 }, (_, i) => ({
    id: 'page' + i,
    style: 'Normal',
    runs: [{ text: 'A representative paragraph for measuring typing and pagination. '.repeat(13) }],
    pageBreakBefore: i > 0,
  }));
  const paper = { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } };
  await openFixture(
    page,
    'Typing fixture',
    JSON.stringify({ version: 1, doc: { page: paper, blocks } }),
  );
  await expect(text(page)).toBeFocused();
  await expect(page.getByRole('group', { name: 'Document status' })).toContainText('Page 1 of 32');
  const first = paragraphs(page).first();
  await first.evaluate(async () => {
    await document.fonts.ready;
  });
  const client = process.env['TYPING_PROFILE']
    ? await page.context().newCDPSession(page)
    : undefined;
  await client?.send('Profiler.enable');
  await client?.send('Profiler.start');
  const keys = 'Lorem ipsum dolor sit amet lorem ipsum dolor.';
  const timings = await first.evaluate(async (paragraph, characters) => {
    const editor = paragraph.closest('[contenteditable]');
    if (!editor) throw new Error('Expected the editable text surface');
    const durations: number[] = [];
    for (const key of characters) {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      const start = performance.now();
      await new Promise<void>((done) => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          done();
        });
        observer.observe(paragraph, { childList: true, characterData: true, subtree: true });
        editor.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: key,
          }),
        );
      });
      durations.push(performance.now() - start);
    }
    return durations.slice(5).toSorted((a, b) => a - b);
  }, keys);
  if (client) {
    const { profile } = await client.send('Profiler.stop');
    const path = test.info().outputPath('typing.cpuprofile');
    await writeFile(path, JSON.stringify(profile));
    await test.info().attach('typing.cpuprofile', { path, contentType: 'application/json' });
  }
  const median = timings[Math.floor(timings.length / 2)];
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  if (median === undefined || p95 === undefined) throw new Error('Expected typing samples');
  process.stdout.write(
    `32-page typing, median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms\n`,
  );
  await expect(first).toContainText(keys);
  expect(median).toBeLessThan(10);
});
