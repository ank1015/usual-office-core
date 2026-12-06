// Run after build-boundary-perf.sh with node. Measures raw wasm boundary calls on the long doc.
import { readFileSync } from 'node:fs';
import { Document as Raw } from '../wasm/usual_wasm.js';
import { loadCoreNode, snapshotFromDocx } from '../src/node.ts';
import { longDocument } from './perf-fixture.ts';
globalThis.boundarySerde = () => {};
loadCoreNode();
const fixture = longDocument();
const docJson = JSON.stringify(fixture.doc);
const commentsJson = JSON.stringify(fixture.comments);
for (const source of ['long', ...process.argv.slice(2)]) {
  using model =
    source === 'long'
      ? Raw.fromDoc(docJson, commentsJson)
      : Raw.fromJson(snapshotFromDocx(readFileSync(source)).content);
  const samples = Array.from({ length: 31 }, () => {
    const start = performance.now();
    JSON.parse(model.editorView());
    return performance.now() - start;
  })
    .slice(1)
    .toSorted((a, b) => a - b);
  process.stdout.write(source + ' editorView median ms ' + samples[15]?.toFixed(2) + '\n');
}

for (const track of [false, true]) {
  using model = Raw.fromDoc(docJson, commentsJson);
  if (track) model.editorView();
  const samples = Array.from({ length: 1000 }, (_, i) => {
    const ops = JSON.stringify([
      { type: 'insertText', paragraph: 'p60', at: 215 + i, text: 'x' } as const,
    ]);
    const start = performance.now();
    if (track) JSON.parse(model.applyChanges(ops));
    else JSON.parse(model.apply(ops));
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
