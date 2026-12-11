// Loading the engines' wasm modules: one per engine, each fetched (in a browser), read from its
// file (in Node) or instantiated from bytes the host gives, once.

import { registerAssetHasher } from './assets.ts';

/**
 * The wasm modules `load` loads: the workbook structure, each content engine, Office I/O, and
 * the headless runtime for a server (`server`, loaded only when named).
 */
export type EngineName = 'book' | 'docs' | 'sheets' | 'canvas' | 'slides' | 'io' | 'server';

/** The engines `load` loads when none are named, in the order it loads them. */
export const ENGINES: readonly EngineName[] = ['book', 'docs', 'sheets', 'canvas', 'slides', 'io'];

export type LoadOptions = {
  /** The engines to load. Default: all of them. */
  engines?: readonly EngineName[];
  /**
   * Where the `.wasm` files are served (or, in Node, a `file:` folder holding them). Default:
   * beside the bindings, as the bundler resolves them, or their folders in this package in Node.
   */
  assetsUrl?: string | URL;
  /** An engine's module or bytes, instantiated as given instead of being fetched or read. */
  wasm?: Partial<Record<EngineName, BufferSource | WebAssembly.Module>>;
};

type InitInput = BufferSource | WebAssembly.Module | URL | Response;
type Bindings = {
  default: (input?: { module_or_path: InitInput }) => Promise<unknown>;
  hashAsset?: (bytes: Uint8Array, format?: string | null) => string;
};

/** Each engine's bindings, imported only when it is loaded, and its `.wasm` file. */
const MODULES: Record<EngineName, { dir: string; file: string; bindings: () => Promise<Bindings> }> =
  {
    book: {
      dir: 'wasm-book',
      file: 'usual_wasm_book_bg.wasm',
      bindings: () => import('../wasm-book/usual_wasm_book.js'),
    },
    docs: {
      dir: 'wasm-docs',
      file: 'usual_wasm_docs_bg.wasm',
      bindings: () => import('../wasm-docs/usual_wasm_docs.js'),
    },
    sheets: {
      dir: 'wasm-sheets',
      file: 'usual_wasm_sheets_bg.wasm',
      bindings: () => import('../wasm-sheets/usual_wasm_sheets.js'),
    },
    canvas: {
      dir: 'wasm-canvas',
      file: 'usual_wasm_canvas_bg.wasm',
      bindings: () => import('../wasm-canvas/usual_wasm_canvas.js'),
    },
    slides: {
      dir: 'wasm-slides',
      file: 'usual_wasm_slides_bg.wasm',
      bindings: () => import('../wasm-slides/usual_wasm_slides.js'),
    },
    io: {
      dir: 'wasm-io',
      file: 'usual_wasm_io_bg.wasm',
      bindings: () => import('../wasm-io/usual_wasm_io.js'),
    },
    server: {
      dir: 'wasm-server',
      file: 'usual_wasm_server_bg.wasm',
      bindings: serverBindings,
    },
  };

/**
 * The headless runtime, loaded through `loadServerSync` of `./server.ts`. It is never part of a
 * browser bundle: the module is named at run time.
 * TODO(phase 2 merge): `server.ts` (today's `worker.ts`) lands with the book/server change;
 * import it by name here then.
 */
async function serverBindings(): Promise<Bindings> {
  const path = './server.ts';
  const server = (await import(/* @vite-ignore */ path)) as {
    loadServerSync(wasm: BufferSource | WebAssembly.Module): void;
  };
  return {
    default: async (input) => {
      const given = input?.module_or_path;
      if (given instanceof URL) {
        server.loadServerSync(await (await fetch(given)).arrayBuffer());
      } else if (given instanceof Response) {
        server.loadServerSync(await given.arrayBuffer());
      } else if (given !== undefined) {
        server.loadServerSync(given);
      } else {
        throw new Error('The server runtime is read from its file or given as bytes.');
      }
    },
  };
}

const loading = new Map<EngineName, Promise<void>>();
const loaded = new Set<EngineName>();

// Kept out of the `new URL(literal, import.meta.url)` form, which a bundler would emit as assets.
const here = import.meta.url;

/** Whether the module runs from files, as in Node: the engine is then read, not fetched. */
const fromFiles = () => here.startsWith('file:');

async function readFile(url: URL): Promise<Uint8Array<ArrayBuffer>> {
  // Named at run time, so that a browser bundle never resolves it.
  const fs = 'node:fs/promises';
  const { readFile: read } = (await import(/* @vite-ignore */ fs)) as {
    readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  };
  return read(url);
}

async function loadOne(engine: EngineName, options: LoadOptions): Promise<void> {
  const { dir, file, bindings } = MODULES[engine];
  const module = await bindings();
  const given = options.wasm?.[engine];
  if (given !== undefined) {
    await module.default({ module_or_path: given });
  } else if (options.assetsUrl !== undefined) {
    const url = new URL(file, options.assetsUrl);
    await module.default({ module_or_path: url.protocol === 'file:' ? await readFile(url) : url });
  } else if (fromFiles()) {
    await module.default({ module_or_path: await readFile(new URL('../' + dir + '/' + file, here)) });
  } else {
    // The bindings find their file beside them, as the bundler resolved it.
    await module.default();
  }
  if (module.hashAsset) registerAssetHasher(module.hashAsset);
  loaded.add(engine);
}

/**
 * Loads the engines' wasm modules: in a browser fetched from `assetsUrl` (default: as the
 * bundler resolves them), in Node read from their files, or instantiated from `wasm`. Each
 * engine is loaded once: loading one again, or while it loads, waits for the same load.
 */
export function load(options: LoadOptions = {}): Promise<void> {
  const engines = options.engines ?? ENGINES;
  return Promise.all(
    engines.map((engine) => {
      let pending = loading.get(engine);
      if (!pending) {
        if (!(engine in MODULES)) return Promise.reject(new Error(`No engine named ${engine}`));
        pending = loadOne(engine, options);
        loading.set(engine, pending);
        // A failed load can be tried again.
        pending.catch(() => {
          if (loading.get(engine) === pending) loading.delete(engine);
        });
      }
      return pending;
    }),
  ).then(() => undefined);
}

/** Whether an engine's wasm module is loaded. */
export function isLoaded(engine: EngineName): boolean {
  return loaded.has(engine);
}
