// SLIDES-RENDER-003: the painter against PowerPoint's own pictures of the corpus
// (spec/slides/corpus/powerpoint/renders). Each deck is opened, exported as images (every slide
// painted at 1920 wide), and each slide compared with PowerPoint's picture at the picture's
// size: the share of pixels whose colour differs by more than 64 in a channel must stay at or
// below the threshold recorded for that slide in renders/thresholds.json.
//
// UPDATE_THRESHOLDS=1 records the differences measured now, with room for other machines'
// fonts and anti-aliasing (CI draws on Linux): twice the difference, and at least 1.5 points
// more.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const ROOT = 'spec/slides/corpus/powerpoint';
const THRESHOLDS = `${ROOT}/renders/thresholds.json`;
const decks = readdirSync(`${ROOT}/renders`).filter((d) => !d.includes('.'));
const recorded = JSON.parse(readFileSync(THRESHOLDS, 'utf8')) as Record<string, number>;
const update = Boolean(process.env['UPDATE_THRESHOLDS']);
/** PowerPoint's export of 10-structure numbers its pictures in another order: picture N is the
 * deck's slide ORDER[N - 1]. */
const ORDER: Record<string, number[]> = { '10-structure': [4, 2, 1, 3, 5, 6, 7, 8] };

test.use({ viewport: { width: 1512, height: 862 } });
if (update) test.describe.configure({ mode: 'serial' });

/** The files of a stored zip, as the app's export writes it. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (zip.readUInt32LE(at) === 0x04034b50) {
    const size = zip.readUInt32LE(at + 18);
    const name = zip.readUInt16LE(at + 26);
    const extra = zip.readUInt16LE(at + 28);
    const start = at + 30 + name + extra;
    files.set(zip.subarray(at + 30, at + 30 + name).toString(), zip.subarray(start, start + size));
    at = start + size;
  }
  return files;
}

async function exportImages(page: Page, deck: string): Promise<Map<string, Buffer>> {
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: `${deck}.pptx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: readFileSync(`${ROOT}/${deck}.pptx`),
  });
  // Opening a deck with charts makes their sheet tabs too: slower on a busy runner.
  await expect(page.locator('.sl-thumb').first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Presentation', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export to images' }).click();
  return unzip(readFileSync(await (await downloading).path()));
}

/** The share of pixels, 0 to 100, that differ between our picture and PowerPoint's. */
async function difference(page: Page, ours: Buffer, theirs: Buffer): Promise<number> {
  return page.evaluate(
    async ([a, b]: [string, string]) => {
      const [mine, powerpoint] = await Promise.all(
        [a, b].map(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          return image;
        }),
      );
      if (!mine || !powerpoint) throw new Error('no picture');
      const w = powerpoint.naturalWidth;
      const h = powerpoint.naturalHeight;
      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(image, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const p = pixels(mine);
      const q = pixels(powerpoint);
      let differ = 0;
      for (let i = 0; i < p.length; i += 4) {
        const most = Math.max(
          Math.abs((p[i] ?? 0) - (q[i] ?? 0)),
          Math.abs((p[i + 1] ?? 0) - (q[i + 1] ?? 0)),
          Math.abs((p[i + 2] ?? 0) - (q[i + 2] ?? 0)),
        );
        if (most > 64) differ++;
      }
      return (differ / (w * h)) * 100;
    },
    [
      `data:image/png;base64,${ours.toString('base64')}`,
      `data:image/jpeg;base64,${theirs.toString('base64')}`,
    ] as [string, string],
  );
}

for (const deck of decks) {
  test(`SLIDES-RENDER-003: ${deck} drawn as PowerPoint draws it`, async ({ page }) => {
    const images = await exportImages(page, deck);
    const slides = readdirSync(`${ROOT}/renders/${deck}`)
      .map((f) => /^Slide(\d+)\.jpg$/.exec(f)?.[1])
      .filter((n) => n !== undefined)
      .map(Number)
      .toSorted((a, b) => a - b);
    const measured: Record<string, number> = {};
    for (const n of slides) {
      const ours = images.get(`Slide${ORDER[deck]?.[n - 1] ?? n}.png`);
      expect(ours, `${deck} slide ${n} is exported`).toBeDefined();
      if (!ours) continue;
      const theirs = readFileSync(`${ROOT}/renders/${deck}/Slide${n}.jpg`);
      measured[`${deck}/${n}`] = await difference(page, ours, theirs);
    }
    if (update) {
      const all = JSON.parse(readFileSync(THRESHOLDS, 'utf8')) as Record<string, number>;
      for (const [key, value] of Object.entries(measured))
        all[key] = Math.ceil(Math.max(value * 2, value + 1.5) * 10) / 10;
      const sorted = Object.fromEntries(
        Object.entries(all).toSorted(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })),
      );
      writeFileSync(THRESHOLDS, `${JSON.stringify(sorted, null, 2)}\n`);
      return;
    }
    // Every slide is checked, and each failure names its slide, its difference and its limit.
    for (const [key, value] of Object.entries(measured)) {
      const limit = recorded[key];
      expect.soft(limit, `${key} has a recorded threshold`).toBeDefined();
      expect
        .soft(value, `${key}: ${value.toFixed(2)}% of pixels differ, threshold ${limit}%`)
        .toBeLessThanOrEqual(limit ?? 0);
    }
    test.info().annotations.push({
      type: 'differences',
      description: Object.entries(measured)
        .map(([key, value]) => `${key} ${value.toFixed(2)}%`)
        .join(', '),
    });
  });
}
