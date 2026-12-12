// Two editors in frames that keep one workbook in the page's own backend, for the browser test
// of `frame` with `storage: { remote }` (apps/web/e2e/embed-frames.spec.ts). The page holds a
// `memoryBackend()`; each frame's calls to it come over a port. `?assets=` is where the embed's
// built files are served (scripts/serve-embed.ts), another origin than this page's.
import type { RemoteBackend } from '@usual-office/core/backend';
import { memoryBackend } from '@usual-office/session/memory';

import { frame } from '../frame.ts';
import type { EmbedEditor } from '../options.ts';

const assetsUrl = new URLSearchParams(location.search).get('assets') ?? undefined;
const status = document.getElementById('status');
const place = (id: string) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`No #${id}`);
  return element;
};

declare global {
  /** The page's backend, its editors and their workbook. */
  var framed: { remote: RemoteBackend; book: string; editors?: EmbedEditor[] };
}

const remote = memoryBackend();
const first = frame(place('first'), {
  storage: { remote },
  ...(assetsUrl && { assetsUrl }),
  author: { id: 'ana', name: 'Ana' },
});
first.ready.then(
  ({ book }) => {
    const second = frame(place('second'), {
      storage: { remote },
      ...(assetsUrl && { assetsUrl }),
      book,
      author: { id: 'ben', name: 'Ben' },
    });
    globalThis.framed = { remote, book, editors: [first, second] };
    second.ready.then(
      () => {
        if (status) status.textContent = 'Ready';
      },
      (error: unknown) => {
        if (status) status.textContent = String(error);
      },
    );
  },
  (error: unknown) => {
    if (status) status.textContent = String(error);
  },
);
