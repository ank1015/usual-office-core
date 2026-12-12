// The scripts a canvas's frames run (CANVAS-EDIT-001): the frame runtime, the player's
// (CANVAS-PROTO-012) and an export's (CANVAS-IO-004). Each is built into one classic script, a
// file of its own the build emits beside the others, and handed to the editor as its URL:
// `import { frame, prototype, exported } from 'virtual:canvas-runtime'`. Vite's own bundler
// builds each entry and everything it imports into one IIFE, so every module's top level lands
// in one function scope and nothing reaches the window the design's scripts share.
//
// A frame loads its script with `<script src>`, not inline: a frame's `srcdoc` takes the page's
// Content Security Policy, and a page whose `script-src` is `'self'` runs a script from its own
// origin but none inline. The same plugin serves `vite dev` (from paths of its own) and
// `vite build`.

import { fileURLToPath } from 'node:url';
import { build, normalizePath, type Plugin, type Rolldown } from 'vite';

const MODULE = 'virtual:canvas-runtime';
const RESOLVED = '\0' + MODULE;
// Each entry is written `new URL('./x.ts', import.meta.url)` in full, so the package build
// (scripts/build-packages.ts) finds it and names the `.js` it becomes.
const entry = (url: URL) => fileURLToPath(url);
/** Each script: its export's name, its file's and its entry. */
const SCRIPTS = [
  {
    name: 'frame',
    file: 'canvas-runtime',
    entry: entry(new URL('./frame/main.ts', import.meta.url)),
  },
  {
    name: 'prototype',
    file: 'canvas-player',
    entry: entry(new URL('../prototype/protoRuntimeMain.ts', import.meta.url)),
  },
  {
    name: 'exported',
    file: 'canvas-export',
    entry: entry(new URL('../io/exportRuntimeMain.ts', import.meta.url)),
  },
] as const;
/** Where `vite dev` serves the scripts, under the server's base. */
const DEV_FOLDER = '@usual-office/';

type Built = { code: string; inputs: string[] };

export async function buildCanvasRuntime(
  minify: boolean,
  from: string = SCRIPTS[0].entry,
): Promise<Built> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify,
      target: 'es2022',
      lib: { entry: from, formats: ['iife'], name: 'uoCanvasRuntime' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunk = outputs.flatMap((output) => output.output).find((file) => file.type === 'chunk');
  if (chunk?.type !== 'chunk') throw new Error('canvas runtime: no script was built');
  return {
    code: chunk.code,
    inputs: Object.keys(chunk.modules)
      .filter((id) => !id.startsWith('\0'))
      .map(normalizePath),
  };
}

export function canvasRuntime(): Plugin {
  let built: Promise<Built[]> | null = null;
  let inputs = new Set<string>();
  let minify = false;
  let serving = false;
  let base = '/';
  const current = () =>
    (built ??= Promise.all(SCRIPTS.map((script) => buildCanvasRuntime(minify, script.entry))).catch(
      (error: unknown) => {
        built = null;
        throw error;
      },
    ));
  return {
    name: 'usual-office:canvas-runtime',
    configResolved(config) {
      minify = config.isProduction;
      serving = config.command === 'serve';
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = new URL(request.url ?? '/', 'http://x').pathname;
        const at = SCRIPTS.findIndex((script) => path.endsWith(`/${DEV_FOLDER}${script.file}.js`));
        if (at === -1) return next();
        try {
          const code = (await current())[at]?.code ?? '';
          response.setHeader('content-type', 'text/javascript; charset=utf-8');
          response.setHeader('cache-control', 'no-store');
          response.end(code);
        } catch (error) {
          next(error);
        }
      });
    },
    resolveId(id) {
      return id === MODULE ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      const scripts = await current();
      inputs = new Set(scripts.flatMap((script) => script.inputs));
      for (const input of inputs) this.addWatchFile(input);
      // A changed script has a new URL, so frames load it again.
      const version = Date.now().toString(36);
      return SCRIPTS.map((script, at) => {
        let url: string;
        if (serving) url = JSON.stringify(`${base}${DEV_FOLDER}${script.file}.js?v=${version}`);
        else {
          const reference = this.emitFile({
            type: 'asset',
            name: `${script.file}.js`,
            source: scripts[at]?.code ?? '',
          });
          url = `import.meta.ROLLUP_FILE_URL_${reference}`;
        }
        return `export const ${script.name} = new URL(${url}, document.baseURI).href;`;
      }).join('\n');
    },
    watchChange(id) {
      if (inputs.has(normalizePath(id))) built = null;
    },
    handleHotUpdate({ file, server, modules }) {
      if (!inputs.has(normalizePath(file))) return;
      built = null;
      const runtime = server.moduleGraph.getModuleById(RESOLVED);
      if (!runtime) return;
      server.moduleGraph.invalidateModule(runtime);
      return [...modules, runtime];
    },
  };
}
