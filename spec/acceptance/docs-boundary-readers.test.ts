import { test } from 'vitest';
import { Document } from '../../packages/core/src/index.ts';
import { longDocument } from '../../packages/core/test/perf-fixture.ts';
import { DocIndex, stylesByName, textOf } from '../../apps/web/src/doc/model.ts';
import { accessibilityIssues } from '../../apps/web/src/doc/review/accessibility.ts';
import { countWords } from '../../apps/web/src/doc/words.ts';

function words(index: DocIndex) {
  return countWords(index.paragraphs.map(textOf).join('\n'));
}

test.skipIf(process.env['PERF'] !== '1')('cost of editor-side readers on the long view', () => {
  const { doc, comments } = longDocument();
  using model = Document.fromDoc(doc, comments);
  const view = model.view(),
    styles = model.docStyles();
  for (const read of [
    words,
    function accessibility(index: DocIndex) {
      return accessibilityIssues(index, stylesByName(styles)).length;
    },
  ]) {
    const samples = Array.from({ length: 51 }, () => {
      const index = new DocIndex(view);
      const start = performance.now();
      read(index);
      return performance.now() - start;
    })
      .slice(1)
      .toSorted((a, b) => a - b);
    process.stdout.write(
      read.name +
        ' median/p95 ms ' +
        samples[24]?.toFixed(2) +
        '/' +
        samples[47]?.toFixed(2) +
        '\n',
    );
  }
});
