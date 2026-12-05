import { expect, type Locator, type Page, test } from '@playwright/test';
import { newDocument, paragraphs, text } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const box = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const selected = (page: Page) => page.evaluate(() => getSelection()?.toString());

test.beforeEach(async ({ page }) => newDocument(page));

async function clickCharacter(page: Page, run: Locator, at: number, clicks = 1) {
  await run.scrollIntoViewIfNeeded();
  const { x, y } = await run.evaluate((el, offset) => {
    const node = el.firstChild;
    if (!node) throw new Error('Expected text');
    const r = new Range();
    r.setStart(node, offset);
    r.setEnd(node, offset + 1);
    const rect = r.getBoundingClientRect();
    return { x: rect.left + rect.width / 8, y: rect.top + rect.height / 2 };
  }, at);
  await page.mouse.click(x, y, { clickCount: clicks });
}

test('[DOCS-PART-101] numbering preserves the authored footer through removal and undo', async ({
  page,
}) => {
  const footer = group(page, 'Footer, page 1');
  await footer.dblclick();
  await page.keyboard.insertText('Confidential');
  await page.keyboard.press('Escape');
  await tab(page, 'Insert');
  await button(page, 'Page Numbers').click();
  await page.getByRole('menuitemcheckbox', { name: 'Include Page Count' }).click();
  await item(page, 'Bottom Center').click();
  await expect(footer.getByRole('paragraph')).toHaveText(['Confidential', 'Page 1 of 1']);
  await button(page, 'Page Numbers').click();
  await item(page, 'Remove Page Numbers').click();
  await expect(footer.getByRole('paragraph')).toHaveText(['Confidential']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(
    page.getByLabel('Footer, page 1', { exact: true }).getByRole('paragraph'),
  ).toHaveText(['Confidential', 'Page 1 of 1']);
});

for (const part of ['Header', 'Footer']) {
  test(`[DOCS-PART-102] double-click and Escape leave the ${part.toLowerCase()}`, async ({
    page,
  }) => {
    await page.keyboard.insertText('Alpha');
    const margin = group(page, part + ', page 1');
    await margin.dblclick();
    await page.keyboard.insertText('Draft');
    await clickCharacter(page, text(page).getByText('Alpha', { exact: true }), 2, 2);
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('X');
    await expect(paragraphs(page)).toHaveText(['AlXpha']);
    await margin.dblclick();
    await page.keyboard.press('Escape');
    await page.keyboard.type('Y');
    await expect(paragraphs(page)).toHaveText(['AlXYpha']);
    await expect(margin).toHaveText('Draft');
  });
}

async function twoContents(page: Page) {
  await page.keyboard.insertText('Chapter');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Tail');
  await page.keyboard.press('Home');
  await tab(page, 'References');
  await button(page, 'Insert Table of Contents').click();
  await page.keyboard.press('Control+Home');
  await button(page, 'Insert Table of Contents').click();
  await page.keyboard.press('Control+End');
  return text(page).getByRole('navigation', { name: 'Table of Contents' });
}

for (const action of ['Remove Table of Contents', 'Delete', 'Backspace']) {
  test(`[DOCS-PART-103] ${action} removes the selected contents block`, async ({ page }) => {
    const contents = await twoContents(page);
    const first = contents.first();
    if (action === 'Backspace') {
      await page.keyboard.press('Control+Home');
      await page.keyboard.press('ArrowLeft');
      await expect(first).toBeFocused();
    } else await first.getByRole('heading').click();
    if (action === 'Remove Table of Contents') await button(page, action).click();
    else await page.keyboard.press(action);
    await expect(contents).toHaveCount(1);
    const chapter = paragraphs(page).first();
    const headingBox = await chapter.boundingBox();
    const contentsBox = await contents.boundingBox();
    if (!headingBox || !contentsBox) throw new Error('Expected the heading and remaining table');
    expect(headingBox.y).toBeLessThan(contentsBox.y);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(contents).toHaveCount(2);
  });
}

test('[DOCS-PART-104] only a modified contents link click goes to its heading', async ({
  page,
}) => {
  const contents = await twoContents(page);
  const entry = contents.first().getByRole('link', { name: 'Chapter 1' });
  await entry.click();
  await expect(contents.first()).toBeFocused();
  await entry.click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.type('First ');
  await expect(paragraphs(page)).toHaveText(['First Chapter', 'Tail']);
});

test('[DOCS-PART-105] clicking anchors switches cards and typing after a card click edits the anchor', async ({
  page,
}) => {
  await page.keyboard.insertText('First last');
  for (const [at, message] of [
    [2, 'One'],
    [8, 'Two'],
  ] as const) {
    await clickCharacter(page, text(page).getByText('First last'), at);
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await box(page, 'Comment').fill(message);
    await box(page, 'Comment').press('ControlOrMeta+Enter');
    await expect(page.getByText(message, { exact: true })).toBeVisible();
  }
  const cards = page.getByRole('dialog', { name: 'Comment', exact: true });
  await clickCharacter(page, text(page).getByText('First last'), 2);
  await expect(cards.filter({ hasText: 'One' })).toHaveAttribute('aria-current', 'true');
  await cards.getByText('Two', { exact: true }).click();
  await expect(text(page)).toBeFocused();
  await expect.poll(() => selected(page)).toBe('last');
  await page.keyboard.type('J');
  await expect(paragraphs(page)).toHaveText(['First J']);
});

async function linkWords(page: Page) {
  await page.keyboard.insertText('Guide');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.getByRole('dialog', { name: 'Insert Link' });
  await dialog.getByRole('textbox', { name: 'Address' }).fill('https://example.com/guide');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  return text(page).getByRole('link', { name: 'Guide', exact: true });
}

test('[DOCS-PART-106] typing after linking a selection preserves the label', async ({ page }) => {
  const link = await linkWords(page);
  await page.keyboard.type('?');
  await expect(link).toHaveText('Guide');
  await expect(paragraphs(page)).toHaveText(['Guide?']);
});

test('[DOCS-PART-107] inspect, open, edit and remove the hovered or clicked link', async ({
  page,
  context,
}) => {
  await context.route('https://example.com/**', (route) =>
    route.fulfill({ body: 'Guide destination' }),
  );
  const link = await linkWords(page);
  await page.keyboard.press('End');
  await page.keyboard.type(' tail');
  await link.hover();
  const card = page.getByRole('dialog', { name: 'Link', exact: true });
  await expect(card).toContainText('https://example.com/guide');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    card.getByRole('link', { name: 'Open' }).click(),
  ]);
  await expect(popup).toHaveURL('https://example.com/guide');
  await popup.close();
  await link.hover();
  await card.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Link' });
  await edit.getByRole('textbox', { name: 'Address' }).fill('https://example.com/new');
  await edit.getByRole('button', { name: 'Save' }).click();
  await link.click();
  await expect(card).toContainText('https://example.com/new');
  await card.getByRole('button', { name: 'Remove' }).click();
  await expect(link).toHaveCount(0);
  await expect(paragraphs(page)).toHaveText(['Guide tail']);
});

for (const kind of ['Page', 'Column']) {
  test(`[DOCS-PART-108] a manual ${kind.toLowerCase()} break has an editing marker`, async ({
    page,
  }) => {
    await button(page, 'More Paragraph Options').click();
    await page.getByRole('menuitemcheckbox', { name: 'Show/Hide ¶' }).click();
    await page.keyboard.insertText('Before');
    await tab(page, 'Layout');
    if (kind === 'Column') {
      await button(page, 'Columns').click();
      await page.getByRole('menuitemradio', { name: 'Two', exact: true }).click();
    }
    await button(page, 'Breaks').click();
    await item(page, kind).click();
    const marker = page.getByRole('separator', { name: kind + ' Break' });
    await expect(marker).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(marker).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await text(page).press('Control+End');
    await page.keyboard.press('Backspace');
    await expect(marker).toHaveCount(0);
    await expect(paragraphs(page)).toHaveText(['Before']);
  });
}

test('[DOCS-PART-109] clicking a suggestion selects its text and keeps its decisions usable', async ({
  page,
}) => {
  await page.keyboard.insertText('draft');
  await button(page, 'Editing').click();
  await page.getByRole('menuitemradio', { name: 'Reviewing' }).click();
  await text(page).press('End');
  await page.keyboard.type('X');
  const card = page.getByRole('article', { name: 'Suggestion' });
  await text(page).press('Home');
  await card.getByText('Inserted: X').click();
  await expect(text(page)).toBeFocused();
  await expect.poll(() => selected(page)).toBe('X');
  await expect(card).toHaveAttribute('aria-current', 'true');
  await card.getByRole('button', { name: 'Reject' }).click();
  await expect(paragraphs(page)).toHaveText(['draft']);
});

test('[DOCS-PART-110] Find visits each part and returns the keyboard to the chosen match', async ({
  page,
}) => {
  await page.keyboard.insertText('Body match');
  await page.keyboard.press('ControlOrMeta+Enter');
  for (const part of ['Header', 'Footer']) {
    await group(page, part + ', page 1').dblclick();
    await page.keyboard.insertText(part + ' match');
    await page.keyboard.press('Escape');
  }
  for (const [key, part] of [
    ['f', 'Footnote'],
    ['d', 'Endnote'],
  ]) {
    await page.keyboard.press('ControlOrMeta+Alt+' + key);
    await page.keyboard.insertText(part + ' match');
    await page.keyboard.press('Escape');
  }
  await page.keyboard.press('ControlOrMeta+f');
  const search = page.getByRole('searchbox', { name: 'Search document' });
  await search.fill('match');
  const results = page.getByRole('list', { name: 'Results' }).getByRole('button');
  await expect(results).toHaveCount(5);
  for (const part of ['Header', 'Footer', 'Footnote', 'Endnote']) {
    await results.filter({ hasText: part + ' match' }).click();
    await expect(search).toBeFocused();
    await expect(page.getByRole('listitem').filter({ hasText: part + ' match' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  }
  await search.press('Escape');
  await expect(box(page, 'Endnote i')).toBeFocused();
  await page.keyboard.type('found');
  await expect(box(page, 'Endnote i')).toHaveText('Endnote found');
});

for (const [part, key] of [
  ['Footnote 1', 'f'],
  ['Endnote i', 'd'],
] as const) {
  test(`[DOCS-PART-111] a single click follows the ${part} number in either direction`, async ({
    page,
  }) => {
    await page.keyboard.insertText('Body');
    await page.keyboard.press('ControlOrMeta+Alt+' + key);
    await page.keyboard.insertText('Source');
    await page.keyboard.press('Escape');
    await text(page).getByLabel(part, { exact: true }).click();
    await expect(box(page, part)).toBeFocused();
    await page.keyboard.type('A ');
    await expect(box(page, part)).toHaveText('A Source');
    await button(page, part + ' reference').click();
    await expect(text(page)).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(box(page, part)).toHaveCount(0);
  });
}
