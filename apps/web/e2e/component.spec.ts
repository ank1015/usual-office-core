import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('inserts a sandboxed component that reads and edits cells reactively and survives reload', async ({
  page,
}) => {
  await newSpreadsheet(page);

  // Put a starter number in A1 and a formula in B1.
  await page.keyboard.type('10');
  await page.keyboard.press('Tab');
  await page.keyboard.type('=A1*3\n');
  await expect(cell(page, 'A1')).toHaveText('10');
  await expect(cell(page, 'B1')).toHaveText('30');

  // Move to C2 and insert a Component from the Insert ribbon.
  await cell(page, 'C2').click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Component', exact: true }).click();

  const region = page.getByRole('region', { name: 'Component 1', exact: true });
  await expect(region).toBeVisible();

  // Verify strict iframe sandboxing: allow-scripts ONLY, no allow-same-origin.
  const iframe = region.locator('iframe[title="Component 1"]');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');

  // The starter component reads A1 and renders 10.
  const frame = page.frameLocator('iframe[title="Component 1"]');
  await expect(frame.locator('#value')).toHaveText('10');

  // Clicking the button inside the sandboxed iframe writes to A1 through the bridge,
  // triggering formula recalculation in B1 and updating the component reactively.
  await frame.getByRole('button', { name: '+1 to A1' }).click();
  await expect(cell(page, 'A1')).toHaveText('11');
  await expect(cell(page, 'B1')).toHaveText('33');
  await expect(frame.locator('#value')).toHaveText('11');

  // Undo reverts the component's write in a single step and updates the component.
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('10');
  await expect(frame.locator('#value')).toHaveText('10');

  // Customize the component in the Component Editor task pane: title, custom SVG + JS, which
  // reads its cells by their address (it has no bindings: decision 0026).
  const pane = page.getByRole('complementary', { name: 'Component', exact: true });
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Add binding' })).toHaveCount(0);
  await pane.getByLabel('Component title').fill('KPI Card');
  await pane.getByLabel('Component range').fill('C2:G7');
  await pane.getByLabel('Fallback text').fill('KPI summary fallback');
  await pane.getByLabel('Component HTML').fill(
    `<svg width="100%" height="100%" viewBox="0 0 200 60">
      <rect width="200" height="60" rx="6" fill="#eef6ff" />
      <text id="kpi" x="12" y="36" font-size="16" fill="#0f172a">loading</text>
    </svg>
    <script>
      usual.onChange(async () => {
        const rows = await usual.getRange('A1:B1');
        const a1 = rows[0][0].display;
        const b1 = rows[0][1].display;
        let isolated = 'yes';
        try { void window.parent.document; isolated = 'no'; } catch {}
        document.getElementById('kpi').textContent = a1 + ' / ' + b1 + ' (' + isolated + ')';
      });
    </script>`,
  );
  await pane.getByRole('button', { name: 'Apply changes' }).click();

  const kpiFrame = page.frameLocator('iframe[title="KPI Card"]');
  await expect(kpiFrame.locator('#kpi')).toHaveText('10 / 30 (yes)');

  // Editing A1 on the sheet pushes live updates into the component that read it.
  await cell(page, 'A1').click();
  await page.keyboard.type('25\n');
  await expect(cell(page, 'B1')).toHaveText('75');
  await expect(kpiFrame.locator('#kpi')).toHaveText('25 / 75 (yes)');

  // Wait for IndexedDB save, reload, and verify the component persists intact.
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  const reloadedFrame = page.frameLocator('iframe[title="KPI Card"]');
  await expect(reloadedFrame.locator('#kpi')).toHaveText('25 / 75 (yes)');

  // Print preview renders the component's fallback text card at its range.
  await page.keyboard.press('ControlOrMeta+p');
  const printDialog = page.getByRole('dialog', { name: 'Print' });
  await expect(printDialog).toBeVisible();
  await expect(printDialog.getByLabel('Page 1 of 1')).toContainText('KPI summary fallback');
  await printDialog.getByRole('button', { name: 'Back to workbook' }).click();
  await expect(printDialog).toBeHidden();

  // Delete the component using its accessible toolbar action.
  const kpiRegion = page.getByRole('region', { name: 'KPI Card', exact: true });
  await kpiRegion.hover();
  await kpiRegion.getByRole('button', { name: 'Delete KPI Card', exact: true }).click();
  await expect(kpiRegion).toHaveCount(0);
});

test('scrolled components stay behind column and row headers', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Component', exact: true }).click();

  const region = page.getByRole('region', { name: 'Component 1', exact: true });
  await expect(region).toBeVisible();

  // Scroll down and right so the component overlaps the header axes' viewport coordinates.
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => {
    el.scrollTop = 60;
    el.scrollLeft = 80;
  });

  // Hit-testing a point on the column header and row header above the scrolled component must hit
  // the header itself, not the component overlay.
  const colHeader = page.getByRole('columnheader', { name: 'C', exact: true });
  const colBox = await colHeader.boundingBox();
  if (colBox === null) throw new Error('Column header C not visible');
  const topHit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest('.sheet-component') === null,
    [colBox.x + colBox.width / 2, colBox.y + colBox.height / 2] as const,
  );
  expect(topHit).toBe(true);

  const rowHeader = page.getByRole('rowheader', { name: '5', exact: true });
  const rowBox = await rowHeader.boundingBox();
  if (rowBox === null) throw new Error('Row header 5 not visible');
  const sideHit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest('.sheet-component') === null,
    [rowBox.x + rowBox.width / 2, rowBox.y + rowBox.height / 2] as const,
  );
  expect(sideHit).toBe(true);
});
