// The acceptance tests of spec/docs/docs.md: a document's tab, its pages, writing in it, its
// Home ribbon, finding and replacing in it, and writing in it together.

import { expect, type Page, test } from '@playwright/test';

import { addDocument, newDocument, paragraphs, text } from './doc-fixtures.ts';

const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Document commands' });
const home = (page: Page) => page.getByRole('tabpanel', { name: 'Home' });
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });
const button = (page: Page, name: string) => home(page).getByRole('button', { name, exact: true });
const styleBox = (page: Page) => home(page).getByRole('combobox', { name: 'Styles', exact: true });

/** Types as keys are pressed, each its own `beforeinput`. */
async function type(page: Page, typed: string) {
  await page.keyboard.type(typed);
}

const texts = (page: Page) => paragraphs(page).allTextContents();

test('[DOCS-TAB-002] Home keeps its six command groups on the row', async ({ page }) => {
  await newDocument(page);
  await expect(page.getByRole('button', { name: 'File', exact: true })).toBeVisible();
  await expect(ribbon(page).getByRole('tab')).toHaveText([
    'Home',
    'Insert',
    'Layout',
    'References',
    'Review',
    'View',
    'Help',
  ]);
  for (const group of ['Undo', 'Clipboard', 'Font', 'Paragraph', 'Styles', 'Editing']) {
    await expect(home(page).getByRole('group', { name: group, exact: true })).toBeVisible();
  }
});

test('[DOCS-TAB-003] the status bar: page, words and zoom', async ({ page }) => {
  await newDocument(page);
  await expect(status(page)).toContainText('Page 1 of 1');
  await expect(status(page)).toContainText('0 words');
  await type(page, 'one two three');
  await expect(status(page)).toContainText('3 words');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(status(page)).toContainText('1 of 3 words');
  // Zoom: 10% at a time, from 100%; the pages and their text larger.
  const width = (await text(page).boundingBox())?.width ?? 0;
  await expect(status(page).getByRole('button', { name: 'Zoom', exact: true })).toHaveText('100%');
  await status(page).getByRole('button', { name: 'Zoom In' }).click();
  await expect(status(page)).toContainText('110%');
  await expect
    .poll(async () => Math.round((await text(page).boundingBox())?.width ?? 0))
    .toBe(Math.round(width * 1.1));
});

test('[DOCS-PAGE-001] the document is shown on Letter pages, its text inside the margins', async ({
  page,
}) => {
  await newDocument(page);
  // 816 pixels wide at 100%, less an inch at each side.
  await expect.poll(async () => (await text(page).boundingBox())?.width).toBe(624);
});

test('[DOCS-PAGE-002] text runs on to the next page, and pages come and go with it', async ({
  page,
}) => {
  await newDocument(page);
  for (let i = 0; i < 44; i++) await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('Page 2 of 2');
  await page.keyboard.press('Control+Home');
  await expect(status(page)).toContainText('Page 1 of 2');
  await page.keyboard.press('Control+End');
  for (let i = 0; i < 44; i++) await page.keyboard.press('Backspace');
  await expect(status(page)).toContainText('Page 1 of 1');

  // A paragraph whose lines do not fit goes on at the top of the next page, its lines whole.
  const words = Array.from({ length: 700 }, (_, i) => `word${i}`).join(' ');
  await page.keyboard.insertText(words);
  await expect(status(page)).toContainText('Page 2 of 2');
  await expect(paragraphs(page)).toHaveCount(2);
  expect((await texts(page)).join('')).toBe(words);
  const [first, second] = await Promise.all([
    paragraphs(page).nth(0).boundingBox(),
    paragraphs(page).nth(1).boundingBox(),
  ]);
  // The second piece starts at the second page's text: 1056 + 16 pixels below the first's.
  expect(Math.abs((second?.y ?? 0) - (first?.y ?? 0) - 1072)).toBeLessThanOrEqual(1);
  // Taken out again, the text is on one page.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect(status(page)).toContainText('Page 1 of 1');
  await expect(paragraphs(page)).toHaveCount(1);
});

test('[DOCS-EDIT-001] typing at the caret, with the marks before it or those chosen', async ({
  page,
}) => {
  await newDocument(page);
  await type(page, 'Plain ');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
  await type(page, 'bold');
  await expect(paragraphs(page)).toHaveText(['Plain bold']);
  await expect(text(page).getByText('bold', { exact: true })).toHaveCSS('font-weight', '700');
  await expect(text(page).getByText('Plain', { exact: false })).toHaveCSS('font-weight', '400');
  // In place of the selection.
  await page.keyboard.press('Shift+Home');
  await type(page, 'new');
  await expect(paragraphs(page)).toHaveText(['new']);
  // What a keyboard composes is put in as it is composed.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '日本' });
  await expect(paragraphs(page)).toHaveText(['new日本']);
  await type(page, '!');
  await expect(paragraphs(page)).toHaveText(['new日本!']);
});

test('[DOCS-EDIT-002] moving and selecting with the keys and the mouse', async ({ page }) => {
  await newDocument(page);
  await type(page, 'One two three');
  await page.keyboard.press('Control+ArrowLeft');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await type(page, 'TWO ');
  await expect(paragraphs(page)).toHaveText(['One TWO three']);
  await page.keyboard.press('Home');
  await type(page, '>');
  await page.keyboard.press('End');
  await type(page, '<');
  await expect(paragraphs(page)).toHaveText(['>One TWO three<']);
  await page.keyboard.press('Enter');
  await type(page, 'alpha');
  // Ctrl+A selects everything, across paragraphs.
  await page.keyboard.press('ControlOrMeta+a');
  await type(page, 'all');
  await expect(paragraphs(page)).toHaveText(['all']);
  // A double click selects a word, a triple click its paragraph.
  await page.keyboard.press('Enter');
  await type(page, 'word');
  // On the word, not past its end.
  await paragraphs(page)
    .nth(1)
    .dblclick({ position: { x: 8, y: 6 } });
  await type(page, 'term');
  await expect(paragraphs(page)).toHaveText(['All', 'term']);
  await paragraphs(page).nth(0).click({ clickCount: 3 });
  await type(page, 'every');
  await expect(paragraphs(page)).toHaveText(['every', 'term']);
});

test('[DOCS-EDIT-003] Enter, Backspace and Delete', async ({ page }) => {
  await newDocument(page);
  await type(page, 'Title');
  await page.keyboard.press('ControlOrMeta+Alt+Digit1');
  await expect(styleBox(page)).toHaveValue('Heading 1');
  await page.keyboard.press('Enter');
  // At the end of a heading, the next paragraph is Normal.
  await expect(styleBox(page)).toHaveValue('Normal');
  await type(page, 'Body text');
  await expect(paragraphs(page)).toHaveText(['Title', 'Body text']);
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['TitleBody text']);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await expect(paragraphs(page)).toHaveText(['TitleBody text']);
  await page.keyboard.press('Delete');
  await expect(paragraphs(page)).toHaveText(['Titleody text']);
  // A word at a time.
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Backspace');
  await expect(paragraphs(page)).toHaveText(['Titleody ']);
  // A selection across paragraphs: what is left of the first and last is joined.
  await page.keyboard.press('Enter');
  await type(page, 'middle');
  await page.keyboard.press('Enter');
  await type(page, 'last one');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  // From after "last" back to the end of the first paragraph.
  await page.keyboard.press('Control+Shift+Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['Titleody  one']);
});

test.describe('the clipboard', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('[DOCS-EDIT-004] cut, copy and paste, in and between documents and from elsewhere', async ({
    page,
  }) => {
    await newDocument(page);
    await type(page, 'Heading');
    await page.keyboard.press('ControlOrMeta+Alt+Digit2');
    await page.keyboard.press('Enter');
    await type(page, 'Some ');
    await page.keyboard.press('ControlOrMeta+b');
    await type(page, 'bold');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+c');
    // Copied as text, a paragraph a line.
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Heading\nSome bold');
    // Pasted in another document: its styles and marks with it.
    await addDocument(page);
    await expect(text(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(paragraphs(page)).toHaveText(['Heading', 'Some bold']);
    await page.keyboard.press('Control+Home');
    await expect(styleBox(page)).toHaveValue('Heading 2');
    await expect(text(page).getByText('bold', { exact: true })).toHaveCSS('font-weight', '700');
    // Cut takes it out.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+x');
    await expect(paragraphs(page)).toHaveText(['']);
    // Ctrl+Shift+V: the text only.
    await page.keyboard.press('ControlOrMeta+Shift+v');
    await expect(paragraphs(page)).toHaveText(['Heading', 'Some bold']);
    await expect(text(page).getByText('Some bold', { exact: true })).toHaveCSS(
      'font-weight',
      '400',
    );
    await page.keyboard.press('Control+Home');
    await expect(styleBox(page)).toHaveValue('Normal');

    // From elsewhere: HTML keeps its bold, headings and lists; plain text a paragraph a line.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.evaluate(async () => {
      const html =
        '<h1>Big</h1><p>a <b>strong</b> <i>word</i> <span style="color:red">red</span></p><ul><li>item</li></ul>';
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob(['Big\na strong word red\nitem'], { type: 'text/plain' }),
        }),
      ]);
    });
    await page.keyboard.press('ControlOrMeta+v');
    await expect(paragraphs(page)).toHaveText(['Big', 'a strong word red', 'item']);
    await expect(text(page).getByText('strong', { exact: true })).toHaveCSS('font-weight', '700');
    await expect(text(page).getByText('word', { exact: true })).toHaveCSS('font-style', 'italic');
    await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '•');
    await expect(text(page).getByText('red', { exact: true })).toHaveCSS('color', 'rgb(255, 0, 0)');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.evaluate(() => navigator.clipboard.writeText('first\nsecond'));
    await page.keyboard.press('ControlOrMeta+v');
    await expect(paragraphs(page)).toHaveText(['first', 'second']);
  });
});

test('[DOCS-EDIT-005] undo a word at a time, the caret where the change was', async ({ page }) => {
  await newDocument(page);
  await type(page, 'One two');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['One ']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['']);
  await page.keyboard.press('ControlOrMeta+y');
  await expect(paragraphs(page)).toHaveText(['One ']);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(paragraphs(page)).toHaveText(['One two']);
  // Every other change at once, as the ribbon's Undo and Redo do.
  await page.keyboard.press('Enter');
  await type(page, 'three');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['One twothree']);
  await button(page, 'Undo').click();
  await expect(paragraphs(page)).toHaveText(['One two', 'three']);
  // After undo, the caret is where the change was.
  await type(page, '>');
  await expect(paragraphs(page)).toHaveText(['One two', '>three']);
  // A move of the caret ends the word.
  await page.keyboard.press('End');
  await type(page, 'X');
  await page.keyboard.press('ArrowLeft');
  await type(page, 'Y');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['One two', '>threeX']);
});

test('[DOCS-FONT-001] [DOCS-FONT-002] the font of the selection, and changing it', async ({
  page,
}) => {
  await newDocument(page);
  await type(page, 'Plain marked');
  const font = home(page).getByRole('combobox', { name: 'Font', exact: true });
  const size = home(page).getByRole('combobox', { name: 'Font Size' });
  await expect(font).toHaveValue('Calibri (Body)');
  await expect(size).toHaveValue('11');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  for (const name of ['Bold', 'Italic', 'Underline', 'Strikethrough']) {
    await button(page, name).click();
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
  const marked = text(page).getByText('marked', { exact: true });
  await expect(marked).toHaveCSS('font-weight', '700');
  await expect(marked).toHaveCSS('font-style', 'italic');
  await expect(marked).toHaveCSS('text-decoration-line', 'underline line-through');
  const more = button(page, 'More Formatting Options');
  const options = page.getByRole('menu', { name: 'More Formatting Options' });
  await button(page, 'Grow Font Size').click();
  await expect(size).toHaveValue('12');
  await size.fill('20');
  await size.press('Enter');
  await expect(marked).toHaveCSS('font-size', /^26\.66/);
  // All of the selection bold: Bold takes it off.
  await page.keyboard.press('ControlOrMeta+b');
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
  await expect(marked).toHaveCSS('font-weight', '400');
  // Superscript (Ctrl+Shift+=), and the selection mixed: the size box blank.
  await page.keyboard.press(
    (await page.evaluate(() => navigator.platform.includes('Mac')))
      ? 'Control+Shift+Equal'
      : 'Control+Shift+Comma',
  );
  await more.click();
  await expect(options.getByRole('menuitemcheckbox', { name: 'Superscript' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(marked).toHaveCSS('vertical-align', 'super');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(size).toHaveValue('');
  await expect(button(page, 'Italic')).toHaveAttribute('aria-pressed', 'false');
  // Font Color's main part: red.
  await button(page, 'Font Color').click();
  await expect(text(page).getByText('Plain ', { exact: true })).toHaveCSS(
    'color',
    'rgb(255, 0, 0)',
  );
  // Clear Formatting takes out every mark.
  await more.click();
  await options.getByRole('menuitem', { name: 'Clear Formatting' }).click();
  await expect(text(page).getByText('Plain marked', { exact: true })).toHaveCSS(
    'font-weight',
    '400',
  );
  await expect(size).toHaveValue('11');
});

test('[DOCS-PARA-001] lists: Bullets, Numbering, typed, and in them', async ({ page }) => {
  await newDocument(page);
  await type(page, '* first');
  await expect(paragraphs(page)).toHaveText(['first']);
  await expect(paragraphs(page).nth(0)).toHaveAttribute('data-label', '•');
  await expect(button(page, 'Bullets')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await type(page, 'Second');
  await expect(paragraphs(page).nth(1)).toHaveAttribute('data-label', '•');
  // Tab at its start a level in, Shift+Tab out.
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  await expect(paragraphs(page).nth(1)).toHaveAttribute('data-label', '○');
  await page.keyboard.press('Shift+Tab');
  await expect(paragraphs(page).nth(1)).toHaveAttribute('data-label', '•');
  // Enter in an empty list paragraph ends the list.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(paragraphs(page).nth(2)).not.toHaveAttribute('data-label');
  await type(page, '1. one');
  await expect(paragraphs(page).nth(2)).toHaveAttribute('data-label', '1.');
  await page.keyboard.press('Enter');
  await type(page, 'two');
  await expect(paragraphs(page).nth(3)).toHaveAttribute('data-label', '2.');
  // Backspace at its start takes it out of the list.
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page).nth(3)).not.toHaveAttribute('data-label');
  await expect(paragraphs(page)).toHaveText(['First', 'Second', 'One', 'two']);
  // Bullets on paragraphs that are one: not a list; its library's ★ and None.
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowDown');
  await button(page, 'Bullets').click();
  await expect(paragraphs(page).nth(0)).not.toHaveAttribute('data-label');
  await expect(paragraphs(page).nth(1)).not.toHaveAttribute('data-label');
  await button(page, 'Numbering').click();
  await expect(paragraphs(page).nth(1)).toHaveAttribute('data-label', '2.');
});

test('[DOCS-PARA-002] alignment, indent and spacing', async ({ page }) => {
  await newDocument(page);
  await type(page, 'centred');
  await page.keyboard.press('ControlOrMeta+e');
  // Word's Text Alignment: one button, its menu a row of the four, the current one framed.
  const alignment = page.getByRole('menu', { name: 'Alignment' });
  await button(page, 'Text Alignment').click();
  await expect(alignment.getByRole('menuitemradio', { name: 'Center' })).toBeChecked();
  await expect(paragraphs(page).nth(0)).toHaveCSS('text-align', 'center');
  await alignment.getByRole('menuitemradio', { name: 'Align Right' }).click();
  await expect(paragraphs(page).nth(0)).toHaveCSS('text-align', 'right');
  await page.keyboard.press('ControlOrMeta+l');
  await button(page, 'Text Alignment').click();
  await expect(alignment.getByRole('menuitemradio', { name: 'Align Left' })).toBeChecked();
  await page.keyboard.press('Escape');
  // Increase Indent: half an inch.
  await button(page, 'Increase Indent').click();
  await expect(paragraphs(page).nth(0)).toHaveCSS('padding-left', '48px');
  await button(page, 'Decrease Indent').click();
  await expect(paragraphs(page).nth(0)).toHaveCSS('padding-left', '0px');
  // Line Spacing: 2, and space before added (12 points).
  await button(page, 'Line Spacing').click();
  const menu = page.getByRole('menu', { name: 'Line Spacing' });
  await menu.getByRole('menuitemradio', { name: '2', exact: true }).click();
  await button(page, 'Line Spacing').click();
  await expect(menu.getByRole('menuitemradio', { name: '2', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await menu.getByRole('menuitem', { name: 'Add Space Before Paragraph' }).click();
  await expect(paragraphs(page).nth(0)).toHaveCSS('padding-top', '16px');
  await button(page, 'Line Spacing').click();
  await expect(menu.getByRole('menuitem', { name: 'Remove Space Before Paragraph' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Remove Space After Paragraph' }).click();
  await expect(paragraphs(page).nth(0)).toHaveCSS('padding-bottom', '0px');
});

test('[DOCS-STYLE-001] styles: the gallery and the shortcuts', async ({ page }) => {
  await newDocument(page);
  await type(page, 'Words');
  await expect(styleBox(page)).toHaveValue('Normal');
  await page.keyboard.press('ControlOrMeta+Alt+Digit2');
  await expect(styleBox(page)).toHaveValue('Heading 2');
  await expect(paragraphs(page).nth(0)).toHaveCSS('font-size', /^17\.33/);
  await page.keyboard.press('ControlOrMeta+Shift+n');
  await expect(styleBox(page)).toHaveValue('Normal');
  await button(page, 'Styles list').click();
  const gallery = page.getByRole('menu', { name: 'Styles' });
  const styles = [
    'Normal',
    'No Spacing',
    'Heading 1',
    'Heading 2',
    'Heading 3',
    'Title',
    'Subtitle',
    'Quote',
    'Intense Quote',
    'Emphasis',
    'Strong',
    'Subtle Emphasis',
    'Intense Emphasis',
    'Book Title',
  ];
  const items = gallery.getByRole('menuitemradio');
  await expect(items).toHaveCount(styles.length);
  for (const [index, name] of styles.entries()) {
    await expect(items.nth(index)).toHaveAccessibleName(name);
  }
  await gallery.getByRole('menuitemradio', { name: 'Title', exact: true }).click();
  await expect(styleBox(page)).toHaveValue('Title');
  await expect(paragraphs(page).nth(0)).toHaveCSS('font-size', /^37\.33/);
});

// ---- Finding and replacing

const pane = (page: Page) => page.getByRole('complementary', { name: 'Navigation' });
const searchBox = (page: Page) => pane(page).getByRole('searchbox', { name: 'Search document' });
const replaceDialog = (page: Page) => page.getByRole('dialog', { name: 'Find and Replace' });

/** How many matches are highlighted in the text: the others, and the selected one. */
const highlighted = (page: Page) =>
  page.evaluate(() => [
    CSS.highlights.get('doc-found')?.size ?? 0,
    CSS.highlights.get('doc-found-current')?.size ?? 0,
  ]);

test('[DOCS-FIND-001] Editing: Find, Replace, Select All, and their keys', async ({ page }) => {
  await newDocument(page);
  await type(page, 'one two');
  const editing = home(page).getByRole('group', { name: 'Editing', exact: true });
  // Word's Editing group is one Find split button: Find, Replace and Select in its menu.
  for (const [index, name] of ['Find', 'Find options'].entries()) {
    await expect(editing.getByRole('button').nth(index)).toHaveAccessibleName(name);
  }
  await button(page, 'Find options').click();
  const findMenu = page.getByRole('menu', { name: 'Find' });
  for (const [index, name] of ['Find', 'Replace', 'Select'].entries()) {
    await expect(findMenu.getByRole('menuitem').nth(index)).toHaveAccessibleName(name);
  }
  await findMenu.getByRole('menuitem', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Select All' }).click();
  await expect(text(page)).toBeFocused();
  await type(page, 'All of it');
  await expect(paragraphs(page)).toHaveText(['All of it']);

  // Ctrl+F from the text: the Find pane, searching for what is selected.
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(searchBox(page)).toBeFocused();
  await expect(searchBox(page)).toHaveValue('All');
  await page.keyboard.press('Escape');
  await expect(pane(page)).toHaveCount(0);
  await expect(text(page)).toBeFocused();

  // Ctrl+H: the Find and Replace dialog, from the ribbon too.
  await page.keyboard.press('ControlOrMeta+h');
  await expect(replaceDialog(page)).toBeVisible();
  await expect(replaceDialog(page).getByRole('textbox', { name: 'Find what' })).toHaveValue('All');
  await page.keyboard.press('Escape');
  await expect(replaceDialog(page)).toBeHidden();
  await expect(text(page)).toBeFocused();
  await button(page, 'Find').click();
  await expect(searchBox(page)).toBeFocused();
  await button(page, 'Find options').click();
  await page.getByRole('menu', { name: 'Find' }).getByRole('menuitem', { name: 'Replace' }).click();
  await expect(replaceDialog(page)).toBeVisible();
});

test('[DOCS-FIND-002] Find: matches highlighted, counted, listed, next and previous', async ({
  page,
}) => {
  await newDocument(page);
  await type(page, 'The cat sat on the mat.');
  await page.keyboard.press('Enter');
  await type(page, 'A Cat, two cats, one cat.');
  await page.keyboard.press('Control+Home');
  await button(page, 'Find').click();
  await searchBox(page).pressSequentially('cat');
  const count = pane(page).getByRole('status');
  await expect(count).toHaveText('1 of 4 results');
  await expect(pane(page).getByRole('list', { name: 'Results' }).getByRole('listitem')).toHaveCount(
    4,
  );
  await expect.poll(() => highlighted(page)).toEqual([3, 1]);

  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2 of 4 results');
  await pane(page).getByRole('button', { name: 'Next result' }).click();
  await expect(count).toHaveText('3 of 4 results');
  await pane(page).getByRole('button', { name: 'Previous result' }).click();
  await expect(count).toHaveText('2 of 4 results');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  // Round the document, from its start to its end.
  await expect(count).toHaveText('4 of 4 results');

  await pane(page).getByRole('checkbox', { name: 'Match case' }).check();
  await expect(count).toHaveText('3 of 3 results');
  await pane(page).getByRole('checkbox', { name: 'Whole words only' }).check();
  await expect(count).toHaveText('2 of 2 results');
  await pane(page).getByRole('list', { name: 'Results' }).getByRole('listitem').first().click();
  await expect(count).toHaveText('1 of 2 results');

  // The matches follow the document.
  await text(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await type(page, ' A cat');
  await expect(count).toHaveText('3 results');

  await searchBox(page).fill('dog');
  await expect(count).toHaveText('No results');
  await expect.poll(() => highlighted(page)).toEqual([0, 0]);

  // Closed, the keyboard is back in the text, the match selected.
  await searchBox(page).fill('cat');
  await expect(count).toHaveText('1 of 3 results');
  await page.keyboard.press('Escape');
  await expect(pane(page)).toHaveCount(0);
  await expect(text(page)).toBeFocused();
  await type(page, 'dog');
  await expect(paragraphs(page)).toHaveText([
    'The dog sat on the mat.',
    'A Cat, two cats, one cat. A cat',
  ]);
});

test('[DOCS-FIND-003] Replace, and Replace All in one change', async ({ page }) => {
  await newDocument(page);
  await type(page, 'Red fish, blue fish');
  await page.keyboard.press('Enter');
  await type(page, 'One fish');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ControlOrMeta+h');
  const dialog = replaceDialog(page);
  await dialog.getByRole('textbox', { name: 'Find what' }).fill('fish');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('cat');
  const replace = dialog.getByRole('button', { name: 'Replace', exact: true });
  // With no match selected, Replace first selects one; then replaces it and selects the next.
  await replace.click();
  await expect.poll(() => highlighted(page)).toEqual([2, 1]);
  await expect(paragraphs(page)).toHaveText(['Red fish, blue fish', 'One fish']);
  await replace.click();
  await expect(paragraphs(page)).toHaveText(['Red cat, blue fish', 'One fish']);
  await expect.poll(() => highlighted(page)).toEqual([1, 1]);

  await dialog.getByRole('button', { name: 'Replace All' }).click();
  await expect(dialog.getByRole('status')).toHaveText('All done. We made 2 replacements.');
  await expect(paragraphs(page)).toHaveText(['Red cat, blue cat', 'One cat']);

  await dialog.getByRole('textbox', { name: 'Find what' }).fill('bird');
  await dialog.getByRole('button', { name: 'Find Next' }).click();
  await expect(dialog.getByRole('status')).toHaveText(
    "We couldn't find what you were looking for.",
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Each is one change: Replace All undone at once, then the one Replace.
  await button(page, 'Undo').click();
  await expect(paragraphs(page)).toHaveText(['Red cat, blue fish', 'One fish']);
  await button(page, 'Undo').click();
  await expect(paragraphs(page)).toHaveText(['Red fish, blue fish', 'One fish']);
});

// ---- Together: the app served by the real Worker, for its rooms (as apps/server/e2e is).
