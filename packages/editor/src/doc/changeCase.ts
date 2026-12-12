import type { CommentThread, Op } from '@usual-office/core/docs';

import type { Edit } from './edits.ts';
import {
  collapsed,
  type DocIndex,
  type DocSelection,
  type Place,
  runsIn,
  textOf,
} from './model.ts';

export const CASE_OPTIONS = [
  ['sentence', 'Sentence case.'],
  ['lower', 'lower case'],
  ['upper', 'UPPER CASE'],
  ['title', 'Capitalize Each Word'],
  ['toggle', 'tOGGLE cASE'],
] as const;

export type CaseChoice = (typeof CASE_OPTIONS)[number][0];

const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });

export function wordSelection(index: DocIndex, place: Place): DocSelection | undefined {
  const paragraph = index.paragraph(place.paragraph);
  if (!paragraph) return undefined;
  const words = WORDS.segment(textOf(paragraph));
  const word = words.containing(place.at);
  const selected = word?.isWordLike ? word : words.containing(place.at - 1);
  if (!selected?.isWordLike) return undefined;
  return {
    anchor: { ...place, at: selected.index },
    focus: { ...place, at: selected.index + selected.segment.length },
  };
}

function caseCharacters(text: string, how: CaseChoice): Map<number, string> {
  const edits = new Map<number, string>();
  const wordStarts = new Set<number>();
  if (how === 'title') {
    for (const word of WORDS.segment(text)) {
      if (word.isWordLike) wordStarts.add(word.index);
    }
  }
  let sentenceStart = true;
  let wordStart = false;
  let offset = 0;
  let lowerOffset = 0;
  const lowered = text.toLowerCase();
  for (const char of text) {
    const upper = char.toUpperCase();
    const lowerLength = char.toLowerCase().length;
    const lower = lowered.slice(lowerOffset, lowerOffset + lowerLength);
    lowerOffset += lowerLength;
    if (wordStarts.has(offset)) wordStart = true;
    let next = char;
    if (upper !== lower) {
      if (
        how === 'upper' ||
        (how === 'sentence' && sentenceStart) ||
        (how === 'title' && wordStart)
      )
        next = upper;
      else if (how === 'toggle' && char === lower) next = upper;
      else next = lower;
      sentenceStart = false;
      wordStart = false;
    } else if (/[.!?。！？\u2028]/u.test(char)) sentenceStart = true;
    if (next !== char) edits.set(offset, next);
    offset += char.length;
  }
  return edits;
}

export function changeCase(
  index: DocIndex,
  selected: DocSelection,
  how: CaseChoice | 'cycle',
  comments: readonly CommentThread[],
): Edit | undefined {
  const selection = collapsed(selected) ? wordSelection(index, selected.focus) : selected;
  if (!selection) return undefined;
  const pieces = index.pieces(selection);
  if (how === 'cycle') {
    const text = pieces
      .map(({ paragraph, from, to }) => textOf(paragraph).slice(from, to))
      .join('\n');
    const upper = text.toUpperCase();
    const lower = text.toLowerCase();
    if (upper === lower) return undefined;
    how = text === upper ? 'lower' : text === lower ? 'title' : 'upper';
  }

  const replacements: Op[][] = [];
  const offsets = new Map<string, [number, number][]>();
  for (const { paragraph, from, to } of pieces) {
    const chars = caseCharacters(textOf(paragraph).slice(from, to), how);
    const runs = runsIn(paragraph, from, to);
    const shifts: [number, number][] = [];
    for (const run of runs) {
      if (run.marks.object) continue;
      let offset = run.from;
      let changed = '';
      for (const char of run.text) {
        const next = chars.get(offset - from) ?? char;
        changed += next;
        offset += char.length;
        if (next.length !== char.length) shifts.push([offset, next.length - char.length]);
      }
      if (changed === run.text) continue;
      // Work backwards within each paragraph so every input offset is in the original text.
      replacements.push([
        { type: 'deleteText', paragraph: paragraph.id, from: run.from, to: run.to },
        {
          type: 'insertText',
          paragraph: paragraph.id,
          at: run.from,
          text: changed,
          marks: run.marks,
        },
      ]);
    }
    if (chars.size) offsets.set(paragraph.id, shifts);
  }
  if (!replacements.length) return undefined;
  const ops = replacements.toReversed().flat();
  const move = (place: Place): Place => {
    const shifts = offsets.get(place.paragraph);
    if (!shifts?.length) return place;
    const at = shifts.reduce((sum, [end, delta]) => sum + (end <= place.at ? delta : 0), place.at);
    return { ...place, at };
  };
  for (const { id, from, to, deleted } of comments) {
    if (from && to && (offsets.has(from.paragraph) || offsets.has(to.paragraph))) {
      ops.push({
        type: 'setCommentRange',
        thread: id,
        from: move(from),
        to: move(to),
        ...(deleted && { deleted }),
      });
    }
  }
  return {
    ops,
    selection: { ...selection, anchor: move(selection.anchor), focus: move(selection.focus) },
  };
}
