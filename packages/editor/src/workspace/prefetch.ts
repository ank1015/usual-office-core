// The engines a workbook will need, fetched while a person points at what opens it. Shared by
// the page: an engine fetched once is fetched for every editor.

import type { DocumentRow } from './FileList.tsx';

let bookPrefetched = false;
export function prefetchBook() {
  if (bookPrefetched) return;
  bookPrefetched = true;
  void import('@usual-office/core').then((m) => m.load({ engines: ['book'] }));
}

const ENGINE = { doc: 'docs', sheet: 'sheets', canvas: 'canvas', slides: 'slides' } as const;
const prefetchedEngines = new Set<string>();
export function prefetchEngine(kind: keyof typeof ENGINE) {
  prefetchBook();
  if (prefetchedEngines.has(kind)) return;
  prefetchedEngines.add(kind);
  void import('@usual-office/core').then((m) => m.load({ engines: [ENGINE[kind]] }));
}

export function prefetchWorkbook(file: DocumentRow) {
  const first = file.docs[0];
  if (!first) {
    prefetchBook();
    return;
  }
  if (first.sheet) prefetchEngine('sheet');
  else if (first.kind === 'canvas' || first.kind === 'html') prefetchEngine('canvas');
  else if (first.kind === 'slides') prefetchEngine('slides');
  else prefetchEngine('doc');
}
