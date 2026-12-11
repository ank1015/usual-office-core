// The frame runtime (CANVAS-EDIT-001) is built into one classic script and handed to the editor
// as a string: `import script from 'virtual:canvas-runtime'`. Vite's own bundler builds
// `frame/main.ts` and everything it imports into one IIFE, so every module's top level lands in
// one function scope and nothing reaches the window the design's scripts share. The same plugin
// serves `vite dev` and `vite build`.

import { fileURLToPath } from 'node:url';
import { build, normalizePath, type Plugin, type Rolldown } from 'vite';

const MODULE = 'virtual:canvas-runtime';
const RESOLVED = '\0' + MODULE;
const ENTRY = fileURLToPath(new URL('./frame/main.ts', import.meta.url));

export async function buildCanvasRuntime(
  minify: boolean,
): Promise<{ code: string; inputs: string[] }> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify,
      target: 'es2022',
      lib: { entry: ENTRY, formats: ['iife'], name: 'uoCanvasRuntime' },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunk = outputs.flatMap((output) => output.output).find((file) => file.type === 'chunk');
  if (chunk?.type !== 'chunk') throw new Error('canvas runtime: no script was built');
  const code = chunk.code;
  // The script sits inside <script data-uo-runtime>: either sequence would end or derail it.
  if (/<\/script|<!--/i.test(code)) throw new Error('canvas runtime: the script cannot be inlined');
  return {
    code,
    inputs: Object.keys(chunk.modules)
      .filter((id) => !id.startsWith('\0'))
      .map(normalizePath),
  };
}

export function canvasRuntime(): Plugin {
  let built: Promise<{ code: string; inputs: string[] }> | null = null;
  let inputs = new Set<string>();
  let minify = false;
  const current = () =>
    (built ??= buildCanvasRuntime(minify).catch((error: unknown) => {
      built = null;
      throw error;
    }));
  return {
    name: 'usual-office:canvas-runtime',
    configResolved(config) {
      minify = config.isProduction;
    },
    resolveId(id) {
      return id === MODULE ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      const runtime = await current();
      inputs = new Set(runtime.inputs);
      for (const input of runtime.inputs) this.addWatchFile(input);
      return `export default ${JSON.stringify(runtime.code)};`;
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
