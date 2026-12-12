import type { Document, LinkTarget, Op } from '@usual-office/core/docs';
import type { LinkState, LinkValue, LinkReference } from '@usual-office/core/links';
import { type Editor } from '../editor/editor.tsx';
import { tableRows } from './tableValue.ts';
import type { DocState } from '../doc/docState.ts';
import { type DocIndex, type DocSelection, collapsed, stylesByName } from '../doc/model.ts';
import { insertionMarks } from '../doc/insert/insertEdit.ts';
import { typeText } from '../doc/edits.ts';
import { blockInsertion } from '../doc/table/blocks.ts';
import { clipboardSelection } from '../doc/table/clipboard.ts';
import { selectBand } from '../doc/table/commands.ts';
import { resolver } from './resolver.ts';
import { type Entry, type Resolution, entries, exactAnchor, parseShown } from './sources.ts';
import { hrefOf, type Route } from '../route.ts';
import { showToast } from '../editor/toast.tsx';

import { linkMime } from './clipboard.ts';
import { parseSheetAddress, rangeAddress } from './sheetSources.ts';
export function sourceUrl(ref: LinkReference) {
  return hrefOf({
    page: 'doc',
    book: ref.file,
    ...(ref.part && { id: ref.part }),
    at: 'anchor' in ref.at ? ref.at.anchor : 'sheet:' + ref.at.range,
  });
}
/** Goes to where a link in `docState`'s document is from, when it is in its workbook. */
export function openSource(
  ref: LinkReference,
  docState: DocState,
  navigate: (route: Route) => void,
) {
  if (ref.file === docState.view().workbook && ref.part)
    navigate({
      page: 'doc',
      book: ref.file,
      id: ref.part,
      at: 'anchor' in ref.at ? ref.at.anchor : 'sheet:' + ref.at.range,
    });
}
export function display(value: LinkValue | undefined, fallback: string) {
  if (value?.type === 'table')
    return tableRows(value)
      .map((r) => r.join('\t'))
      .join('\n');
  if (value?.type === 'text') return value.paragraphs.map((p) => p.text).join('\n');
  return value?.type === 'value' ? (value.text ?? String(value.value)) : fallback;
}
export function errorMessage(state: LinkState) {
  const address = parseShown(state.link.shown) ?? parseSheetAddress(state.link.shown);
  const name = address?.name ?? state.link.shown;
  const place =
    (address && ('place' in address ? address.place : rangeAddress(address.range))) ??
    state.link.shown;
  switch (state.error) {
    case 'missingFile':
      return name + ' is not in this workbook.';
    case 'missingAddress':
      return place + ' is no longer in ' + name + '.';
    case 'noAccess':
      return "You don't have access to " + name + '.';
    case 'wrongKind':
      return "A table can't be shown inline.";
    case 'cycle':
      return 'This link refers to itself.';
    default:
      return state.link.shown;
  }
}
export async function copyLink(docState: DocState, model: Document, table?: string) {
  const { index, body, documentId, selection, styles, mode } = docState.view();
  if (!index || !body || !documentId || !selection) return;
  const grid = table && body.tables.get(table),
    first = grid && grid.cells[0];
  const selected = grid && first ? selectBand(grid, first, 'Table') : selection;
  const { start, end } = index.ordered(selected);
  try {
    const content = resolver.anchor(
      documentId,
      table ??
        (mode === 'Viewing'
          ? (exactAnchor(index, { from: start, to: end }) ?? start.paragraph)
          : { from: start, to: end }),
    );
    const blobs = content.then((link) => {
      const id = 'anchor' in link.at ? link.at.anchor : '';
      const state: LinkState = { link, cached: model.linkValue(id), checked: Date.now() };
      const range = !table && collapsed(selected) && model.resolveAnchor(id)?.range;
      const copy = range ? { anchor: range.from, focus: range.to } : selected;
      const data = clipboardSelection(index, copy, stylesByName(styles));
      // Written as text, not parsed into this document, where pasted markup could run.
      const attribute = JSON.stringify(state)
        .replaceAll('&', '&amp;')
        .replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
      const url = sourceUrl(link);
      return { link, html: `<div data-usual-office-link="${attribute}">${data.html}</div>`, url };
    });
    const item: Record<string, Promise<Blob>> = {
      'text/plain': blobs.then((b) => new Blob([b.url], { type: 'text/plain' })),
      'text/html': blobs.then((b) => new Blob([b.html], { type: 'text/html' })),
    };
    if (ClipboardItem.supports?.('web ' + linkMime))
      item['web ' + linkMime] = blobs.then(
        (b) => new Blob([JSON.stringify(b.link)], { type: linkMime }),
      );
    await navigator.clipboard.write([new ClipboardItem(item)]);
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Could not copy the link.');
  }
}
export function insertLink(index: DocIndex, at: DocSelection, state: LinkState) {
  const value = state.cached;
  if (
    !index.container &&
    !index.cells.has(at.focus.paragraph) &&
    (value?.type === 'table' || (value?.type === 'text' && value.paragraphs.length > 1))
  )
    return blockInsertion(
      index,
      at,
      [{ ...state, kind: 'linked', id: crypto.randomUUID() }],
      'after',
    );
  return typeText(index, at, '\uFFFC', {
    ...insertionMarks(index, at),
    object: { ...state, kind: 'link', ...(value?.type === 'table' && { error: 'wrongKind' }) },
  });
}
export function refreshOp({ target, state }: Entry, r: Resolution): Op {
  const cached = r.value ?? state.cached;
  const error =
    r.error ?? ('object' in target && r.value?.type === 'table' ? 'wrongKind' : undefined);
  return {
    type: 'refreshLink',
    ...target,
    checked: Date.now(),
    ...(cached && { cached }),
    ...(r.shown && { shown: r.shown }),
    ...(error && { error }),
  };
}
export function needsUpdate({ state, target }: Entry, r: Resolution) {
  const error =
    r.error ?? ('object' in target && r.value?.type === 'table' ? 'wrongKind' : undefined);
  return (
    state.error !== error ||
    (!!r.shown && r.shown !== state.link.shown) ||
    (!error && JSON.stringify(state.cached) !== JSON.stringify(r.value))
  );
}
// Shared by every editor on the page: kept by the body, which is content.
const linkIndexes = new WeakMap<DocIndex, Map<string, Entry>>();
export function currentEntry(docState: DocState, target: LinkTarget): Entry | undefined {
  const body = docState.view().body;
  if (!body) return;
  let index = linkIndexes.get(body);
  if (!index) {
    index = new Map(entries(body).map((e) => [JSON.stringify(e.target), e]));
    linkIndexes.set(body, index);
  }
  return index.get(JSON.stringify(target));
}
// Coalesce a worker batch into one render and one native snapshot save. Kept by the document
// model, which is one editor's.
const updates = new WeakMap<Document, Map<string, Op>>();
export function automaticUpdate(
  docState: DocState,
  editor: Editor,
  entry: Entry,
  result: Resolution,
) {
  let pending = updates.get(editor.model);
  if (!pending) {
    pending = new Map();
    updates.set(editor.model, pending);
    const batch = pending;
    queueMicrotask(() => {
      updates.delete(editor.model);
      if (editor.documentId === docState.view().documentId)
        editor.apply([...batch.values()], { automatic: true });
    });
  }
  pending.set(JSON.stringify(entry.target), refreshOp(entry, result));
}
export async function updateLinks(
  docState: DocState,
  editor: Pick<Editor, 'apply' | 'documentId'>,
  items: Entry[],
) {
  const results = await Promise.all(
    items.map((e) => resolver.get(e.state.link, editor.documentId)),
  );
  if (docState.view().documentId !== editor.documentId || docState.view().mode === 'Viewing')
    return;
  const ops = items.flatMap((e, i) => {
    const live = currentEntry(docState, e.target);
    const result = results[i];
    return result && live && JSON.stringify(live.state.link) === JSON.stringify(e.state.link)
      ? [refreshOp(live, result)]
      : [];
  });
  editor.apply(ops);
}
