// Run after build-boundary-perf.sh with node. Both paths produce the same resolved
// document plus comments. Keep measurement out of JS payload-size instrumentation.
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { Document as Raw } from '../wasm/usual_wasm.js';
import { loadCoreNode, snapshotFromDocx } from '../src/node.ts';
import { longDocument } from './perf-fixture.ts';
globalThis.boundarySerde = () => {};
loadCoreNode();
const fixture = longDocument();
for (const source of ['long', ...process.argv.slice(2)]) {
  using model =
    source === 'long'
      ? Raw.fromDoc(fixture.doc, fixture.comments)
      : Raw.fromJson(snapshotFromDocx(readFileSync(source)).content);
  const structured = () => model.editorView();
  const json = () => JSON.parse((model as Raw & { editorViewJson(): string }).editorViewJson());
  deepStrictEqual(structured(), json());
  for (const convert of [structured, json]) {
    const samples = Array.from({ length: 31 }, () => {
      const start = performance.now();
      convert();
      return performance.now() - start;
    })
      .slice(1)
      .toSorted((a, b) => a - b);
    process.stdout.write(
      source + ' ' + convert.name + ' median ms ' + samples[15]?.toFixed(2) + '\n',
    );
  }
}

const trials = (await import('../wasm/usual_wasm.js')) as unknown as {
  probeOps(ops: unknown): void;
  probeInsertText(id: string, at: number, text: string): void;
};
const input = [{ type: 'insertText', paragraph: 'p60', at: 215, text: 'x' }] as const;
for (const run of [
  function object() {
    trials.probeOps(input);
  },
  function primitives() {
    trials.probeInsertText('p60', 215, 'x');
  },
]) {
  const samples = Array.from({ length: 11 }, () => {
    const start = performance.now();
    for (let i = 0; i < 1000; i++) run();
    return performance.now() - start;
  })
    .slice(1)
    .toSorted((a, b) => a - b);
  process.stdout.write(
    run.name + ' median microseconds per insert ' + samples[5]?.toFixed(2) + '\n',
  );
}

for (const track of [false, true]) {
  using model = Raw.fromDoc(fixture.doc, fixture.comments);
  if (track) model.editorView();
  const samples = Array.from({ length: 1000 }, (_, i) => {
    const ops = [{ type: 'insertText', paragraph: 'p60', at: 215 + i, text: 'x' } as const];
    const start = performance.now();
    if (track) model.applyChanges(ops);
    else model.apply(ops);
    return performance.now() - start;
  }).toSorted((a, b) => a - b);
  process.stdout.write(
    (track ? 'applyChanges' : 'apply') +
      ' x1000 median/p95 ms ' +
      samples[499]?.toFixed(2) +
      '/' +
      samples[949]?.toFixed(2) +
      '\n',
  );
}
