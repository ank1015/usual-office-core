// Checks boundaries.json: every crate and package depends only on what it lists, every crate and
// package is listed, and no package's own source (tests aside) names what it is forbidden. Run
// by `pnpm check`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

type Rule = {
  workspace: string[];
  external: string[];
  /** Names its source may not use (a global such as `indexedDB`), paths it may not import
   * from (`apps/`), and why; `except`: folders of its src/ the rule leaves alone (a browser
   * test's pages). */
  forbidden?: { names: string[]; imports?: string[]; except?: string[]; because: string };
};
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

/** Every source file under `dir`, tests aside. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry) ? [path] : [];
  });
}

// Forbidden names: the words a package's src/ may not contain.
for (const [i, file] of packageFiles.entries()) {
  const name = packages[i]?.name ?? '';
  const forbidden = boundaries.packages[name]?.forbidden;
  if (!forbidden) continue;
  const words = new RegExp(`\\b(${forbidden.names.join('|')})\\b`);
  const paths = forbidden.imports ?? [];
  const src = join(file, '..', 'src');
  const except = (forbidden.except ?? []).map((dir) => join(src, dir));
  for (const source of sources(src)) {
    if (except.some((dir) => source.startsWith(dir + '/'))) continue;
    const lines = readFileSync(source, 'utf8').split('\n');
    for (const [n, line] of lines.entries()) {
      const specifier = /(?:from|import)\s*\(?\s*'([^']+)'/.exec(line)?.[1] ?? '';
      const found = words.exec(line)?.[1] ?? paths.find((path) => specifier.includes(path));
      if (found) {
        problems.push(
          `${relative(root, source)}:${n + 1} uses ${found}: ${name} may not (${forbidden.because})`,
        );
      }
    }
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
