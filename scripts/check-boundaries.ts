// Checks boundaries.json: every crate and package depends only on what it lists, and every
// crate and package is listed. Run by `pnpm check`.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Rule = { workspace: string[]; external: string[] };
type Boundaries = { crates: Record<string, Rule>; packages: Record<string, Rule> };

const root = join(import.meta.dirname, '..');
const boundaries = JSON.parse(readFileSync(join(root, 'boundaries.json'), 'utf8')) as Boundaries;
const problems: string[] = [];

function check(kind: string, name: string, deps: string[], workspaceNames: Set<string>) {
  const rule = (kind === 'crate' ? boundaries.crates : boundaries.packages)[name];
  if (rule === undefined) {
    problems.push(`${kind} ${name} is not in boundaries.json: add it, with what it may use`);
    return;
  }
  for (const dep of deps) {
    const allowed = workspaceNames.has(dep) ? rule.workspace : rule.external;
    if (!allowed.includes(dep)) {
      const list = workspaceNames.has(dep) ? 'workspace' : 'external';
      problems.push(
        `${kind} ${name} depends on ${dep}, which its "${list}" list in boundaries.json does not have`,
      );
    }
  }
}

// Crates: the [dependencies] of each Cargo.toml in crates/.
const crateDirs = readdirSync(join(root, 'crates'));
const crates = crateDirs.map((dir) => {
  const toml = readFileSync(join(root, 'crates', dir, 'Cargo.toml'), 'utf8');
  const name = /^name = "([^"]+)"/m.exec(toml)?.[1] ?? dir;
  const section = /^\[dependencies\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(toml)?.[1] ?? '';
  const deps = [...section.matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)].map((m) => m[1] ?? '');
  return { name, deps };
});
const crateNames = new Set(crates.map((c) => c.name));
for (const c of crates) check('crate', c.name, c.deps, crateNames);

// Packages: the dependencies of each package.json in packages/ and apps/.
const packageFiles = ['packages', 'apps'].flatMap((dir) =>
  readdirSync(join(root, dir)).map((sub) => join(root, dir, sub, 'package.json')),
);
const packages = packageFiles.map((file) => {
  const json = JSON.parse(readFileSync(file, 'utf8')) as {
    name: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return {
    name: json.name,
    deps: Object.keys({ ...json.dependencies, ...json.devDependencies }),
  };
});
const packageNames = new Set(packages.map((p) => p.name));
for (const p of packages) check('package', p.name, p.deps, packageNames);

if (problems.length > 0) {
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
