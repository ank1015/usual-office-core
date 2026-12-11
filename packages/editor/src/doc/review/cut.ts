import { Document as LocalDocument, type Op, type CommentThread } from '@usual-office/core/docs';
import { DocIndex, runsIn, type DocSelection, type Place } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';
import type { Edit } from '../edits.ts';

type Offset = { paragraph: string; line: number; at: number };
export type CutThreads = {
  token: string;
  lines: number;
  length: number;
  ranges: { thread: string; from: Offset; to: Offset }[];
};

/** Describe only threads completely inside the cut. Relative offsets count UTF-16 units. */
export function cutThreads(
  index: DocIndex,
  selection: DocSelection,
  threads: CommentThread[],
): CutThreads | undefined {
  const pieces = index.pieces(selection);
  const locate = (place: Place) => {
    const line = pieces.findIndex((p) => p.paragraph.id === place.paragraph);
    const piece = pieces[line];
    return piece && place.at >= piece.from && place.at <= piece.to
      ? { paragraph: place.paragraph, line, at: place.at - piece.from }
      : undefined;
  };
  const ranges = threads.flatMap((thread) => {
    if (thread.deleted || !thread.from || !thread.to) return [];
    const from = locate(thread.from),
      to = locate(thread.to);
    return from && to ? [{ thread: thread.id, from, to }] : [];
  });
  const first = pieces[0];
  if (first && ranges.length)
    return {
      token: crypto.randomUUID(),
      lines: pieces.length,
      length: first.to - first.from,
      ranges,
    };
}

/** The final caret identifies the last pasted paragraph even after a tracked replacement. */
export function pastedAnchors(
  model: LocalDocument,
  edit: Edit,
  cut: CutThreads,
  blocks?: ReadonlyMap<string, Place>,
): Op[] {
  using preview = LocalDocument.fromCheckpointPacked(model.checkpointPacked(), {
    assets: model.assetStore,
  });
  preview.apply(edit.ops);
  const index = allParagraphs(new DocIndex(preview.view()));
  const end = edit.selection.focus;
  const first = index.indexOf(end.paragraph) - cut.lines + 1;
  const start =
    cut.lines === 1
      ? end.at - cut.length
      : (edit.ops.find(
          (op): op is Extract<Op, { type: 'insertText' }> =>
            op.type === 'insertText' && op.paragraph === index.paragraphs[first]?.id,
        )?.at ?? 0);
  const place = (offset: Offset) => {
    if (blocks) {
      const base = blocks.get(offset.paragraph);
      return base && { paragraph: base.paragraph, at: base.at + offset.at };
    }
    const p = index.paragraphs[first + offset.line];
    return p && { paragraph: p.id, at: offset.at + (offset.line === 0 ? start : 0) };
  };
  const threads = new Map(model.comments().map((t) => [t.id, t]));
  const source = allParagraphs(new DocIndex(model.view()));
  return cut.ranges.flatMap((r) => {
    const thread = threads.get(r.thread);
    if (!thread) return [];
    if (!thread.deleted && thread.from && thread.to) {
      const retained = source
        .pieces({ anchor: thread.from, focus: thread.to })
        .flatMap((p) => runsIn(p.paragraph, p.from, p.to));
      if (!retained.length || retained.some((run) => !run.marks.deleted)) return [];
    }
    const from = place(r.from),
      to = place(r.to);
    return from && to ? [{ type: 'setCommentRange', thread: r.thread, from, to }] : [];
  });
}
