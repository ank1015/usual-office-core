// The four packages as npm would publish them, one version for all, as tarballs in `packed/`:
// core, session and editor built to `dist` (scripts/build-packages.ts), the embed's site files and
// its declarations. `pnpm pack` writes each package.json as published: `publishConfig`'s exports
// and the workspace's versions in place of `workspace:*`. Publishing is a person's step:
// `npm publish packed/<file>.tgz` for each, once the packages are no longer `private`.
//
//   node scripts/pack.ts

import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const out = join(root, 'packed');
const run = (command: string, args: string[], cwd = root) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

run('node', ['scripts/build-packages.ts']);
run('pnpm', ['--filter', '@usual-office/embed', 'build']);
run('pnpm', ['exec', 'tsc', '-p', 'packages/embed/tsconfig.build.json']);

await rm(out, { recursive: true, force: true });
await mkdir(out);
for (const name of ['core', 'session', 'editor', 'embed'])
  run('pnpm', ['pack', '--pack-destination', out], join(root, 'packages', name));

for (const file of await readdir(out)) {
  const { size } = await stat(join(out, file));
  console.log(`${file}  ${(size / 1024 / 1024).toFixed(1)} MB`);
}
