// Where each one is in a workbook (presence, packages/core/src/protocol.ts): what a room takes
// from a device, how it keeps a connection's latest with the connection, and its limits.
// Presence is never a change: nothing of it is in the file, its history or undo.

import {
  isValidObjectId,
  bodyParagraphs,
  type Op,
  type Paragraph,
  type Range,
  type Touched,
} from '@usual-office/core';
import type { Presence, TextPlace } from '@usual-office/core/protocol';

/** A sheet's rows and columns, as the engine bounds them. */
const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

/** The most ranges of a selection a room passes on; a selection of more is refused. */
export const MAX_PRESENCE_RANGES = 50;
/** The longest sheet ID taken (the app's are UUIDs). */
const MAX_SHEET_ID = 100;
/** Past the longest text a paragraph could have in a file the server takes. */
const MAX_TEXT_OFFSET = 1 << 30;
/**
 * Presence messages per second per connection, kept up, past which they are dropped (the
 * connection stays open). The app sends its pointer at most ten times a second.
 */
export const PRESENCE_PER_SECOND = 20;
export const PRESENCE_BURST = 20;
/** An agent with no tool call for this long is gone (`peer_left`). */
export const AGENT_IDLE_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIndex(n: unknown, below: number): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < below;
}

function isFraction(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
}

function cellOf(value: unknown): { row: number; col: number } | undefined {
  if (!isRecord(value) || !isIndex(value['row'], MAX_ROWS) || !isIndex(value['col'], MAX_COLS)) {
    return undefined;
  }
  return { row: value['row'], col: value['col'] };
}

/** A range, its corners in order, or undefined when it is not one of a sheet's. */
function rangeOf(value: unknown): Range | undefined {
  if (!isRecord(value)) return undefined;
  const { startRow, startCol, endRow, endCol } = value;
  if (
    !isIndex(startRow, MAX_ROWS) ||
    !isIndex(endRow, MAX_ROWS) ||
    !isIndex(startCol, MAX_COLS) ||
    !isIndex(endCol, MAX_COLS)
  ) {
    return undefined;
  }
  return {
    startRow: Math.min(startRow, endRow),
    startCol: Math.min(startCol, endCol),
    endRow: Math.max(startRow, endRow),
    endCol: Math.max(startCol, endCol),
  };
}

/** A place in a document's text, or undefined when it is not one. */
function textPlaceOf(value: unknown): TextPlace | undefined {
  if (!isRecord(value)) return undefined;
  const { paragraph, at } = value;
  if (typeof paragraph !== 'string' || !isValidObjectId(paragraph) || !isIndex(at, MAX_TEXT_OFFSET))
    return undefined;
  return { paragraph, at };
}

/**
 * A presence as the protocol has it, rebuilt from only its own fields (nothing else is passed
 * on); `null` for nowhere; undefined when it is not one.
 */
export function presenceOf(value: unknown): Presence | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { sheet, ranges, pointer, element, text } = value;
  if (typeof sheet !== 'string' || sheet.length === 0 || sheet.length > MAX_SHEET_ID) {
    return undefined;
  }
  if (!Array.isArray(ranges) || ranges.length === 0 || ranges.length > MAX_PRESENCE_RANGES) {
    return undefined;
  }
  const clean: Range[] = [];
  for (const range of ranges) {
    const one = rangeOf(range);
    if (one === undefined) return undefined;
    clean.push(one);
  }
  const active = cellOf(value['active']);
  if (active === undefined) return undefined;
  const presence: Presence = { sheet, ranges: clean, active };
  if (pointer !== undefined) {
    const cell = cellOf(pointer);
    if (cell === undefined || !isRecord(pointer)) return undefined;
    const { x, y } = pointer;
    if (!isFraction(x) || !isFraction(y)) return undefined;
    presence.pointer = { ...cell, x, y };
  }
  if (element !== undefined) {
    // An element's ID, as a page gives them (decision 0022).
    if (typeof element !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(element)) return undefined;
    presence.element = element;
  }
  if (text !== undefined) {
    if (!isRecord(text)) return undefined;
    const anchor = textPlaceOf(text['anchor']);
    const focus = textPlaceOf(text['focus']);
    if (anchor === undefined || focus === undefined) return undefined;
    presence.text = { anchor, focus };
  }
  return presence;
}

/**
 * A presence as a connection keeps it (its WebSocket attachment, at most 2 KB with who it
 * is): the ranges' corners in one list of numbers, which serializes far smaller than objects.
 */
export type KeptPresence = {
  s: string;
  /** Each range's startRow, startCol, endRow, endCol, one after another. */
  r: number[];
  a: [number, number];
  p?: [number, number, number, number];
  /** The element selected, on a page. */
  e?: string;
  /** In a document, the selection: its anchor's paragraph and offset, then its focus's. */
  t?: [string, number, string, number];
};

export function keepPresence(presence: Presence): KeptPresence {
  const kept: KeptPresence = {
    s: presence.sheet,
    r: presence.ranges.flatMap((r) => [r.startRow, r.startCol, r.endRow, r.endCol]),
    a: [presence.active.row, presence.active.col],
  };
  const { pointer } = presence;
  if (pointer !== undefined) kept.p = [pointer.row, pointer.col, pointer.x, pointer.y];
  if (presence.element !== undefined) kept.e = presence.element;
  const { text } = presence;
  if (text !== undefined) {
    kept.t = [text.anchor.paragraph, text.anchor.at, text.focus.paragraph, text.focus.at];
  }
  return kept;
}

export function keptPresence({ s, r, a, p, e, t }: KeptPresence): Presence {
  const ranges: Range[] = [];
  for (let i = 0; i + 3 < r.length; i += 4) {
    ranges.push({
      startRow: r[i] ?? 0,
      startCol: r[i + 1] ?? 0,
      endRow: r[i + 2] ?? 0,
      endCol: r[i + 3] ?? 0,
    });
  }
  const presence: Presence = { sheet: s, ranges, active: { row: a[0], col: a[1] } };
  if (p !== undefined) presence.pointer = { row: p[0], col: p[1], x: p[2], y: p[3] };
  if (e !== undefined) presence.element = e;
  if (t !== undefined) {
    presence.text = { anchor: { paragraph: t[0], at: t[1] }, focus: { paragraph: t[2], at: t[3] } };
  }
  return presence;
}

/**
 * Where a change was made, as an agent's cursor shows it: its last write, with the
 * ranges it touched there (at most MAX_PRESENCE_RANGES), the active cell at the
 * last one's top-left; A1 when it touched a sheet but no cells (its settings, a sheet added).
 */
export function presenceOfTouched(
  touched: Touched[],
  lastWrite: Touched | undefined,
): Presence | undefined {
  const target = lastWrite ?? touched.find((t) => t.range !== undefined) ?? touched[0];
  if (target === undefined) return undefined;
  const ranges = touched
    .filter((t) => t.sheet === target.sheet)
    .flatMap((t) => (t.range === undefined ? [] : [t.range]))
    .slice(0, MAX_PRESENCE_RANGES);
  if (ranges.length === 0)
    ranges.push(target.range ?? { startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
  const last = ranges.at(-1) ?? { startRow: 0, startCol: 0 };
  return { sheet: target.sheet, ranges, active: { row: last.startRow, col: last.startCol } };
}

const textLength = (p: Paragraph | undefined) =>
  (p?.runs ?? []).reduce((length, run) => length + run.text.length, 0);

/**
 * Where a change to a document leaves its author's caret, as an agent's is shown (AGENTS-DOCS-010):
 * where its last operation on the document wrote (after text typed, at text taken out, around
 * text formatted, at the end of a paragraph set or put in), in the document as the change left
 * it. Undefined when no operation of the change names a paragraph still there.
 */
export function textOfOps(
  ops: readonly Op[],
  sheet: string,
  paragraphs: readonly Paragraph[],
): Presence['text'] {
  const byId = new Map(paragraphs.map((p) => [p.id, p]));
  const at = (paragraph: string, offset?: number): TextPlace | undefined => {
    const p = byId.get(paragraph);
    if (p === undefined) return undefined;
    const length = textLength(p);
    return { paragraph, at: Math.min(offset ?? length, length) };
  };
  for (const op of ops.toReversed()) {
    if (!('sheet' in op) || op.sheet !== sheet) continue;
    let anchor: TextPlace | undefined;
    let focus: TextPlace | undefined;
    switch (op.type) {
      case 'insertText':
        focus = at(op.paragraph, op.at + op.text.length);
        break;
      case 'deleteText':
        focus = at(op.paragraph, op.from);
        break;
      case 'formatText':
        anchor = at(op.paragraph, op.from);
        focus = at(op.paragraph, op.to);
        break;
      case 'splitParagraph':
        focus = at(op.id, 0);
        break;
      case 'joinParagraphs':
      case 'setParagraph':
        focus = at(op.paragraph);
        break;
      case 'insertParagraphs':
      case 'setDoc': {
        const last = bodyParagraphs('blocks' in op ? op.blocks : op.paragraphs).at(-1);
        focus = last === undefined ? undefined : at(last.id);
        break;
      }
      default:
        continue;
    }
    if (focus !== undefined) return { anchor: anchor ?? focus, focus };
  }
  return undefined;
}
