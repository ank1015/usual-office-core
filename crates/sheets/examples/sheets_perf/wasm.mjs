// node crates/sheets/examples/sheets_perf/wasm.mjs WASM_BINDINGS_DIR INPUT.json small|large edit|bulk|io|startup [REAL.xlsx]
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const [directory, inputPath, size, group, real] = process.argv.slice(2);
const bytes = readFileSync(join(directory, 'usual_wasm_bg.wasm'));
const bindings = readFileSync(join(directory, 'usual_wasm.js'), 'utf8');
const { Workbook, initSync } = await import(pathToFileURL(resolve(directory, 'usual_wasm.js')));
const { memory } = initSync({ module: bytes });
const sheet = 'sheet-1';
const large = size === 'large';
const rows = large ? 100000 : 20;
const cols = large ? 20 : 10;
const range = { startRow: 0, endRow: rows - 1, startCol: 0, endCol: cols - 1 };
const set = (row, col, input) => ({ type: 'setCell', sheet, row, col, input });
const clock = { unixMs: 0, utcOffsetMinutes: 0 };
const json = readFileSync(inputPath, 'utf8');

function print(...fields) {
  process.stdout.write(fields.join(' ') + '\n');
}

function timed(name, n, run, prepare = () => {}, cleanup = () => {}) {
  const samples = [];
  for (let i = 0; i < n; i++) {
    const state = prepare(i);
    const start = performance.now();
    const result = run(i, state);
    samples.push(performance.now() - start);
    cleanup(state, result);
  }
  samples.sort((a, b) => a - b);
  print(name, samples[Math.floor(n / 2)], samples[Math.ceil(n * 0.95) - 1], n);
}

if (group === 'startup') {
  print(
    'bytes raw/gzip9/brotli',
    bytes.length,
    gzipSync(bytes, { level: 9 }).length,
    brotliCompressSync(bytes).length,
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://localhost:4464/**', (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(
        url.pathname === '/module.js'
          ? { contentType: 'application/javascript', body: bindings }
          : url.pathname === '/engine.wasm'
            ? { contentType: 'application/wasm', body: bytes }
            : { contentType: 'text/html', body: '<!doctype html>' },
      );
    });
    await page.goto('http://localhost:4464/');
    const timings = await page.evaluate(async () => {
      const wasm = await WebAssembly.compile(await (await fetch('/engine.wasm')).arrayBuffer());
      const samples = [];
      for (let i = 0; i < 15; i++) {
        const { default: init } = await import('/module.js?sample=' + i);
        const start = performance.now();
        await init({ module_or_path: wasm });
        samples.push(performance.now() - start);
      }
      return samples.toSorted((a, b) => a - b);
    });
    print('chromium_instantiate_ms', timings[7], timings[14]);
  } finally {
    await browser.close();
  }
} else if (group === 'edit') {
  const w = Workbook.fromJson(json);
  print('loaded_linear_memory_bytes', memory.buffer.byteLength);
  w.apply(JSON.stringify(set(rows - 1, 25, '=Y' + rows + '+1')));
  for (const formula of [false, true])
    timed(formula ? 'formula_edit' : 'value_edit', 1000, (i) =>
      w.apply(JSON.stringify(set(rows - 1, 24, formula ? '=' + (i % 2) + '+1' : String(i % 2)))),
    );
  timed('chain', 9, (i) => w.apply(JSON.stringify(set(1, 0, String(i + 2)))));
  timed('viewport', 31, () => w.readRange(sheet, large ? 'A50000:T50049' : 'A1:J20'));
  w.free();
} else if (group === 'bulk') {
  for (const name of ['fill', 'paste', 'sort']) {
    timed(
      name,
      3,
      (_, { w, op }) =>
        name === 'fill'
          ? w.applyBatch(JSON.stringify(op), clock.unixMs, clock.utcOffsetMinutes)
          : w.apply(JSON.stringify(op)),
      () => {
        const w = Workbook.fromJson(json);
        const op =
          name === 'fill'
            ? Array.from({ length: Math.min(rows, 10000) }, (_, r) => set(r, 26, '7'))
            : name === 'paste'
              ? {
                  type: 'pasteRange',
                  sheet,
                  at: { row: rows, col: 0 },
                  source: JSON.parse(
                    w.copyRange(
                      sheet,
                      range.startRow,
                      range.startCol,
                      Math.min(rows, 1000) - 1,
                      range.endCol,
                    ),
                  ),
                  mode: 'all',
                }
              : {
                  type: 'sortRange',
                  sheet,
                  range,
                  keys: [{ column: 1, ascending: true }],
                  hasHeader: true,
                };
        return { w, op };
      },
      ({ w }) => w.free(),
    );
  }
} else if (group === 'io') {
  const w = Workbook.fromJson(json);
  timed('to_json', 3, () => w.toJson());
  timed(
    'from_json',
    3,
    () => Workbook.fromJson(json),
    undefined,
    (_, copy) => copy.free(),
  );
  timed('xlsx_write', 3, () => {
    const exp = w.toXlsx();
    const out = exp.takeBytes();
    exp.free();
    return out;
  });
  const exp = w.toXlsx();
  const xlsx = exp.takeBytes();
  exp.free();
  w.free();
  timed('xlsx_read_to_json', 3, () => Workbook.readXlsx(xlsx, ''));
  if (real) {
    const source = readFileSync(real);
    const book = Workbook.fromJson(JSON.parse(Workbook.readXlsx(source, ''))[0]);
    timed('real_xlsx_read_to_json', 5, () => Workbook.readXlsx(source, ''));
    timed('real_xlsx_write', 5, () => {
      const e = book.toXlsx();
      const out = e.takeBytes();
      e.free();
      return out;
    });
    book.free();
  }
} else {
  throw new Error('Unknown group ' + group);
}
