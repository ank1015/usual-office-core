// Serves examples/embed-script as a site would: the embed's built files under
// /vendor/usual-office/ (packages/embed/dist), the example's pages, and files to open: Word
// files under /files/ (the document engine's fixtures), a presentation under /fixtures/ (the
// spec's), and the example's own spreadsheet under /samples/. Every page has a strict Content Security Policy: no inline
// scripts or styles, wasm allowed, everything from the site itself. Requests from another origin
// may load the embed's files (CORS), as a frame from a second origin does.
//
//   node scripts/serve-embed.ts [port]     (default 4273)

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const port = Number(process.argv[2] ?? 4273);

const PLACES: [prefix: string, folder: string][] = [
  ['/vendor/usual-office/', join(root, 'packages/embed/dist')],
  ['/files/', join(root, 'crates/docs/tests/fixtures')],
  ['/fixtures/', join(root, 'spec/acceptance/fixtures')],
  ['/', join(root, 'examples/embed-script')],
];

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.png': 'image/png',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * The policy a careful site sends: its own origin and the frame's second one, nothing inline.
 * A page asked for with `?policy=canvas` also allows inline styles, which a canvas's frames need
 * (contracts/embed.md): a frame's `srcdoc` takes the page's policy, and a design's styles are
 * inline. Its scripts stay `'self'` alone.
 */
function policy(name: string | null): string {
  const frames = `'self' http://127.0.0.1:${port} http://localhost:${port}`;
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    name === 'canvas' ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self' blob: data:",
    "worker-src 'self' blob:",
    `frame-src ${frames} blob:`,
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://x');
  const path = decodeURIComponent(url.pathname);
  const place = PLACES.find(([prefix]) => path.startsWith(prefix));
  if (!place) return void response.writeHead(404).end();
  let file = normalize(join(place[1], path.slice(place[0].length)));
  if (!file.startsWith(place[1])) return void response.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    await stat(file);
  } catch {
    return void response.writeHead(404).end();
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  response.writeHead(200, {
    'content-type': type,
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    ...(type.startsWith('text/html') && {
      'content-security-policy': policy(url.searchParams.get('policy')),
    }),
  });
  createReadStream(file).pipe(response);
}).listen(port, () => console.log(`http://localhost:${port}/`));
