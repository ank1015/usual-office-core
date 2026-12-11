// An extension adds to the editor through the same API as the built-ins (docs/vision.md,
// layer 4): examples/custom-extension's CRM adds an Insert group, a context menu item and a
// side panel, and its commands run from the host's handle as from the ribbon.
import { expect, test } from '@playwright/test';

test('an extension adds a ribbon group, a context menu item and a side panel', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/harness/custom-extension.html');
  const text = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(text).toBeVisible();
  await text.click();

  // Its group is on the Insert tab, with the editor's own.
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  const acme = page.getByRole('group', { name: 'Acme', exact: true });
  await expect(acme).toBeVisible();
  await acme.getByRole('button', { name: 'Customer', exact: true }).click();
  await expect(text.getByRole('paragraph')).toHaveText(['Ada Lovelace']);

  // Its side panel lists customers; one goes in at the cursor.
  await acme.getByRole('button', { name: 'CRM', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'CRM' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Grace Hopper', exact: true }).click();
  await expect(text.getByRole('paragraph')).toHaveText(['Ada LovelaceGrace Hopper']);

  // Its item is in the text's context menu.
  await text.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert Customer', exact: true }).click();
  await expect(text.getByRole('paragraph')).toHaveText(['Ada LovelaceGrace HopperAda Lovelace']);

  // Undo takes back what it typed, as the person's own typing.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text.getByRole('paragraph')).toHaveText(['Ada LovelaceGrace Hopper']);
});
