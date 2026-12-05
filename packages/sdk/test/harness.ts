// Scripts and pages run as they will be: the client's source evaluated (here in Node, by
// `new Function`; on the server in QuickJS), its calls going as JSON to a ScriptHost over a real
// engine. Tests write scripts as text, as agents do.

import { Workbook } from '@usual-office/core';
import type { Op } from '@usual-office/core';

import { clientSource, ScriptHost, type WorkbookMeta } from '../src/index.ts';

type Call = (method: string, args: unknown[]) => unknown;
type Usual = {
  scriptGlobals(call: Call): { workbooks: unknown; help: (topic?: string) => string };
  pageWorkbook(call: Call, id: string): { __changed(): void };
};

/** The client, evaluated afresh: what `globalThis.__usual` is where it runs. */
export function loadClient(): Usual {
  const global: { __usual?: Usual } = {};
  new Function('globalThis', clientSource)(global);
  if (global['__usual'] === undefined) throw new Error('The client did not define __usual');
  return global['__usual'];
}

/** As the wire carries it. */
const json = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

export const NOW = Date.UTC(2026, 11, 1, 9, 0, 0);

/** A workbook from its cells, by sheet: `{ Data: [["Region", "Sales"], ["EU", 1200]] }`. */
export function bookOf(sheets: Record<string, (string | number | boolean | null)[][]>): Workbook {
  const book = Workbook.create();
  const first = book.sheets()[0];
  if (first === undefined) throw new Error('no sheet');
  let index = 0;
  for (const [name, rows] of Object.entries(sheets)) {
    const id = index === 0 ? first.id : `sheet-${name}`;
    if (index === 0) book.apply({ type: 'renameSheet', sheet: id, name });
    else book.apply({ type: 'addSheet', id, name });
    rows.forEach((row, r) =>
      row.forEach((value, c) => {
        if (value === null) return;
        book.apply({ type: 'setCell', sheet: id, row: r, col: c, input: String(value) });
      }),
    );
    index++;
  }
  return book;
}

export function metaOf(id: string, name: string, access: 'edit' | 'view' = 'edit'): WorkbookMeta {
  return { id, name, link: `https://usualoffice.com/#/sheet/${id}`, access };
}

/** A script's world: workbooks to open, a host, and `run` for a script's text. */
export function scriptWorld(files: { meta: WorkbookMeta; book: Workbook }[]) {
  let ids = 0;
  const calls = new Set<string>();
  const host = new ScriptHost({
    mode: 'script',
    author: { id: 'agent-1', name: 'Agent' },
    now: () => NOW,
    newId: () => `n${++ids}`,
  });
  const byId = new Map(files.map((f) => [f.meta.id, f]));
  /** The pages a preview link was asked for, by their handles' references. */
  const previews: unknown[] = [];
  const call: Call = (method, args) => {
    calls.add(method);
    // The server's, as workbooks.* are: a key it keeps, for an hour.
    if (method === 'page.preview') {
      previews.push(json(args[0]));
      return Promise.resolve({
        url: `https://usualoffice.com/#/render/key-${previews.length}`,
        expires: new Date(NOW + 3_600_000).toISOString(),
      });
    }
    if (method === 'workbooks.list') {
      return Promise.resolve(
        files.map((f) => ({
          ...f.meta,
          changed: new Date(NOW).toISOString(),
          tabs: f.book
            .sheets()
            .map((t) => ({ name: t.name, kind: t.kind === 'html' ? 'page' : t.kind })),
        })),
      );
    }
    if (method === 'workbooks.open') {
      const id = String(args[0]).replace(/^.*\//, '');
      const file = byId.get(id);
      if (file === undefined)
        return Promise.reject(new Error(`There is no workbook "${args[0]}".`));
      host.attach(file.meta, file.book);
      return Promise.resolve(file.meta);
    }
    if (method === 'workbooks.create') {
      const name = (args[0] as { name: string }).name;
      const file = { meta: metaOf(`new-${byId.size}`, name), book: Workbook.create() };
      byId.set(file.meta.id, file);
      files.push(file);
      host.attach(file.meta, file.book);
      return Promise.resolve(file.meta);
    }
    if (method === 'workbooks.duplicate') {
      const source = byId.get(String(args[0]));
      if (source === undefined) return Promise.reject(new Error('no such workbook'));
      const name = (args[1] as { name: string }).name;
      const file = {
        meta: metaOf(`copy-${byId.size}`, name),
        book: Workbook.fromJson(source.book.toJson()),
      };
      byId.set(file.meta.id, file);
      files.push(file);
      host.attach(file.meta, file.book);
      return Promise.resolve(file.meta);
    }
    return json(host.call(method, json(args) as unknown[]));
  };
  const globals = loadClient().scriptGlobals(call);
  /** Runs a script's text, as `run` will: its value, or what it threw. */
  const run = async (code: string): Promise<unknown> => {
    const script = new Function('workbooks', 'help', `return (async () => {\n${code}\n})();`);
    const value: unknown = await script(globals.workbooks, globals.help);
    return json(value);
  };
  return { host, run, calls, previews, ops: (id: string): Op[] => host.ops(id) };
}

/** A page's world: its workbook, a host in page mode, and what it submitted. */
export function pageWorld(book: Workbook, access: 'edit' | 'view' = 'edit') {
  const submitted: Op[][] = [];
  let ids = 0;
  const meta = metaOf('page-book', 'Page book', access);
  const host = new ScriptHost({
    mode: 'page',
    author: { id: 'person-1', name: 'Ada' },
    now: () => NOW,
    newId: () => `p${++ids}`,
    submit: (id, ops) => {
      if (id !== meta.id) throw new Error('the wrong workbook');
      submitted.push(ops);
      // The app applies the change to the page's own workbook.
      for (const op of ops) book.apply(op);
    },
  });
  host.attach(meta, book);
  // A page's calls cross a port: each is a promise.
  const call: Call = (method, args) =>
    new Promise((resolve, reject) => {
      try {
        resolve(json(host.call(method, json(args) as unknown[])));
      } catch (error) {
        reject(error as Error);
      }
    });
  const workbook = loadClient().pageWorkbook(call, meta.id);
  const run = async (code: string): Promise<unknown> => {
    const script = new Function('workbook', `return (async () => {\n${code}\n})();`);
    return json(await script(workbook));
  };
  return { host, run, workbook, submitted };
}
