// Insert › Storybook… (spec/canvas/import-export.md CANVAS-IO-018), in the app, with the fixture
// build `fixtures/storybook-static`.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { type Page, expect, test } from '@playwright/test';

import { openHarness } from './canvas-panels-fixtures.ts';

test.use({ viewport: { width: 1512, height: 806 } });

const FIXTURE = fileURLToPath(new URL('./fixtures/storybook-static', import.meta.url));

type Stored = {
  components: {
    id: string;
    name: string;
    css: string;
    status: string;
    props: { name: string; options?: string[] }[];
  }[];
  tokens?: { id: string; name: string; kind: string }[];
  themes?: { id: string; name: string }[];
  storybook?: {
    sources: { folder: string; components: { title: string; component: string; hash: string }[] }[];
  };
};

/** The shown canvas tab's file as last saved. */
function stored(page: Page): Promise<Stored | undefined> {
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  return page.evaluate(
    (id) =>
      new Promise<Stored | undefined>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const get = db.transaction('documents').objectStore('documents').get(id);
          get.addEventListener('error', () => reject(get.error));
          get.addEventListener('success', () => {
            db.close();
            const record = get.result as { content?: string } | undefined;
            resolve(record?.content ? (JSON.parse(record.content) as Stored) : undefined);
          });
        });
      }),
    tab,
  );
}

const active = (file: Stored | undefined) =>
  (file?.components ?? []).filter((c) => c.status === 'active');

const record = (file: Stored | undefined, title: string) =>
  file?.storybook?.sources[0]?.components.find((c) => c.title === title);

async function newCanvas(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
}

/** Opens Insert › Storybook… and picks `folder` with the button named `button`. */
async function pickFolder(page: Page, folder: string, button = 'Choose Folder…') {
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Storybook…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Storybook' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(folder);
  return dialog;
}

async function importAll(page: Page, folder: string) {
  const dialog = await pickFolder(page, folder);
  await expect(dialog.getByRole('combobox', { name: 'Button story' })).toHaveValue(
    'example-button--primary',
  );
  await dialog.getByRole('checkbox', { name: 'Select All' }).check();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
}

test('CANVAS-IO-018: importing Button and Card makes two components and the theme tokens, one undo step', async ({
  page,
}) => {
  await newCanvas(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { parentAccess: string[] }).parentAccess = seen;
    addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { type?: unknown; name?: unknown } | null;
      if (d?.type === 'fixture:parent-access') seen.push(String(d.name));
    });
  });
  await importAll(page, FIXTURE);

  await page.getByRole('tab', { name: 'Assets' }).click();
  const list = page.getByRole('list', { name: 'Components' });
  await expect(list.getByRole('listitem', { name: 'Button' })).toBeVisible();
  await expect(list.getByRole('listitem', { name: 'Card' })).toBeVisible();

  await expect.poll(async () => active(await stored(page)).length).toBe(2);
  const file = await stored(page);
  const button = active(file).find((c) => c.name === 'Button');
  expect(button?.props.find((p) => p.name === 'variant')?.options).toEqual([
    'primary',
    'secondary',
    'ghost',
  ]);
  const names = (file?.tokens ?? []).filter((t) => t.kind === 'color').map((t) => t.name);
  expect(names.toSorted()).toEqual(['--color-primary', '--color-surface']);
  expect(file?.themes?.map((t) => t.name)).toContain('dark');
  expect(file?.storybook?.sources.map((s) => s.folder)).toEqual(['storybook-static']);

  // One undo step takes it all back.
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo/ }).click();
  await expect(list.getByRole('listitem')).toHaveCount(0);
  await expect.poll(async () => (await stored(page))?.tokens?.length ?? 0).toBe(0);
});

test('CANVAS-COMP-034: an imported Storybook button fills its Assets card, not a speck of it', async ({
  page,
}) => {
  await newCanvas(page);
  await importAll(page, FIXTURE);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const card = page
    .getByRole('list', { name: 'Components' })
    .getByRole('listitem', { name: 'Button' });
  const well = card.locator('.as-well');
  const button = well.frameLocator('iframe').getByRole('button', { name: 'Button' });
  await expect(button).toBeVisible();
  const wellBox = await well.boundingBox();
  if (!wellBox) throw new Error('no well');
  await expect
    .poll(async () => ((await button.boundingBox())?.width ?? 0) / wellBox.width)
    .toBeGreaterThan(0.5);
  const drawn = await button.boundingBox();
  if (!drawn) throw new Error('no button');
  // Inside the well, centred.
  expect(drawn.x).toBeGreaterThanOrEqual(wellBox.x);
  expect(drawn.x + drawn.width).toBeLessThanOrEqual(wellBox.x + wellBox.width + 0.5);
  expect(Math.abs(drawn.x + drawn.width / 2 - (wellBox.x + wellBox.width / 2))).toBeLessThan(2);
});

test('CANVAS-IO-018: a script in the build that reads parent.document throws a security error', async ({
  page,
}) => {
  await newCanvas(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { parentAccess: string[] }).parentAccess = seen;
    addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { type?: unknown; name?: unknown } | null;
      if (d?.type === 'fixture:parent-access') seen.push(String(d.name));
    });
  });
  await importAll(page, FIXTURE);
  expect(
    await page.evaluate(() => (window as unknown as { parentAccess: string[] }).parentAccess),
  ).toContain('SecurityError');
});

test('CANVAS-IO-018: syncing after the Button CSS changed updates Button and skips Card', async ({
  page,
}) => {
  const folder = test.info().outputPath('storybook-static');
  cpSync(FIXTURE, folder, { recursive: true });
  await newCanvas(page);
  await importAll(page, folder);
  await expect.poll(async () => active(await stored(page)).length).toBe(2);
  const before = await stored(page);

  const theme = `${folder}/assets/theme.css`;
  writeFileSync(theme, readFileSync(theme, 'utf8').replace('color: #ffffff;', 'color: #fafa00;'));
  const dialog = await pickFolder(page, folder, 'Sync from storybook-static');
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });

  await expect
    .poll(async () => record(await stored(page), 'Example/Button')?.hash)
    .not.toBe(record(before, 'Example/Button')?.hash);
  const after = await stored(page);
  expect(record(after, 'Example/Card')).toEqual(record(before, 'Example/Card'));
  expect(record(after, 'Example/Button')?.component).toBe(
    record(before, 'Example/Button')?.component,
  );
  expect(active(after).find((c) => c.name === 'Button')?.css).toContain('rgb(250, 250, 0)');
  expect(active(after)).toHaveLength(2);
});

test('CANVAS-IO-018: a folder without index.json is refused with the message', async ({ page }) => {
  const folder = test.info().outputPath('not-storybook');
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/iframe.html`, '<!doctype html><html><body></body></html>');
  await newCanvas(page);
  const dialog = await pickFolder(page, folder);
  await expect(dialog.getByRole('alert')).toHaveText("This folder isn't a Storybook build.");
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
});

test('CANVAS-IO-018: a build of more custom properties than a tab holds imports the tokens that fit and counts the rest', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const light = Object.fromEntries(
      Array.from({ length: 503 }, (_, i) => [`--radius-${i}`, '4px']),
    );
    const base = { html: '<button>B</button>', css: '', light, dark: {} };
    const result = await window.harness.storybookImport([
      {
        title: 'Example/Button',
        name: 'Button',
        story: 'example-button--primary',
        base,
        variants: [],
        texts: [],
      },
    ]);
    return { ...result, tokens: window.harness.canvas.tokens().length };
  });
  expect(out).toEqual({ tokensLeftOut: 3, created: 1, tokens: 500 });
});

test('CANVAS-IO-018: the build gets only what the chosen stories need: no other stories chunk, no source map, within a limit', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const files = {
      'iframe.html':
        '<!doctype html><html><head><link rel="stylesheet" href="./assets/main.css"></head>' +
        '<body><script type="module" src="./assets/main.js"></script></body></html>',
      'index.json': '{"v":5,"entries":{}}',
      'assets/main.css': '.main{color:red}/*# sourceMappingURL=main.css.map */',
      'assets/main.js':
        'const importers = { "./src/Button.stories.ts": () => import("./Button.stories-a1.js"),' +
        ' "./src/Card.stories.ts": () => import("./Card.stories-b2.js") };\n' +
        'const deps = ["assets/Button-c3.css", "assets/Card-d4.css"];\n//# sourceMappingURL=main.js.map',
      'assets/main.js.map': 'MAP-CONTENT',
      'assets/Button.stories-a1.js': 'export const marker = "BUTTON-CHUNK";',
      'assets/Card.stories-b2.js': 'export const marker = "CARD-CHUNK";',
      'assets/Button-c3.css': '.button-sheet{color:blue}',
      'assets/Card-d4.css': '.card-sheet{color:green}',
      'assets/unused.css': '.unused-sheet{color:pink}',
    };
    // In the page, so it cannot move out.
    // oxlint-disable-next-line consistent-function-scoping
    const decode = (html: string) =>
      [...html.matchAll(/data:text\/javascript;base64,([A-Za-z0-9+/=]+)/g)]
        .map((m) => atob(m[1] ?? ''))
        .join('\n') + html;
    const chosen = decode(
      await window.harness.storybookDocument(files, ['./src/Button.stories.ts']),
    );
    const all = decode(await window.harness.storybookDocument(files));
    const huge = await window.harness
      .storybookDocument({ ...files, 'assets/main.js': 70 * 1024 * 1024 })
      .then(
        () => '',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
    return { chosen, all, huge };
  });
  expect(out.chosen).toContain('BUTTON-CHUNK');
  expect(out.chosen).not.toContain('CARD-CHUNK');
  expect(out.all).toContain('CARD-CHUNK');
  for (const html of [out.chosen, out.all]) {
    expect(html).not.toContain('MAP-CONTENT');
    expect(html).not.toContain('sourceMappingURL');
    expect(html).not.toContain('unused-sheet');
    expect(html).toContain('button-sheet');
    expect(html).toContain('Content-Security-Policy');
  }
  expect(out.huge).toBe('This Storybook build is too large to import.');
});

test('CANVAS-IO-018: absolute URLs in the build reach no network', async ({ page, context }) => {
  const folder = test.info().outputPath('storybook-static');
  cpSync(FIXTURE, folder, { recursive: true });
  const html = `${folder}/iframe.html`;
  writeFileSync(
    html,
    readFileSync(html, 'utf8').replace(
      '</body>',
      '<img src="https://net.example.test/a.png" alt="">' +
        '<link rel="stylesheet" href="https://net.example.test/s.css">' +
        '<script src="./net.js"></script></body>',
    ),
  );
  writeFileSync(
    `${folder}/net.js`,
    "fetch('https://net.example.test/x').catch(function () {});" +
      "new Image().src = 'https://net.example.test/b.png';" +
      "import('https://net.example.test/m.js').catch(function () {});",
  );
  const reached: string[] = [];
  await context.route('https://net.example.test/**', (route) => {
    reached.push(route.request().url());
    return route.fulfill({ status: 404, body: '' });
  });
  await context.route('https://storybook.invalid/**', (route) => {
    reached.push(route.request().url());
    return route.fulfill({ status: 404, body: '' });
  });
  await newCanvas(page);
  await importAll(page, folder);
  await expect.poll(async () => active(await stored(page)).length).toBe(2);
  expect(reached).toEqual([]);
});
