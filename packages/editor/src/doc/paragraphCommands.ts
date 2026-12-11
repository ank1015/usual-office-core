import type {
  DocBorder,
  ListNumbering,
  Op,
  Paragraph,
  ParagraphChanges,
  TabStop,
} from '@usual-office/core/docs';
import { blockInsertion } from './table/blocks.ts';
import { currentDocState, type DocState } from './docState.ts';
import { listDefinition, type ListPreset } from './lists.ts';
import { textLocked } from './review/actions.ts';

export function paragraphTarget(docState: DocState = currentDocState()) {
  const { finder, mode } = docState.view();
  const index = finder?.current(),
    selection = finder?.selection();
  if (!index || !selection || !finder || textLocked(mode)) return;
  const { start, end } = index.ordered(selection);
  const paragraphs = index.between(start, end);
  const first = paragraphs[0];
  if (!first) return;
  return {
    index,
    selection,
    paragraphs,
    first,
    perform: (ops: Op[], repeat?: () => void) => finder.perform({ selection, ops }, repeat),
  };
}
export function formatParagraphs(
  settings: ParagraphChanges | ((p: Paragraph) => ParagraphChanges),
  extra: Op[] = [],
) {
  const target = paragraphTarget();
  if (!target) return;
  target.perform(
    [
      ...extra,
      ...target.paragraphs.map((p): Op => ({
        type: 'setParagraph',
        paragraph: p.id,
        settings: typeof settings === 'function' ? settings(p) : settings,
      })),
    ],
    extra.length ? undefined : () => formatParagraphs(settings),
  );
}

export function withStop(stops: TabStop[], stop: TabStop) {
  return [...stops.filter((s) => s.position !== stop.position), stop].toSorted(
    (a, b) => a.position - b.position,
  );
}

export function applyPreset(preset: ListPreset) {
  const numbering = listDefinition(crypto.randomUUID(), preset);
  formatParagraphs((p) => {
    const level = numbering.levels[p.list?.level ?? 0];
    if (!level) return {};
    return {
      numbering,
      list: level.list,
      indentLeft: null,
      indentFirst: null,
    };
  });
}

// Give a legacy contiguous list a Word instance when continuing it across prose.
export function numberingValue(value: number | 'continue') {
  const target = paragraphTarget();
  if (!target || target.first.list?.kind !== 'number') return;
  const { index, first } = target;
  const at = index.indexOf(first.id);
  const ps = index.paragraphs;
  const depth = target.first.list.level;
  const ops: Op[] = [];
  const assign = (p: Paragraph, numbering: ListNumbering) => {
    const list = numbering.levels.find((l) => l.list.level === p.list?.level)?.list ?? p.list;
    if (list) ops.push({ type: 'setParagraph', paragraph: p.id, settings: { numbering, list } });
  };
  let def: ListNumbering;
  if (value === 'continue') {
    const previous = ps.slice(0, at).findLastIndex((p) => p.list?.kind === 'number');
    const item = ps[previous];
    if (!item?.list) return;
    def = item.numbering ?? listDefinition(crypto.randomUUID(), 'alternating', item.list);
    if (!item.numbering) {
      let begin = previous;
      while (begin > 0 && ps[begin - 1]?.list && !ps[begin - 1]?.numbering) begin--;
      for (const p of ps.slice(begin, previous + 1)) assign(p, def);
    }
  } else {
    const old = first.numbering ?? listDefinition('', 'alternating', first.list);
    def = {
      id: crypto.randomUUID(),
      levels: old.levels.map((l) => {
        if (l.list.level === depth) return { ...l, startOverride: value };
        const ancestor = first.numbering?.values?.[l.list.level];
        return l.list.level < depth && ancestor !== undefined
          ? { ...l, startOverride: ancestor }
          : l;
      }),
    };
  }
  for (const p of ps.slice(at)) {
    if (first.numbering) {
      if (p.numbering?.id !== first.numbering.id) continue;
    } else if (!p.list || p.numbering) break;
    if (p.list && p.list.level < depth) break;
    assign(p, def);
  }
  target.perform(ops);
}

export const BORDER_OPTIONS = [
  'Bottom Border',
  'Top Border',
  'Left Border',
  'Right Border',
  'Outside Borders',
  'All Borders',
  'No Border',
  'Horizontal Line',
] as const;
export type BorderOption = (typeof BORDER_OPTIONS)[number];
export function paragraphBorder(
  option: BorderOption,
  edge: DocBorder = { style: 'single', color: '#000000', width: 0.5, offset: 0 },
  shading?: string | null,
) {
  const docState = currentDocState();
  const target = paragraphTarget();
  if (!target) return;
  if (option === 'Horizontal Line') {
    const rule: Paragraph = {
      id: crypto.randomUUID(),
      style: 'Normal',
      lineRule: 'exact',
      lineSpacing: 1,
      spaceBefore: 3,
      spaceAfter: 3,
      borders: { bottom: edge },
      ...(shading && { shading }),
    };
    const edit = blockInsertion(target.index, target.selection, [rule], 'after');
    if (edit) {
      docState.view().finder?.perform(edit);
      return;
    }
  }
  const ops = target.paragraphs.map((p, i): Op => {
    return {
      type: 'setParagraph',
      paragraph: p.id,
      settings: borderSettings(p, option, edge, shading, i, target.paragraphs.length),
    };
  });
  target.perform(ops);
}

export function borderSettings(
  p: Paragraph,
  option: BorderOption,
  edge: DocBorder,
  shading: string | null | undefined,
  i: number,
  count: number,
): ParagraphChanges {
  const b = { ...p.borders };
  if (option === 'Outside Borders' || option === 'All Borders') {
    b.left = edge;
    b.right = edge;
    if (i === 0 || option === 'All Borders') b.top = edge;
    else delete b.top;
    if (i === count - 1 || option === 'All Borders') b.bottom = edge;
    else delete b.bottom;
    if (option === 'All Borders') b.between = edge;
    else delete b.between;
  } else if (option !== 'No Border') {
    const side =
      option === 'Top Border'
        ? 'top'
        : option === 'Left Border'
          ? 'left'
          : option === 'Right Border'
            ? 'right'
            : 'bottom';
    b[side] = edge;
  }
  return {
    borders: option === 'No Border' ? null : b,
    ...(shading !== undefined && { shading }),
  };
}

export function clearParagraphFormatting() {
  formatParagraphs({
    align: null,
    indentFirst: null,
    indentLeft: null,
    indentRight: null,
    spaceBefore: null,
    spaceAfter: null,
    lineSpacing: null,
    lineRule: null,
    numbering: null,
    list: null,
    borders: null,
    shading: null,
    tabStops: null,
    bidi: null,
    keepNext: null,
    keepLines: null,
    widowControl: null,
    contextualSpacing: null,
    pageBreakBefore: null,
    suppressLineNumbers: null,
  });
}
