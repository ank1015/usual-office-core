// A page's `workbook` (decision 0027, AGENTS-PAGES-001): the scripts' API, the `PageWorkbook`
// part of it, served by the same code as an agent's script (`@usual-office/sdk`). In the frame,
// the SDK's client gives the page `workbook`, whose every read and change is a call over the
// page's port (`PAGE_SDK`); here a `ScriptHost` in page mode answers it, on the open workbook as
// it is now. A change is handed to the app as one change, made as `usual.setCells`' are
// (`pageWrites.ts`); the transport calls `workbook.__changed()` after each change to the workbook.

import type { DataRange, Op, Workbook } from '@usual-office/core';
import { clientSource, ScriptHost, type WorkbookMeta } from '@usual-office/sdk';

/**
 * The page's workbook, as the frame names it. A page reaches only its own workbook, so the frame
 * need not know the file's ID (which changes when it is shared): the host has it by this one.
 */
export const PAGE_WORKBOOK = 'this';

/** A call of the page's `workbook`, over its port: one of the SDK's wire methods. */
export type PageCall = {
  kind: 'request';
  id: number;
  method: 'sdk';
  name: string;
  args: unknown[];
};

export function isPageCall(message: unknown): message is PageCall {
  if (typeof message !== 'object' || message === null) return false;
  const { kind, method, name, args } = message as Partial<PageCall>;
  return kind === 'request' && method === 'sdk' && typeof name === 'string' && Array.isArray(args);
}

/** The host's message after each change to the workbook, by anyone: `workbook.__changed()`. */
export const WORKBOOK_CHANGED = 'workbook-changed';

/**
 * In the frame, inside the bridge (`bridgeShim`'s `extra`, with its `call` and `onHost`): the SDK's
 * client, and the page's `workbook`, a global the page may shadow with one of its own (a page
 * written before may have one).
 */
export const PAGE_SDK = `
  ${clientSource.replaceAll('</script', '<\\/script')}
  window.workbook = globalThis.__usual.pageWorkbook(
    (name, args) => call({ method: 'sdk', name, args }),
    ${JSON.stringify(PAGE_WORKBOOK)},
  );
  {
    const own = window.workbook;
    onHost((msg) => { if (msg.kind === ${JSON.stringify(WORKBOOK_CHANGED)}) own.__changed(); });
  }
`;

/** What the page's workbook is, as of a call: the open workbook, and who is viewing it. */
export type PageSide = {
  workbook: Workbook;
  meta: Omit<WorkbookMeta, 'id'>;
};

/** The calls that read cells, and what of the handle they read. */
const READS = new Map<string, 'range' | 'table'>([
  ['range.values', 'range'],
  ['range.formulas', 'range'],
  ['range.text', 'range'],
  ['table.rows', 'table'],
  ['table.headers', 'table'],
]);

/**
 * Answers a page's `workbook`. `submit` makes a call's operations one change, or throws why not:
 * the app's, with its checks (`pageWrites.ts`'s `makeChange`).
 */
export class PageHost {
  readonly #host: ScriptHost;

  constructor(submit: (ops: Op[]) => void) {
    this.#host = new ScriptHost({
      mode: 'page',
      // A page's change is made by the app, as the person's: the host makes no envelope of its own.
      author: { id: 'page', name: 'Page' },
      now: () => Date.now(),
      newId: () => crypto.randomUUID(),
      submit: (_id, ops) => submit(ops),
    });
  }

  /**
   * One call, on the workbook as it is now (the editor changes it in place, but a file opened
   * again is another): its answer, and the range it read, for the Data pane.
   */
  call(side: PageSide, name: string, args: unknown[]): { value: unknown; read?: DataRange } {
    this.#host.attach({ id: PAGE_WORKBOOK, ...side.meta }, side.workbook);
    const value = this.#host.call(name, args);
    const what = READS.get(name);
    if (what === undefined) return { value };
    const ref = args[0] as { wb: string; sheet?: string; table?: string };
    const resolved = this.#host.resolve(what === 'table' ? { ...ref, part: 'range' } : ref);
    return { value, read: { sheet: resolved.sheet.id, range: resolved.range } };
  }
}
