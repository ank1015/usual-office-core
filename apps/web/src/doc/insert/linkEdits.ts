import type { Marks, Op, Paragraph } from '@usual-office/core';

import { type Edit, typeText } from '../edits.ts';
import {
  type DocIndex,
  type DocSelection,
  caretAt,
  collapsed,
  lengthOf,
  marksAt,
  runsIn,
  textOf,
} from '../model.ts';
import { typedAddress } from './linkAddress.ts';

type LinkRange = { from: number; to: number; address: string };

function linkAt(paragraph: Paragraph, at: number): LinkRange | undefined {
  const ranges: LinkRange[] = [];
  let from = 0;
  for (const run of paragraph.runs ?? []) {
    const to = from + run.text.length;
    const last = ranges.at(-1);
    if (run.link !== undefined) {
      if (last?.address === run.link && last.to === from) last.to = to;
      else ranges.push({ from, to, address: run.link });
    }
    from = to;
  }
  return (
    ranges.find((link) => link.from <= at && at < link.to) ?? ranges.find((link) => link.to === at)
  );
}

export function linkTarget(index: DocIndex, selection: DocSelection) {
  const { start, end } = index.ordered(selection);
  const paragraph = index.paragraph(start.paragraph);
  const existing =
    paragraph !== undefined && start.paragraph === end.paragraph
      ? linkAt(paragraph, start.at)
      : undefined;
  if (existing !== undefined && end.at <= existing.to && paragraph !== undefined) {
    const { from, to, address } = existing;
    return {
      address,
      text: textOf(paragraph).slice(from, to),
      selection: {
        anchor: { paragraph: paragraph.id, at: from },
        focus: { paragraph: paragraph.id, at: to },
      },
    };
  }
  const text = index
    .pieces(selection)
    .map((piece) => textOf(piece.paragraph).slice(piece.from, piece.to))
    .join('\n');
  return { address: undefined, text, selection };
}

export function changeLink(
  index: DocIndex,
  sheet: string,
  target: ReturnType<typeof linkTarget>,
  text: string,
  address: string | null,
): Edit | undefined {
  if (address !== null && text !== target.text) {
    const start = index.ordered(target.selection).start;
    const paragraph = index.paragraph(start.paragraph);
    if (paragraph === undefined) return undefined;
    return typeText(index, sheet, target.selection, text, {
      ...marksAt(paragraph, start.at),
      link: address,
    });
  }
  const ops: Op[] = index.pieces(target.selection).flatMap(({ paragraph, from, to }) =>
    from < to
      ? [
          {
            type: 'formatText',
            sheet,
            paragraph: paragraph.id,
            from,
            to,
            marks: { link: address },
          },
        ]
      : [],
  );
  return { ops, selection: caretAt(index.ordered(target.selection).end) };
}

/** At a link's end, text typed next goes outside it. Within the link it keeps the mark. */
export function marksForTyping(paragraph: Paragraph, at: number, chosen: Marks): Marks {
  if (chosen.link === undefined) return chosen;
  const link = linkAt(paragraph, at);
  if (link?.address === chosen.link && at < link.to) return chosen;
  const { link: _, ...marks } = chosen;
  return marks;
}

/** The space and the new link mark go into the same typing change. */
export function addTypedLink(
  edit: Edit,
  paragraph: Paragraph,
  sheet: string,
  selection: DocSelection,
  text: string,
) {
  if (!collapsed(selection) || !text.endsWith(' ')) return;
  const { at } = selection.focus;
  const beforeSpace = textOf(paragraph).slice(0, at) + text.slice(0, -1);
  const word = /[^\s\uFFFC]+$/u.exec(beforeSpace);
  if (word === null) return;
  const from = word.index;
  if (runsIn(paragraph, from, Math.min(at, lengthOf(paragraph))).some((run) => run.marks.link))
    return;
  const link = typedAddress(word[0]);
  if (link !== undefined) {
    edit.ops.push({
      type: 'formatText',
      sheet,
      paragraph: paragraph.id,
      from,
      to: beforeSpace.length,
      marks: { link },
    });
  }
}
