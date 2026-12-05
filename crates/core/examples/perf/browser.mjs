// Run from the repository root after the native example exports PERF_FIXTURES.
import { chromium } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const wasm = process.env.PERF_WASM ?? 'packages/core/wasm';
const fixtures = process.env.PERF_FIXTURES ?? '.notes/perf/input';
const real = process.env.PERF_REAL;
const realFiles = real
  ? (await readdir(real)).filter((n) => /^(Thesis|Assurance).*\.docx$/.test(n))
  : [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const origin = 'http://localhost:4416';
  await page.route(origin + '/**', async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    const headers = {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    };
    if (!path)
      return route.fulfill({
        headers,
        contentType: 'text/html',
        body: '<!doctype html><title>Engine benchmark</title>',
      });
    const folder = path.startsWith('usual_wasm')
      ? wasm
      : realFiles.includes(path)
        ? real
        : fixtures;
    await route.fulfill({
      headers,
      contentType: path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
      body: await readFile(join(folder, path)),
    });
  });
  await page.goto(origin);
  const results = await page.evaluate(async (names) => {
    const { initSync, Document, docFromDocx } = await import('/usual_wasm.js');
    // This callback runs in the browser, outside the Node module.
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    const bytes = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer());
    const module = await WebAssembly.compile(await bytes('/usual_wasm_bg.wasm'));
    const rows = {};
    const instantiate = [];
    for (let i = 0; i < 11; i++) {
      const fresh = await import('/usual_wasm.js?run=' + i);
      const start = performance.now();
      fresh.initSync({ module });
      instantiate.push((performance.now() - start) * 1000);
    }
    rows.instantiate = instantiate.toSorted((a, b) => a - b)[5];
    initSync({ module });
    function measure(name, count, f, dispose) {
      const times = [];
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        const value = f(i);
        times.push((performance.now() - start) * 1000);
        dispose?.(value);
      }
      times.sort((a, b) => a - b);
      rows[name] = times[Math.ceil(count * 0.5) - 1];
      if (count === 1000) rows[name + '_p95'] = times[949];
    }
    for (const [name, paragraph] of [
      ['small', 'p-1'],
      ['long', 'p-60'],
    ]) {
      const json = await (await fetch('/' + name + '.json')).text();
      const word = await bytes('/' + name + '.docx');
      const doc = Document.fromJson(json);
      measure(name + '_view', 11, () => doc.view());
      measure(name + '_to_json', 11, () => doc.toJson());
      measure(
        name + '_from_json',
        11,
        () => Document.fromJson(json),
        (d) => d.free(),
      );
      measure(name + '_docx_write', 11, () => doc.docx('Benchmark'));
      measure(name + '_docx_read', 11, () => docFromDocx(word));
      measure(name + '_resolve_anchor', 11, () => doc.resolveAnchor(paragraph));
      measure(name + '_styles', 11, () => doc.docStyles());
      const insert = [{ type: 'insertText', paragraph, at: 25, text: 'x' }];
      const place = { paragraph, at: 25 };
      measure(name + '_range_after', 11, () => doc.rangeAfter({ from: place, to: place }, insert));
      measure(name + '_suggest', 11, () =>
        doc.suggestEdits(insert, { id: 'revision', author: 'Author', time: 1 }),
      );
      const cursor = Document.fromJson(json);
      let undo = cursor.apply(insert);
      measure(
        name + '_undo',
        11,
        () => cursor.apply(undo),
        (redo) => {
          undo = cursor.apply(redo);
        },
      );
      cursor.free();
      measure(name + '_insert', 1000, (i) =>
        doc.apply([{ type: 'insertText', paragraph, at: 25 + i, text: 'x' }]),
      );
      doc.free();
    }
    for (const name of names) {
      const word = await bytes('/' + name);
      measure(name, 11, () => docFromDocx(word));
    }
    return rows;
  }, realFiles);
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
} finally {
  await browser.close();
}
