// The app's speed on the reference machine (SLIDES-RENDER-005): timings the app keeps as User
// Timing measures, read here. A timing depends on the machine, so this runs only with
// PERFORMANCE=1, on the reference machine, never in CI:
//
//   PERFORMANCE=1 PREVIEW_PORT=<port> npx playwright test spec/acceptance/app-performance.spec.ts --project spec
//
// The medians it prints go into spec/slides/phase3-check.md.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env['PERFORMANCE'], 'Runs only with PERFORMANCE=1, on the reference machine');
test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });

// One at a time: a test running beside another slows it.
test.describe.configure({ mode: 'serial' });

const RUNS = 10;

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

type Timing = { layout: number; paint: number; frame: number };

/** The timings of the slide's frame that `act` brings about, in ms: the engine's layout, the
 * painter's paint, and the frame from the change to the paint's end. */
async function frame(page: Page, act: () => Promise<void>): Promise<Timing> {
  await page.evaluate(() => performance.clearMeasures('slides:frame'));
  await act();
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName('slides:frame').length))
    .toBeGreaterThan(0);
  const [layout = 0, paint = 0, last = 0] = await page.evaluate(() =>
    ['slides:layout', 'slides:paint', 'slides:frame'].map(
      (name) => performance.getEntriesByName(name).at(-1)?.duration ?? 0,
    ),
  );
  return { layout, paint, frame: last };
}

/** The medians of runs, as one line. */
function medians(runs: Timing[]): Timing & { line: string } {
  const m = {
    layout: median(runs.map((r) => r.layout)),
    paint: median(runs.map((r) => r.paint)),
    frame: median(runs.map((r) => r.frame)),
  };
  const line = `frame ${m.frame.toFixed(1)} ms (layout ${m.layout.toFixed(1)}, paint ${m.paint.toFixed(1)})`;
  return { ...m, line };
}

/** Two slides of 30 objects with 10 words each, at 1280 × 720, opened. */
async function openDeck(page: Page) {
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Speed.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: readFileSync('spec/acceptance/fixtures/slides-30-objects.pptx'),
  });
  const thumbnails = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
  await expect(thumbnails).toHaveCount(2);
  return thumbnails;
}

test('SLIDES-RENDER-005: a slide of 30 objects and 300 words in 16 ms, an edit in 8 ms', async ({
  page,
}) => {
  const thumbnails = await openDeck(page);
  // At 100%: the slide painted 1280 wide.
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom', exact: true }).click();
  const zoom = page.getByRole('dialog', { name: 'Zoom to' });
  await zoom.getByLabel('100%').check();
  await zoom.getByRole('button', { name: 'OK' }).click();
  await page.evaluate(() => document.fonts.ready);

  // A slide shown: laid out and painted. The first two warm the fonts and the measures.
  const shown: Timing[] = [];
  for (let i = 0; i < RUNS + 2; i++) {
    const ms = await frame(page, () => thumbnails.nth((i + 1) % 2).click());
    if (i >= 2) shown.push(ms);
  }

  // One edit to one object: a letter typed into its text.
  await thumbnails.first().click();
  const slide = await page.getByRole('img', { name: 'Slide', exact: true }).boundingBox();
  if (!slide) throw new Error('No slide');
  const scale = slide.width / 1280;
  // The fourth object, 640 to 840 across and 10 to 140 down.
  await page.mouse.dblclick(slide.x + 740 * scale, slide.y + 75 * scale);
  await page.keyboard.press('End');
  const edits: Timing[] = [];
  for (let i = 0; i < RUNS + 2; i++) {
    const ms = await frame(page, () => page.keyboard.type('x'));
    if (i >= 2) edits.push(ms);
  }

  const slideTimes = medians(shown);
  const editTimes = medians(edits);
  // The medians are what this test is run for.
  // oxlint-disable-next-line no-console
  console.log(
    `SLIDES-RENDER-005 medians of ${RUNS}: a slide shown, ${slideTimes.line}; an edit, ${editTimes.line}`,
  );
  expect(slideTimes.frame).toBeLessThanOrEqual(16);
  expect(editTimes.frame).toBeLessThanOrEqual(8);
});

test('SLIDES-RENDER-005: only the thumbnails in view are drawn', async ({ page }) => {
  const thumbnails = await openDeck(page);
  const list = page.getByRole('listbox', { name: 'Slides' });
  // 64 slides: every slide duplicated five times over.
  await thumbnails.first().click();
  for (let i = 0; i < 5; i++) {
    await list.press('ControlOrMeta+a');
    await list.press('ControlOrMeta+d');
  }
  await expect(thumbnails).toHaveCount(64);
  // Opened again: the pane scrolled to the shown slide.
  await page.reload();
  await expect(thumbnails).toHaveCount(64);
  await page.waitForTimeout(500);

  /** The thumbnails drawn, and those in the pane's view. */
  const counts = () =>
    list.evaluate((el) => {
      const view = el.getBoundingClientRect();
      const canvases = [...el.querySelectorAll<HTMLCanvasElement>('.sl-thumb-canvas')];
      const inView = canvases.filter((c) => {
        const at = c.getBoundingClientRect();
        return at.bottom > view.top && at.top < view.bottom;
      });
      return {
        drawn: canvases.filter((c) => c.dataset['drawn']).length,
        inView: inView.length,
        inViewDrawn: inView.filter((c) => c.dataset['drawn']).length,
      };
    });
  const top = await counts();
  // Those in view are drawn, and of the rest only a pane's height more above and below.
  expect(top.inViewDrawn).toBe(top.inView);
  expect(top.drawn).toBeLessThanOrEqual(top.inView * 3 + 2);

  // Scrolled to the end: those now in view are drawn.
  await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect.poll(async () => (await counts()).inViewDrawn).toBe(top.inView);
  const end = await counts();
  // oxlint-disable-next-line no-console
  console.log(
    `SLIDES-RENDER-005 thumbnails of 64 slides: ${top.drawn} drawn, ${top.inView} in view; ` +
      `${end.drawn} drawn after scrolling to the end`,
  );
  expect(end.drawn).toBeLessThan(64);
});
