// Document carets follow the engine's insertion-point rules (DOCS-MODEL-007).
import type { Op } from '@usual-office/core';
import { readingOrder } from './table/grid.ts';

import { type DocIndex, type DocSelection, type Place, samePlace, textOf } from './model.ts';

type Move = (place: Place) => Place;

/** A rewrite deletes and then inserts the differing middle, comparing whole code points
 * as the engine does. The caret stays before text inserted at its exact position. */
function rewritten(at: number, before: string, after: string): number {
  if (before === after) return at;
  const old = [...before];
  const next = [...after];
  let prefix = 0;
  while (prefix < old.length && old[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (
    old.length - suffix > prefix &&
    next.length - suffix > prefix &&
    old[old.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix++;
  const start = old.slice(0, prefix).join('').length;
  const end = before.length - old.slice(old.length - suffix).join('').length;
  if (at <= start) return at;
  return at <= end ? start : at + after.length - before.length;
}

/** Move both ends through each operation on the document left by the preceding ones. */
export function moveSelection(
  index: DocIndex,
  sheet: string,
  selection: DocSelection,
  ops: readonly Op[],
): DocSelection {
  let { anchor, focus } = selection;
  const move = (one: Move) => {
    const collapsed = samePlace(anchor, focus);
    anchor = one(anchor);
    focus = collapsed ? anchor : one(focus);
  };
  // Text-only edits (including Replace All) need no copy of the paragraphs.
  const structural = ops.some(
    (op) =>
      'sheet' in op &&
      op.sheet === sheet &&
      [
        'setDoc',
        'setDocPart',
        'splitParagraph',
        'joinParagraphs',
        'insertParagraphs',
        'removeParagraphs',
      ].includes(op.type),
  );
  let order = structural ? index.paragraphs.map((p) => p.id) : [];
  let texts = new Map(structural ? index.paragraphs.map((p) => [p.id, textOf(p)] as const) : []);
  for (const op of ops) {
    if (!('sheet' in op) || op.sheet !== sheet) continue;
    switch (op.type) {
      case 'insertNote':
      case 'insertText': {
        const inserted = op.type === 'insertNote' ? '\uFFFC' : op.text;
        const old = texts.get(op.paragraph);
        if (old !== undefined)
          texts.set(op.paragraph, old.slice(0, op.at) + inserted + old.slice(op.at));
        move((p) =>
          p.paragraph === op.paragraph && p.at > op.at ? { ...p, at: p.at + inserted.length } : p,
        );
        break;
      }
      case 'deleteText': {
        const old = texts.get(op.paragraph);
        if (old !== undefined) texts.set(op.paragraph, old.slice(0, op.from) + old.slice(op.to));
        move((p) =>
          p.paragraph === op.paragraph && p.at > op.from
            ? { ...p, at: Math.max(op.from, p.at - (op.to - op.from)) }
            : p,
        );
        break;
      }
      case 'splitParagraph': {
        if (!texts.has(op.paragraph)) break;
        const text = texts.get(op.paragraph) ?? '';
        texts.set(op.id, text.slice(op.at));
        texts.set(op.paragraph, text.slice(0, op.at));
        order.splice(order.indexOf(op.paragraph) + 1, 0, op.id);
        move((p) =>
          p.paragraph === op.paragraph && p.at >= op.at
            ? { paragraph: op.id, at: p.at - op.at }
            : p,
        );
        break;
      }
      case 'joinParagraphs': {
        const i = order.indexOf(op.paragraph) + 1;
        if (i === 0) break;
        const next = order[i];
        if (next === undefined) break;
        const first = texts.get(op.paragraph) ?? '';
        texts.set(op.paragraph, first + (texts.get(next) ?? ''));
        texts.delete(next);
        order.splice(i, 1);
        move((p) =>
          p.paragraph === next ? { paragraph: op.paragraph, at: first.length + p.at } : p,
        );
        break;
      }
      case 'insertParagraphs': {
        const paragraphs = readingOrder(op.paragraphs);
        const after = typeof op.after === 'string' ? op.after : undefined;
        const container = typeof op.after === 'object' ? op.after?.in : op.in;
        if (after === undefined ? container !== index.container : !order.includes(after)) break;
        order.splice(
          after === undefined ? 0 : order.indexOf(after) + 1,
          0,
          ...paragraphs.map((p) => p.id),
        );
        for (const p of paragraphs) texts.set(p.id, textOf(p));
        break;
      }
      case 'removeParagraphs': {
        const gone = new Set(op.paragraphs);
        move((p) => {
          if (!gone.has(p.paragraph)) return p;
          const i = order.indexOf(p.paragraph);
          const after = order.slice(i + 1).find((id) => !gone.has(id));
          if (after !== undefined) return { paragraph: after, at: 0 };
          const before = order.slice(0, i).findLast((id) => !gone.has(id)) ?? '';
          return { paragraph: before, at: texts.get(before)?.length ?? 0 };
        });
        order = order.filter((id) => !gone.has(id));
        for (const id of gone) texts.delete(id);
        break;
      }
      case 'setDocPart':
      case 'setDoc': {
        if ((op.type === 'setDocPart' ? op.part : undefined) !== index.container) break;
        const paragraphs = readingOrder('blocks' in op ? op.blocks : op.paragraphs);
        const next = new Map(paragraphs.map((p) => [p.id, textOf(p)]));
        move((p) => {
          const text = next.get(p.paragraph);
          return text === undefined
            ? { paragraph: paragraphs[0]?.id ?? '', at: 0 }
            : { ...p, at: rewritten(p.at, texts.get(p.paragraph) ?? '', text) };
        });
        order = [...next.keys()];
        texts = next;
        break;
      }
    }
  }
  return { anchor, focus };
}

export function movePlace(index: DocIndex, sheet: string, place: Place, ops: readonly Op[]): Place {
  return moveSelection(index, sheet, { anchor: place, focus: place }, ops).focus;
}
