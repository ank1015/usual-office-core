// Builds the packages as they are published (scripts/pack.ts): each package's `src` as JavaScript
// and declarations in `dist`, with the files its modules load beside them (stylesheets, word
// lists, JSON). The workspace itself runs on `src`; only the published `exports` name `dist`
// (`publishConfig`).
//
//   node scripts/build-packages.ts

import { execFileSync } from 'node:child_process';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const PACKAGES = ['core', 'session', 'editor'];
/** Files a module imports that are not TypeScript, copied as they are. */
const KEPT = new Set(['.css', '.txt', '.json', '.svg', '.d.ts']);

async function* files(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

for (const name of PACKAGES) {
  const dir = join(root, 'packages', name);
  const src = join(dir, 'src');
  const dist = join(dir, 'dist');
  await rm(dist, { recursive: true, force: true });
  execFileSync('pnpm', ['exec', 'tsc', '-p', join(dir, 'tsconfig.build.json')], {
    cwd: root,
    stdio: 'inherit',
  });
  for await (const file of files(src)) {
    const kept = file.endsWith('.d.ts') ? '.d.ts' : extname(file);
    if (!KEPT.has(kept) || file.includes('/harness/')) continue;
    await cp(file, join(dist, file.slice(src.length)));
  }
  // A worker or a runtime is named by its file (`new URL('./x.worker.ts', import.meta.url)`),
  // which the compiler leaves: it is the `.js` beside it now.
  for await (const file of files(dist)) {
    if (!file.endsWith('.js')) continue;
    const text = await readFile(file, 'utf8');
    const fixed = text.replace(
      /new URL\((['"])(\.{1,2}\/[^'"]+)\.tsx?\1, import\.meta\.url\)/g,
      'new URL($1$2.js$1, import.meta.url)',
    );
    if (fixed !== text) await writeFile(file, fixed);
  }
  console.log(`packages/${name}/dist`);
}
