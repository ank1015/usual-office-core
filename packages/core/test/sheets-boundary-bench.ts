// The Sheets boundary in Node, on the large workload (`.notes`' SHEETPERF): reading the open
// sheet whole (as values made one by one, and as JSON), and what reading it again costs after
// a commit of a value and of the head of the 10,000-cell chain. Medians of each run.
//
//   scripts/build-wasm.sh && node --max-old-space-size=8192 packages/core/test/sheets-boundary-bench.ts
import { deepStrictEqual } from 'node:assert';
import { loadCoreNode } from '../src/node.ts';
import { Workbook } from '../src/sheets.ts';
import { sheetPerfWorkbook } from '../../../spec/acceptance/sheet-perf-fixture.ts';

loadCoreNode();
const sheet = 'sheet-1';
const median = (samples: number[]) => samples.toSorted((a, b) => a - b)[samples.length >> 1] ?? 0;
function time(label: string, runs: number, fn: (run: number) => unknown) {
  const samples = Array.from({ length: runs }, (_, run) => {
    const start = performance.now();
    fn(run);
    return performance.now() - start;
  });
  process.stdout.write(`${label}: median ${median(samples).toFixed(2)} ms (${runs} runs)\n`);
}

const file = sheetPerfWorkbook('large');
using book = Workbook.fromJson(file);
using plain = Workbook.fromJson(file);
time('cells, one value at a time', 3, () => plain.cells(sheet));
time('openCells, as JSON', 3, () => {
  // Following another sheet first: this read is a whole one.
  book.openCells('sheet-2');
  book.openCells(sheet);
});
deepStrictEqual(book.openCells(sheet), plain.cells(sheet));
for (const [label, col] of [
  ['value', 1],
  ['chain head', 0],
] as const) {
  time(`commit a ${label}, then openCells`, 21, (run) => {
    book.applySummarized([{ type: 'setCell', sheet, row: 1, col, input: String(run + 2) }]);
    book.openCells(sheet);
  });
  time(`commit a ${label}, then cells`, 3, (run) => {
    plain.applySummarized([{ type: 'setCell', sheet, row: 1, col, input: String(run + 2) }]);
    plain.cells(sheet);
  });
}
time('toJson', 3, () => book.toJson());
