import { selectIn } from '../../apps/web/e2e/ribbon.ts';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { newDocument, paragraphs, text } from './doc-fixtures.ts';

test('[DOCS-PARA-102] multilevel outline, numbering value, restart and custom bullet', async ({
  page,
}) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  // Word keeps its multi-level lists at the foot of the Bullets and Numbering menus.
  await button('Numbering options').click();
  await page.getByRole('menuitem', { name: '1. / 1.1. / 1.1.1.' }).click();
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Child');
  await expect(paragraphs(page).nth(1)).toHaveAttribute('data-label', '1.1.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Two');
  await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '2.');
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Set Numbering Value…' }).click();
  await page.getByRole('spinbutton', { name: 'Set value to' }).fill('10');
  await button('OK').click();
  await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '10.');
  await paragraphs(page).nth(2).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Continue Numbering' }).click();
  await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '2.');
  await button('Bullets options').click();
  await page.getByRole('menuitem', { name: 'Define New Bullet', exact: true }).click();
  await page.getByRole('textbox', { name: 'Symbol' }).fill('✦');
  await button('OK').click();
  await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '✦');
});

test('[DOCS-PARA-101/104] apply spacing, direction, borders, custom tabs and show formatting marks', async ({
  page,
}) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.keyboard.type('Role');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2024');
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Paragraph Options…' }).click();
  let dialog = page.getByRole('dialog', { name: 'Paragraph', exact: true });
  await selectIn(dialog.getByRole('combobox', { name: 'Line spacing', exact: true }), 'Exactly');
  await dialog.getByLabel('At', { exact: true }).fill('18');
  await dialog.getByRole('tab', { name: 'Line and Page Breaks' }).click();
  await dialog.getByLabel('Keep with next').check();
  await dialog.getByRole('button', { name: 'Tabs…' }).click();
  const tabs = page.getByRole('dialog', { name: 'Tabs', exact: true });
  await tabs.getByLabel('Tab stop position').fill('3');
  await selectIn(tabs.getByRole('combobox', { name: 'Alignment', exact: true }), 'Right');
  await selectIn(tabs.getByRole('combobox', { name: 'Leader', exact: true }), 'Dots');
  await tabs.getByRole('button', { name: 'Set', exact: true }).click();
  await tabs.getByRole('button', { name: 'OK' }).click();
  dialog = page.getByRole('dialog', { name: 'Paragraph', exact: true });
  await dialog.getByRole('button', { name: 'OK' }).click();
  const p = paragraphs(page).first();
  await expect(p).toHaveCSS('line-height', '24px');
  await expect
    .poll(() =>
      p.evaluate((el) => {
        const last = el.lastElementChild;
        if (!last) return 0;
        return Math.round(last.getBoundingClientRect().right - el.getBoundingClientRect().left);
      }),
    )
    .toBe(288);
  const more = page.getByRole('menu', { name: 'More Paragraph Options' });
  await button('More Paragraph Options').click();
  await more.getByRole('menuitemradio', { name: 'Right-to-Left Text Direction' }).click();
  await expect(p).toHaveAttribute('dir', 'rtl');
  await button('Border Options options').click();
  await page.getByRole('menuitemradio', { name: 'Bottom Border', exact: true }).click();
  await expect(p).toHaveCSS('border-bottom-style', 'solid');
  await button('More Paragraph Options').click();
  await more.getByRole('menuitemcheckbox', { name: 'Show/Hide ¶' }).click();
  await expect(p).toHaveAttribute('data-pilcrow', 'true');
  await page.keyboard.press('Control+Shift+8');
  await expect(p).not.toHaveAttribute('data-pilcrow', 'true');
  await expect.poll(() => text(page).textContent()).toBe('Role\t2024');
});

test('[DOCS-PARA-104] ruler adds and moves a tab stop and undo restores its position', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('Job');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Date');
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: 'Ruler', exact: true }).click();
  const ruler = page.getByRole('group', { name: 'Ruler', exact: true });
  await ruler.click({ position: { x: 288, y: 7 } });
  const stop = ruler.getByRole('slider', { name: 'left tab stop' });
  await expect(stop).toHaveAttribute('aria-valuenow', '144');
  const box = await stop.boundingBox();
  if (!box) throw new Error('Tab stop is missing');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 96, box.y + box.height / 2);
  await page.mouse.up();
  await expect(stop).toHaveAttribute('aria-valuenow', '216');
  await text(page).press('ControlOrMeta+z');
  await expect(stop).toHaveAttribute('aria-valuenow', '144');
});

test('[DOCS-PARA-104/101] imported résumé dates end on the right margin and heading rules retain their colour', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('Import Word document')
    .setInputFiles(
      fileURLToPath(new URL('../../crates/core/tests/fixtures/1-resume.docx', import.meta.url)),
    );
  await expect(paragraphs(page).filter({ hasText: 'EXPERIENCE' })).toHaveCSS(
    'border-bottom-color',
    'rgb(31, 78, 121)',
  );
  for (const dateText of ['2021 – Present', '2017 – 2021', '2013 – 2017']) {
    const job = paragraphs(page).filter({ hasText: dateText });
    await expect
      .poll(() =>
        job.evaluate((el) => {
          const date = el.lastElementChild;
          if (!date) return false;
          const boxes = date.getClientRects();
          return (
            boxes.length === 1 &&
            Math.abs(el.getBoundingClientRect().right - date.getBoundingClientRect().right) < 1
          );
        }),
      )
      .toBe(true);
  }
});

test('[DOCS-PARA-102] restarting a child keeps its parent number and later parent sequence', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('button', { name: 'Numbering options' }).click();
  await page.getByRole('menuitem', { name: '1. / 1.1. / 1.1.1.' }).click();
  for (const word of ['One', 'Two', 'Three']) {
    await page.keyboard.type(word);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Tab');
  await page.keyboard.type('Child');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Another child');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Four');
  const child = paragraphs(page).nth(4);
  await expect(child).toHaveAttribute('data-label', '3.2.');
  await child.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restart at 1' }).click();
  await expect(child).toHaveAttribute('data-label', '3.1.');
  await expect(paragraphs(page).nth(5)).toHaveAttribute('data-label', '4.');
});

test('[DOCS-PARA-101] paragraph shading and border settings apply to the selected paragraph and undo separately', async ({
  page,
}) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.keyboard.type('Title');
  const p = paragraphs(page).first();
  await button('Paragraph Shading options').click();
  await page.getByRole('menuitemradio', { name: 'Yellow', exact: true }).click();
  await expect(p).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  // Word's Border Options: the line's Style, Weight and Color, then a tile drawn with it.
  const borders = page.getByRole('menu', { name: 'Border Options' });
  for (const [submenu, choice] of [
    ['Style', 'Dashed'],
    ['Weight', '3 pt'],
    ['Color', 'Dark Blue'],
  ] as const) {
    await button('Border Options options').click();
    await borders.getByRole('menuitem', { name: submenu, exact: true }).click();
    await page.getByRole('menuitemradio', { name: choice, exact: true }).click();
  }
  await button('Border Options options').click();
  await borders.getByRole('menuitemradio', { name: 'Outside Borders', exact: true }).click();
  await expect(p).toHaveCSS('border-left', '4px dashed rgb(0, 32, 96)');
  await text(page).press('ControlOrMeta+z');
  await expect(p).toHaveCSS('border-left-style', 'none');
  await expect(p).toHaveCSS('background-color', 'rgb(255, 255, 0)');
});
