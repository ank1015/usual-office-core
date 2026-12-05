// Sandboxed iframe document builder and MessageChannel bridge helpers for Sheet Components.
//
// Each component runs in `<iframe sandbox="allow-scripts">` (opaque null origin, no access to
// IndexedDB, localStorage, cookies, or parent DOM) with a strict offline CSP (`default-src 'none'`)
// and talks to the workbook exclusively over a private transferred MessagePort.

import {
  type CellView,
  type Component,
  type DataRange,
  type Op,
  type Range,
  type SheetInfo,
  toA1,
  type Value,
  type Workbook,
} from '@usual-office/core';

import { parseReference } from '../ribbon/insert/reference.ts';

export { dataUrlForImage } from '../../image.ts';

export const COMPONENT_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:;";

/** Maximum cell edits accepted in a single write batch from a component. */
export const MAX_WRITE_BATCH = 500;
/** Maximum cells returned by a single range read from a component. */
export const MAX_READ_CELLS = 10_000;

export type CellSnapshot = {
  row: number;
  col: number;
  address: string;
  input: string;
  display: string;
  value: Value;
};

export type ComponentMeta = {
  id: string;
  title: string;
  sheet: string;
  range: Range;
  width: number;
  height: number;
};

export type BridgeRequest =
  | { kind: 'request'; id: number; method: 'getCell'; address: string }
  | { kind: 'request'; id: number; method: 'getRange'; address: string }
  | { kind: 'request'; id: number; method: 'setCell'; address: string; input: string }
  | {
      kind: 'request';
      id: number;
      method: 'setCells';
      edits: Array<{ cell: string; input: string }>;
    }
  | { kind: 'request'; id: number; method: 'clearRange'; address: string }
  | { kind: 'blur' }
  | { kind: 'error'; message: string };

export type HostMessage =
  | { kind: 'response'; id: number; ok: true; value: unknown }
  | { kind: 'response'; id: number; ok: false; error: string }
  | { kind: 'change'; version: number }
  | { kind: 'meta'; meta: ComponentMeta };

export function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Wraps a component's HTML fragment in a sandboxed HTML5 document with a strict offline CSP
 * and the `window.usual` async bridge shim.
 */
export function buildSrcDoc(
  component: Pick<Component, 'id' | 'title' | 'html'>,
  meta?: ComponentMeta,
): string {
  const initialMeta = escapeJsonForScript(
    meta ?? {
      id: component.id,
      title: component.title,
      sheet: '',
      range: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
      width: 0,
      height: 0,
    },
  );
  const title = escapeHtmlAttr(component.title);
  const shim = bridgeShim(initialMeta);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${COMPONENT_CSP}">
<title>${title}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
    font-size: 13px;
    color: #242424;
    background: #ffffff;
    overflow: auto;
  }
</style>
<script>${shim}</script>
</head>
<body>${component.html}</body>
</html>`;
}

/**
 * The script that gives a sandboxed frame `window.usual`, its bridge to the workbook over the
 * port the host transfers to it (`usual:init`). `initialMeta` is JSON for `usual.meta`, a
 * component's (a page has none, decision 0026); `extra` runs inside it, after it, with
 * `post(message)` to the host and `onHost(fn)` for the host's other messages.
 */
export function bridgeShim(initialMeta: string | undefined, extra = ''): string {
  return `(function(){
  // What the host sends that is not the bridge's own: for \`extra\`, with \`post\`.
  const fromHost = new Set();
  const onHost = (fn) => fromHost.add(fn);
  let port = null;
  let nextId = 1;
  const pending = new Map();
  const queue = [];
  const listeners = new Set();
  let lastChange = null;
  let currentMeta = ${initialMeta ?? 'null'};

  function post(msg) {
    if (port) port.postMessage(msg);
    else queue.push(msg);
  }

  function call(payload) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      post(Object.assign({ kind: 'request', id }, payload));
    });
  }

  window.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'usual:init' || !event.ports || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = (e) => {
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.kind === 'response') {
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.ok) entry.resolve(msg.value);
        else entry.reject(new Error(msg.error || 'Operation failed'));
      } else if (msg.kind === 'change') {
        lastChange = { version: msg.version };
        for (const fn of listeners) {
          try { fn(lastChange); } catch (err) { reportError(err); }
        }
      } else if (msg.kind === 'meta') {
        currentMeta = msg.meta;
      } else {
        for (const fn of fromHost) {
          try { fn(msg); } catch (err) { reportError(err); }
        }
      }
    };
    while (queue.length > 0) port.postMessage(queue.shift());
  });

  function reportError(err) {
    const message = err && err.message ? String(err.message) : String(err || 'Unknown error');
    post({ kind: 'error', message });
  }

  window.addEventListener('error', (e) => {
    reportError(e.error || e.message || 'Script error');
  });
  window.addEventListener('unhandledrejection', (e) => {
    reportError(e.reason || 'Unhandled promise rejection');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      post({ kind: 'blur' });
    }
  });

  const api = {
    ${initialMeta === undefined ? '' : 'get meta() { return currentMeta; },'}
    getCell(address) { return call({ method: 'getCell', address: String(address) }); },
    getRange(address) { return call({ method: 'getRange', address: String(address) }); },
    setCell(address, input) {
      return call({ method: 'setCell', address: String(address), input: String(input) });
    },
    setCells(edits) {
      if (!Array.isArray(edits)) return Promise.reject(new Error('edits must be an array'));
      return call({
        method: 'setCells',
        // A page names its cells \`address\` (decision 0024); a component, \`cell\`.
        edits: edits.map((item) => ({
          cell: String(item.address !== undefined ? item.address : item.cell),
          input: String(item.input),
        })),
      });
    },
    clearRange(address) { return call({ method: 'clearRange', address: String(address) }); },
    onChange(fn) {
      if (typeof fn !== 'function') throw new TypeError('onChange expects a function');
      listeners.add(fn);
      if (lastChange !== null) {
        queueMicrotask(() => {
          if (listeners.has(fn) && lastChange !== null) {
            try { fn(lastChange); } catch (err) { reportError(err); }
          }
        });
      }
      return () => { listeners.delete(fn); };
    },
    reportError,
  };
  Object.defineProperty(window, 'usual', { value: Object.freeze(api), writable: false });
  ${extra}
})();`;
}

type WorkbookHost = {
  workbook: Workbook;
  sheet: string;
  sheets: SheetInfo[];
};

const EMPTY_VALUE: Value = { type: 'empty' };

function indexSheetCells(workbook: Workbook, sheet: string): Map<string, CellView> {
  const map = new Map<string, CellView>();
  for (const cell of workbook.cells(sheet)) {
    map.set(`${cell.row}:${cell.col}`, cell);
  }
  return map;
}

function cellSnapshot(cells: Map<string, CellView>, row: number, col: number): CellSnapshot {
  const found = cells.get(`${row}:${col}`);
  return {
    row,
    col,
    address: toA1(row, col),
    input: found?.input ?? '',
    display: found?.display ?? '',
    value: found?.value ?? EMPTY_VALUE,
  };
}

export function readDataRange(workbook: Workbook, data: DataRange): CellSnapshot[][] {
  const { range } = data;
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  if (rows * cols > MAX_READ_CELLS) {
    throw new Error(`Range exceeds the ${MAX_READ_CELLS}-cell read limit`);
  }
  const indexed = indexSheetCells(workbook, data.sheet);
  const out: CellSnapshot[][] = [];
  for (let r = range.startRow; r <= range.endRow; r++) {
    const line: CellSnapshot[] = [];
    for (let c = range.startCol; c <= range.endCol; c++) {
      line.push(cellSnapshot(indexed, r, c));
    }
    out.push(line);
  }
  return out;
}

export function resolveRangeAddress(host: WorkbookHost, address: string): DataRange {
  const parsed = parseReference(host, address);
  if (parsed === undefined) {
    throw new Error(`Invalid cell or range reference: "${address}"`);
  }
  return parsed;
}

export function resolveCellAddress(
  host: WorkbookHost,
  address: string,
): { sheet: string; row: number; col: number } {
  const { sheet, range } = resolveRangeAddress(host, address);
  if (range.startRow !== range.endRow || range.startCol !== range.endCol) {
    throw new Error(`Expected a single cell address, got "${address}"`);
  }
  return { sheet, row: range.startRow, col: range.startCol };
}

export function readCellByAddress(
  host: WorkbookHost,
  address: string,
): {
  snapshot: CellSnapshot;
  source: DataRange;
} {
  const target = resolveCellAddress(host, address);
  const source: DataRange = {
    sheet: target.sheet,
    range: {
      startRow: target.row,
      startCol: target.col,
      endRow: target.row,
      endCol: target.col,
    },
  };
  const grid = readDataRange(host.workbook, source);
  const first = grid[0]?.[0];
  if (first === undefined) throw new Error(`Could not read cell "${address}"`);
  return { snapshot: first, source };
}

export function buildSetCellOp(host: WorkbookHost, address: string, input: string): Op {
  const target = resolveCellAddress(host, address);
  return {
    type: 'setCell',
    sheet: target.sheet,
    row: target.row,
    col: target.col,
    input,
  };
}

export function buildSetCellsOps(
  host: WorkbookHost,
  edits: Array<{ cell: string; input: string }>,
): Op[] {
  if (edits.length > MAX_WRITE_BATCH) {
    throw new Error(`At most ${MAX_WRITE_BATCH} cells can be written in one batch`);
  }
  return edits.map((edit) => buildSetCellOp(host, edit.cell, edit.input));
}

export function buildClearRangeOp(host: WorkbookHost, address: string): Op {
  const target = resolveRangeAddress(host, address);
  return {
    type: 'clearCells',
    sheet: target.sheet,
    ranges: [target.range],
  };
}

/** Sliding-window rate limiter to keep runaway scripts from flooding undo history. */
export function createRateLimiter(maxPerWindow = 20, windowMs = 1000) {
  const timestamps: number[] = [];
  return (now = Date.now()): boolean => {
    const cutoff = now - windowMs;
    while (timestamps.length > 0 && (timestamps[0] ?? 0) <= cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= maxPerWindow) return false;
    timestamps.push(now);
    return true;
  };
}
