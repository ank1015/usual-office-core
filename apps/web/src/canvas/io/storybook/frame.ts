// The document a Storybook build runs in (CANVAS-IO-018): its `iframe.html` for a hidden iframe
// sandboxed with `allow-scripts` only, every file it loads given from the picked folder, never
// the network: a Content-Security-Policy lets it load only `data:` and `blob:` resources, so an
// absolute URL in the build goes nowhere. Paths resolve against a base that does not exist; an
// import map gives each module as a `data:` URL (its relative imports and `import.meta.url` made
// absolute on that base), style sheets are inlined, and a first script answers `fetch` of the
// folder's files, stands in for style sheets a script adds, and captures the shown story for the
// app (`agent.ts`). Only what the chosen stories need comes along: the modules the page reaches,
// less the chunks of stories files not chosen; the style sheets and text files those name; never
// a source map; at most MAX_DOCUMENT bytes in all.

import { AGENT } from './agent.ts';

/** The base the build's paths resolve against inside the frame. */
export const BASE = 'https://storybook.invalid/';

/** The folder's files by path from its root (`a/b.js`), as picked. */
export type Folder = ReadonlyMap<string, Blob>;

/** The most one frame document holds, every file given to the build together. */
export const MAX_DOCUMENT = 64 * 1024 * 1024;
export const TOO_LARGE = 'This Storybook build is too large to import.';

/** What the build may load: only what the document gives it, nothing from the network. */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; " +
  "style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; " +
  "media-src data: blob:; worker-src data: blob:; connect-src 'none'; frame-src 'none'; " +
  `form-action 'none'; base-uri ${BASE}`;

/** A quoted path to a module, style sheet or text file, as built code names them. */
const QUOTED = /(["'`])((?:\.{1,2}\/|\/)?[\w@~$+\-./]*?\.(m?js|cjs|css|json|svg|txt))\1/g;
const SOURCE_MAP = /\/[/*][#@]\s*sourceMappingURL=[^\s*]*(?:\s*\*\/)?/g;
/** A chunk built from a stories or docs file (`Button.stories-a1b2.js`). */
const STORY_CHUNK = /\.(?:stories|mdx)(?=[-.])/i;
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

/** A stories file's stem, as its chunks start: `./src/Button.stories.ts` → `button.stories`. */
export function storyStem(importPath: string): string {
  return (importPath.split('/').pop() ?? '')
    .replace(/\.(?:[mc]?[jt]sx?|mdx|svelte|vue)$/i, '')
    .toLowerCase();
}

/** What a document holds: the folder's files read once each, and their total size. */
class Budget {
  #used = 0;
  take(bytes: number) {
    this.#used += bytes;
    if (this.#used > MAX_DOCUMENT) throw new Error(TOO_LARGE);
  }
}

/**
 * The files `text` (at `path`) names: a relative or root path, or a path from the root that the
 * folder has (built code lists its chunks so); a chunk of a stories file not `wanted` left out.
 */
function named(text: string, path: string, folder: Folder, wanted: (path: string) => boolean) {
  const out: { path: string; kind: string }[] = [];
  for (const m of text.matchAll(QUOTED)) {
    const ref = m[2] ?? '';
    const relative = /^\.{1,2}\/|^\//.test(ref);
    const resolved = relative ? resolvePath(path, ref) : folder.has(ref) ? ref : undefined;
    if (resolved === undefined || !folder.has(resolved) || !wanted(resolved)) continue;
    out.push({ path: resolved, kind: (m[3] ?? '').toLowerCase() });
  }
  return out;
}

/** The modules reachable from `entries`, each read once, with the other files they name. */
async function moduleGraph(
  entries: readonly string[],
  folder: Folder,
  wanted: (path: string) => boolean,
  budget: Budget,
) {
  const texts = new Map<string, string>();
  const sheets = new Set<string>();
  const files = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const path = queue.shift() as string;
    if (texts.has(path)) continue;
    const blob = folder.get(path);
    if (!blob) continue;
    budget.take(blob.size);
    const text = (await blob.text()).replaceAll(SOURCE_MAP, '');
    texts.set(path, text);
    for (const ref of named(text, path, folder, wanted)) {
      if (ref.kind === 'css') sheets.add(ref.path);
      else if (JS.test(ref.path)) {
        if (!texts.has(ref.path)) queue.push(ref.path);
      } else files.add(ref.path);
    }
  }
  return { texts, sheets, files };
}

const JS = /\.(?:m?js|cjs)$/i;

const escapeScript = (text: string) => text.replace(/<\/(script)/gi, '<\\/$1');

/**
 * The frame document for a build: `iframe.html` with the folder's files given from memory.
 * `stories` are the stories files of the chosen stories (`importPath`s); without them, every
 * stories chunk comes along. Refused when the folder has no `iframe.html`, or with TOO_LARGE.
 */
export async function frameDocument(folder: Folder, stories?: readonly string[]): Promise<string> {
  const page = folder.get('iframe.html');
  if (!page) throw new Error("This folder isn't a Storybook build.");
  const budget = new Budget();
  budget.take(page.size);
  const doc = new DOMParser().parseFromString(await page.text(), 'text/html');
  const stems = stories?.map(storyStem);
  const wanted = (path: string) => {
    const name = (path.split('/').pop() ?? '').toLowerCase();
    if (name.endsWith('.map')) return false;
    if (!stems || !STORY_CHUNK.test(name)) return true;
    return stems.some((stem) => name.startsWith(stem));
  };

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
        budget.take(blob.size * 2);
        script.setAttribute('src', await dataUrl(blob, 'text/javascript'));
      }
    } else if (module) {
      const text = rewriteModule(script.textContent ?? '', 'iframe.html');
      for (const m of text.matchAll(/(["'])(https:\/\/storybook\.invalid\/[^"']+)\1/g))
        entries.push((m[2] ?? '').slice(BASE.length));
      script.textContent = text;
    }
  }
  const graph = await moduleGraph(entries, folder, wanted, budget);
  const imports: Record<string, string> = {};
  for (const [path, text] of graph.texts) {
    const rewritten = rewriteModule(text, path);
    budget.take(rewritten.length);
    imports[BASE + path] = await dataUrl(new Blob([rewritten]), 'text/javascript');
  }

  // Style sheets: the page's and those its modules name, inlined, their urls from the folder.
  const sheets: Record<string, string> = {};
  const linked = [...doc.querySelectorAll('link[rel~="stylesheet"][href]')];
  const sheetPaths = new Set(graph.sheets);
  for (const link of linked) {
    const path = resolvePath('iframe.html', link.getAttribute('href') ?? '');
    if (path !== undefined && folder.has(path)) sheetPaths.add(path);
  }
  for (const path of sheetPaths) {
    const blob = folder.get(path);
    if (!blob) continue;
    budget.take(blob.size);
    const css = await rewriteCss((await blob.text()).replaceAll(SOURCE_MAP, ''), path, folder);
    budget.take(css.length);
    sheets[path] = css;
  }
  for (const link of linked) {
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

  // Text files for fetch: the story index, and the JSON, SVG and text the modules name.
  const files: Record<string, string> = {};
  for (const path of ['index.json', 'stories.json', ...graph.files]) {
    const blob = folder.get(path);
    if (!blob || blob.size > 2_000_000) continue;
    budget.take(blob.size);
    files[path] = await blob.text();
  }

  const head = doc.head;
  const first = head.firstChild;
  const add = (node: Node) => head.insertBefore(node, first);
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = POLICY;
  add(policy);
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
