// The document a Storybook build runs in (CANVAS-IO-018): its `iframe.html` for a hidden iframe
// sandboxed with `allow-scripts` only, every file it loads given from the picked folder, never
// the network. Paths resolve against a base that does not exist; an import map gives each module
// as a `data:` URL (its relative imports and `import.meta.url` made absolute on that base), style
// sheets are inlined, and a first script answers `fetch` of the folder's files, stands in for
// style sheets a script adds, and captures the shown story for the app (`agent.ts`).

import { AGENT } from './agent.ts';

/** The base the build's paths resolve against inside the frame. */
export const BASE = 'https://storybook.invalid/';

/** The folder's files by path from its root (`a/b.js`), as picked. */
export type Folder = ReadonlyMap<string, Blob>;

const JS = /\.(?:m?js|cjs)$/i;
const TEXT = /\.(?:json|css|txt|svg|html|map)$/i;
const MIME: Record<string, string> = {
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

export function mimeOf(path: string): string {
  return MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

/** `rel` resolved against the file at `from`, as a path from the root, or undefined outside. */
export function resolvePath(from: string, rel: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith('//')) {
    return rel.startsWith(BASE) ? rel.slice(BASE.length).split(/[?#]/)[0] : undefined;
  }
  const clean = rel.split(/[?#]/)[0] ?? '';
  const parts = clean.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

async function dataUrl(blob: Blob, mime: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

/** A module's text with its relative imports and `import.meta.url` on the base. */
export function rewriteModule(text: string, path: string): string {
  const absolute = (rel: string) => {
    const resolved = resolvePath(path, rel);
    return resolved === undefined ? rel : BASE + resolved;
  };
  return text
    .replace(
      /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*|\bexport\s*\*\s*from\s*)(["'`])(\.{1,2}\/[^"'`\n]*)\2/g,
      (_, lead: string, q: string, rel: string) => `${lead}${q}${absolute(rel)}${q}`,
    )
    .replace(/\bimport\.meta\.url\b/g, JSON.stringify(BASE + path));
}

/** A style sheet's text with its `url()`s as `data:` URLs from the folder. */
async function rewriteCss(text: string, path: string, folder: Folder): Promise<string> {
  const found = [...text.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)];
  const urls = new Map<string, string>();
  for (const m of found) {
    const rel = m[2] ?? '';
    if (rel.startsWith('data:') || urls.has(rel)) continue;
    const resolved = resolvePath(path, rel);
    const blob = resolved === undefined ? undefined : folder.get(resolved);
    if (blob && resolved) urls.set(rel, await dataUrl(blob, mimeOf(resolved)));
  }
  return text.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (whole, _q: string, rel: string) => {
    const url = urls.get(rel);
    return url ? `url("${url}")` : whole;
  });
}

/** The modules reachable from `entries` by relative imports, each read once. */
async function moduleGraph(entries: readonly string[], folder: Folder) {
  const texts = new Map<string, string>();
  const queue = [...entries];
  while (queue.length) {
    const path = queue.shift() as string;
    if (texts.has(path)) continue;
    const blob = folder.get(path);
    if (!blob) continue;
    const text = await blob.text();
    texts.set(path, text);
    for (const m of text.matchAll(/(["'`])(\.{1,2}\/[^"'`\n]*?\.m?js)\1/g)) {
      const next = resolvePath(path, m[2] ?? '');
      if (next && !texts.has(next)) queue.push(next);
    }
  }
  return texts;
}

const escapeScript = (text: string) => text.replace(/<\/(script)/gi, '<\\/$1');

/**
 * The frame document for a build: `iframe.html` with the folder's files given from memory.
 * Refused when the folder has no `iframe.html`.
 */
export async function frameDocument(folder: Folder): Promise<string> {
  const page = folder.get('iframe.html');
  if (!page) throw new Error("This folder isn't a Storybook build.");
  const doc = new DOMParser().parseFromString(await page.text(), 'text/html');

  // Style sheets inlined, their urls from the folder.
  const sheets: Record<string, string> = {};
  for (const [path, blob] of folder) {
    if (path.toLowerCase().endsWith('.css'))
      sheets[path] = await rewriteCss(await blob.text(), path, folder);
  }
  for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
    const path = resolvePath('iframe.html', link.getAttribute('href') ?? '');
    const css = path === undefined ? undefined : sheets[path];
    if (css === undefined) {
      link.remove();
      continue;
    }
    const style = doc.createElement('style');
    style.textContent = css;
    link.replaceWith(style);
  }
  for (const link of doc.querySelectorAll('link[rel="modulepreload"], link[rel="preload"]'))
    link.remove();

  // Scripts: modules through the import map, classic ones as data URLs.
  const entries: string[] = [];
  for (const script of doc.querySelectorAll('script')) {
    const src = script.getAttribute('src');
    const module = script.getAttribute('type') === 'module';
    if (src) {
      const path = resolvePath('iframe.html', src);
      const blob = path === undefined ? undefined : folder.get(path);
      if (!path || !blob) {
        script.remove();
        continue;
      }
      if (module) {
        entries.push(path);
        const inline = doc.createElement('script');
        inline.type = 'module';
        inline.textContent = `import ${JSON.stringify(BASE + path)};`;
        script.replaceWith(inline);
      } else {
        script.setAttribute('src', await dataUrl(blob, 'text/javascript'));
      }
    } else if (module) {
      const text = rewriteModule(script.textContent ?? '', 'iframe.html');
      for (const m of text.matchAll(/(["'])(https:\/\/storybook\.invalid\/[^"']+)\1/g))
        entries.push((m[2] ?? '').slice(BASE.length));
      script.textContent = text;
    }
  }
  const modules = await moduleGraph(entries, folder);
  const imports: Record<string, string> = {};
  for (const [path, text] of modules) {
    const rewritten = rewriteModule(text, path);
    imports[BASE + path] = await dataUrl(new Blob([rewritten]), 'text/javascript');
  }

  // Small text files for fetch (the story index, JSON, SVG).
  const files: Record<string, string> = {};
  for (const [path, blob] of folder) {
    if (TEXT.test(path) && !JS.test(path) && blob.size <= 2_000_000)
      files[path] = path.endsWith('.css') ? (sheets[path] ?? '') : await blob.text();
  }

  const head = doc.head;
  const first = head.firstChild;
  const add = (node: Node) => head.insertBefore(node, first);
  const base = doc.createElement('base');
  base.href = BASE;
  add(base);
  const boot = doc.createElement('script');
  boot.textContent = escapeScript(
    `window.__UO_SB__=${JSON.stringify({ base: BASE, files, sheets })};${AGENT}`,
  );
  add(boot);
  const map = doc.createElement('script');
  map.type = 'importmap';
  map.textContent = escapeScript(JSON.stringify({ imports }));
  add(map);
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}
