// The app's own chrome is styled: Home, the status bar and toasts. These broke silently when a
// stylesheet import was lost in a merge, so the tests look at computed styles, not only roles.

import { expect, test } from '@playwright/test';

import { newDocument, text } from './doc-fixtures.ts';

test('[DOCS-TAB-001] Home is styled: New workbook is a filled button beside Import', async ({
  page,
}) => {
  await page.goto('/');
  const create = page.getByRole('button', { name: 'New workbook', exact: true });
  await expect(create).toBeVisible();
  await expect(create).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const created = await create.boundingBox();
  const imported = await page.getByRole('button', { name: 'Import', exact: true }).boundingBox();
  expect(created && imported && Math.abs(created.y - imported.y)).toBeLessThan(4);
  expect(created?.height).toBeLessThan(48);
});

test('[DOCS-TAB-003] the status bar spans the window with the zoom at its right, on one line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newDocument(page);
  const status = page.getByRole('group', { name: 'Document status' });
  const bar = await status.boundingBox();
  expect(bar?.height).toBe(32);
  const zoom = await status.getByRole('group', { name: 'Zoom' }).boundingBox();
  // Focus (DOCS-TAB-008) is last, at the very right, just after the zoom.
  const focus = await status.getByRole('button', { name: 'Focus', exact: true }).boundingBox();
  expect(focus && focus.x + focus.width).toBeGreaterThan(1280 - 24);
  expect(focus && focus.x + focus.width).toBeLessThanOrEqual(1280);
  expect(zoom && focus && zoom.x + zoom.width).toBeLessThanOrEqual(focus?.x ?? 0);
  expect(zoom && focus && focus.x - (zoom.x + zoom.width)).toBeLessThan(16);
  const fit = await status.getByRole('button', { name: /Fit/ }).boundingBox();
  expect(fit && fit.x + fit.width).toBeLessThanOrEqual(1280);
  // Page and word counts sit at the right, after the document strip.
  const words = await status.getByText(/\bwords?$/).boundingBox();
  const add = await status.getByRole('button', { name: 'Add Document' }).boundingBox();
  expect(add && add.x + add.width).toBeLessThan(words?.x ?? 0);
  expect(words && zoom && words.x + words.width).toBeLessThan(zoom?.x ?? 0);
  await expect(status.getByRole('button', { name: /^Accessibility:/ })).toHaveCount(0);
  await expect(status.getByRole('slider')).toHaveCount(0);
});

test('[DOCS-TAB-003] the zoom box shows the percentage between Zoom Out and Zoom In', async ({
  page,
}) => {
  await newDocument(page);
  const status = page.getByRole('group', { name: 'Document status' });
  const out = await status.getByRole('button', { name: 'Zoom Out' }).boundingBox();
  const box = status.getByRole('button', { name: 'Zoom', exact: true });
  const into = await status.getByRole('button', { name: 'Zoom In' }).boundingBox();
  const middle = await box.boundingBox();
  expect(out && middle && out.x < middle.x && middle.x < (into?.x ?? 0)).toBe(true);
  await expect(box).toHaveText('100%');
  await box.click();
  const menu = page.getByRole('menu', { name: 'Zoom' });
  await expect(menu.getByRole('menuitemradio', { name: '100%' })).toBeChecked();
  await menu.getByRole('menuitemradio', { name: '150%', exact: true }).click();
  await expect(box).toHaveText('150%');
});

test('[DOCS-TAB-002] the Styles box shows the whole name of Normal', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newDocument(page);
  const name = page.getByRole('combobox', { name: 'Styles', exact: true });
  await expect(name).toHaveValue('Normal');
  expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('[DOCS-FILE-010] the download toast is a dark note above the status bar', async ({ page }) => {
  await newDocument(page);
  await text(page).pressSequentially('Toast');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('menuitem', { name: 'Download as Word Document (.docx)', exact: true })
    .click();
  await download;
  const toast = page.locator('.x-toast');
  await expect(toast).toBeVisible();
  await expect(toast).toHaveCSS('position', 'fixed');
  await expect(toast).toHaveCSS('background-color', 'rgb(41, 41, 41)');
});

test('[DOCS-TAB-005] the save status is not shown while saving works', async ({ page }) => {
  await newDocument(page);
  await text(page).pressSequentially('Quiet');
  const status = page.getByRole('status').first();
  await expect(status).toHaveText('Saved to this device');
  expect((await status.boundingBox())?.width).toBeLessThanOrEqual(1);
});

test('[DOCS-TAB-001] Comments sits just right of Editing in the tab row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newDocument(page);
  const comments = await page.getByRole('button', { name: 'Comments', exact: true }).boundingBox();
  const editing = await page.getByRole('button', { name: 'Editing', exact: true }).boundingBox();
  const home = await page.getByRole('tab', { name: 'Home' }).boundingBox();
  expect(comments && editing && editing.x + editing.width).toBeLessThan(comments?.x ?? 0);
  expect(comments && editing && comments.x - (editing.x + editing.width)).toBeLessThan(16);
  expect(
    comments && home && Math.abs(comments.y + comments.height / 2 - (home.y + home.height / 2)),
  ).toBeLessThan(4);
});
