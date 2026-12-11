import type { Doc, CommentThread, ListDelta, ViewChanges } from '../wasm-docs/usual_wasm_docs.js';

export type EditorView = { doc: Doc; comments: CommentThread[] };

function patch<T extends { id: string }>(items: T[], delta?: ListDelta<T>): T[] {
  if (!delta) return items;
  let next: T[];
  if (delta.splice) {
    const { at, remove, ids } = delta.splice;
    const byId = new Map(items.slice(at, at + remove).map((v) => [v.id, v]));
    for (const [, value] of delta.values) byId.set(value.id, value);
    const inserted = ids.map((id) => {
      const item = byId.get(id);
      if (!item) throw new Error('Missing editor block ' + id);
      return item;
    });
    next = items.slice(0, at).concat(inserted, items.slice(at + remove));
  } else {
    next = items.slice();
  }
  for (const [index, value] of delta.values) next[index] = value;
  return next;
}

export function updateView(before: EditorView, changes: ViewChanges): EditorView {
  const old = before.doc;
  const doc =
    changes.blocks || changes.header || changes.footer || changes.notes || changes.settings
      ? {
          ...old,
          blocks: patch(old.blocks, changes.blocks),
          header: patch(old.header ?? [], changes.header),
          footer: patch(old.footer ?? [], changes.footer),
          notes: patch(old.notes ?? [], changes.notes),
        }
      : old;
  for (const [key, value] of Object.entries(changes.settings ?? {})) {
    if (value === null) Reflect.deleteProperty(doc, key);
    else Reflect.set(doc, key, value);
  }
  return { doc, comments: patch(before.comments, changes.comments) };
}
