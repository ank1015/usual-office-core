// What a page changes in cells (decision 0024): `usual.setCell`, `setCells` and `clearRange`, and
// its `workbook`'s `setValues`, `clear` and `addRows` (decision 0027, `pageWorkbook.ts`). Each
// names a sheet's cells by their address (a page has none, decision 0026), is made only while
// the person viewing the page has just clicked or typed in it, and is one change, theirs
// (`makeChange`).

import {
  type DataRange,
  type Op,
  type Range,
  type SheetInfo,
  toA1,
  type Workbook,
} from '@usual-office/core';

import {
  type BridgeRequest,
  buildClearRangeOp,
  buildSetCellOp,
  buildSetCellsOps,
  MAX_WRITE_BATCH,
  resolveRangeAddress,
} from '../component/bridge.ts';
import { sheetPrefix } from '../ribbon/insert/reference.ts';

export const NOT_ACTING = 'A page changes cells only when someone clicks or types in it';
export const VIEW_ONLY = 'You can only view this file';
export const IN_EDIT_MODE = 'A page changes no cells in Edit mode';
export const TOO_FAST = 'A page changes cells at most 20 times a second';
/** How many changes a page may make in a second. */
export const WRITES_PER_SECOND = 20;

/** What a page asks for that changes cells. */
export type PageWrite = Extract<BridgeRequest, { method: 'setCell' | 'setCells' | 'clearRange' }>;
export type PageRequest = Extract<BridgeRequest, { kind: 'request' }>;

export function isWrite(request: PageRequest): request is PageWrite {
  return (
    request.method === 'setCell' || request.method === 'setCells' || request.method === 'clearRange'
  );
}

export type PageHost = { workbook: Workbook; sheets: SheetInfo[] };

/** The events by which a browser counts someone acting (its user activation). */
export const ACTIVATING = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend'];

/**
 * When the person last acted in the app itself, outside any page's frame (whose events the app
 * does not see). A click in the app gives the app the browser's user activation as a click in a
 * page does: a page opened by a click (on its tab, on Apply) must not take it for its own.
 */
let appActed = -Infinity;
if (typeof window !== 'undefined') {
  for (const type of ACTIVATING) {
    window.addEventListener(
      type,
      (e) => {
        if (e.isTrusted) appActed = performance.now();
      },
      true,
    );
  }
}

/** How long after a click or a key in a page it may change cells, as browsers' activation lasts. */
export const ACTING_MS = 5000;

/**
 * Whether the person viewing a page has just clicked or typed in it, and not in the app since:
 * the app has the browser's user activation (which a click or key in the page's frame gives it
 * too), the frame has the keyboard, and the frame said it was acted on (`frameActed`, when its
 * trusted events came) in the last `ACTING_MS`, after the app last was. A browser that cannot say
 * is taken as no.
 */
export function actingIn(frame: HTMLIFrameElement | null, frameActed: number): boolean {
  if (!('userActivation' in navigator) || !navigator.userActivation.isActive) return false;
  if (frame === null || document.activeElement !== frame) return false;
  return frameActed > appActed && performance.now() - frameActed <= ACTING_MS;
}

/** The cells an address names: of a sheet, which it must name (a page has no cells). */
export function namedRange(host: PageHost, address: string): DataRange {
  const bang = address.lastIndexOf('!');
  if (bang === -1) {
    throw new Error(`Name the sheet, as in Sheet1!${address}: a page has no cells`);
  }
  const raw = address.slice(0, bang).trim();
  const name = /^'(.*)'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  const tab = host.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (tab !== undefined && tab.kind !== 'sheet') {
    throw new Error(`${tab.name} is a page, which has no cells: name a sheet`);
  }
  return resolveRangeAddress({ ...host, sheet: '' }, address);
}

/** Why a page's change is refused now, if it is. */
export function refusal(now: {
  edit: boolean;
  viewOnly: boolean;
  /** Whether the person has just clicked or typed (the browser's user activation). */
  acting: boolean;
}): string | undefined {
  if (now.viewOnly) return VIEW_ONLY;
  if (now.edit) return IN_EDIT_MODE;
  if (!now.acting) return NOT_ACTING;
  return undefined;
}

/** What a page's change is made with, as it is asked for. */
export type Making = {
  edit: boolean;
  viewOnly: boolean;
  acting: boolean;
  /** Whether one more change fits the rate (`createRateLimiter`), counting it if it does. */
  allowed: () => boolean;
  /** The editor's `apply`: one change, the person's; false when the engine refused it. */
  apply: (ops: Op[]) => boolean;
};

/**
 * Makes a page's change, if it may be made now: else throws why not, and nothing changes. Gives
 * the cells it changed. `change` is asked for its operations only once the change may be made.
 */
export function makeChange(
  now: Making,
  change: () => { ops: Op[]; changed: DataRange[] },
): DataRange[] {
  const why = refusal(now);
  if (why !== undefined) throw new Error(why);
  if (!now.allowed()) throw new Error(TOO_FAST);
  const { ops, changed } = change();
  // Refused, the engine's reason is shown under the sheet, as a typed change's is.
  if (!now.apply(ops)) throw new Error('The workbook refused the change');
  return changed;
}

const cellsOf = (r: Range) => (r.endRow - r.startRow + 1) * (r.endCol - r.startCol + 1);

/**
 * The cells a page's `workbook` change changes (the operations the SDK made of it): the cells it
 * types into, as one rectangle per sheet when they fill one, and the ones it clears. At most
 * `MAX_WRITE_BATCH` cells: more is refused, as `usual.setCells` refuses them.
 */
export function changedBy(ops: readonly Op[]): DataRange[] {
  const typed = new Map<string, Range[]>();
  const cleared: DataRange[] = [];
  for (const op of ops) {
    if (op.type === 'setCell') {
      const one = { startRow: op.row, startCol: op.col, endRow: op.row, endCol: op.col };
      const cells = typed.get(op.sheet) ?? [];
      cells.push(one);
      typed.set(op.sheet, cells);
    } else if (op.type === 'clearSelection' || op.type === 'clearCells') {
      for (const range of op.ranges) cleared.push({ sheet: op.sheet, range });
    }
  }
  // Cells typed: a clear is one operation however large its range (`clear()` of a column).
  const count = [...typed.values()].reduce((n, cells) => n + cells.length, 0);
  if (count > MAX_WRITE_BATCH) {
    throw new Error(`At most ${MAX_WRITE_BATCH} cells can be changed at once; this is ${count}`);
  }
  const changed: DataRange[] = [];
  for (const [sheet, cells] of typed) {
    const box = cells.reduce((a, c) => ({
      startRow: Math.min(a.startRow, c.startRow),
      startCol: Math.min(a.startCol, c.startCol),
      endRow: Math.max(a.endRow, c.endRow),
      endCol: Math.max(a.endCol, c.endCol),
    }));
    const unique = new Set(cells.map((c) => `${c.startRow}:${c.startCol}`)).size;
    if (unique === cellsOf(box)) changed.push({ sheet, range: box });
    else changed.push(...cells.map((range) => ({ sheet, range })));
  }
  return [...changed, ...cleared];
}

/** The operations of a page's change, as one change, and the cells it changes. */
export function writeOps(host: PageHost, request: PageWrite): { ops: Op[]; changed: DataRange[] } {
  // Every address is checked as a page's, then made an operation as a component's is.
  const on = { ...host, sheet: '' };
  switch (request.method) {
    case 'setCell': {
      const changed = namedRange(host, request.address);
      return { ops: [buildSetCellOp(on, request.address, request.input)], changed: [changed] };
    }
    case 'setCells': {
      if (request.edits.length > MAX_WRITE_BATCH) {
        throw new Error(`At most ${MAX_WRITE_BATCH} cells can be written in one batch`);
      }
      const changed = request.edits.map((e) => namedRange(host, e.cell));
      return { ops: buildSetCellsOps(on, request.edits), changed };
    }
    case 'clearRange': {
      const changed = namedRange(host, request.address);
      return { ops: [buildClearRangeOp(on, request.address)], changed: [changed] };
    }
  }
}

/** A range as a page names it: `Sheet1!B2:C9`, the sheet's name quoted when it needs to be. */
export function rangeText(sheets: readonly SheetInfo[], source: DataRange): string {
  const { range } = source;
  const name = sheets.find((s) => s.id === source.sheet)?.name;
  const one = range.startRow === range.endRow && range.startCol === range.endCol;
  const cells = one
    ? toA1(range.startRow, range.startCol)
    : `${toA1(range.startRow, range.startCol)}:${toA1(range.endRow, range.endCol)}`;
  return name === undefined ? `#REF!${cells}` : `${sheetPrefix(name)}!${cells}`;
}
