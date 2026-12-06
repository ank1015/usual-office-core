// Data links in the sheets (LINK-SHEET-001 to LINK-SHEET-004): the open sheet's link formulas
// kept up to date from their sources, Update Link and Edit Links, links made by typing a
// document's anchor in a formula, Copy Link on cells, and a document's link pasted in a cell.

import { useEffect, useLayoutEffect, useMemo } from 'react';
import type { LinkReference, LinkState, LinkValue } from '@usual-office/core';
import type { DataLink, LinkPlace, Op, Range } from '@usual-office/core/sheets';
import type { FileRecord } from '../../storage.ts';
import { resolver } from '../../dataLinks/resolver.ts';
import { linkMime, referenceAttribute } from '../../dataLinks/clipboard.ts';
import { sourceUrl } from '../../dataLinks/commands.ts';
import { setLiveSheets } from '../../dataLinks/live.ts';
import { partName, rangeAddress } from '../../dataLinks/sheetSources.ts';
import type { Resolution } from '../../dataLinks/sources.ts';
import type { Editor } from '../editor.tsx';
import type { SheetBook } from '../SheetBook.ts';
import { useLatest } from '../useLatest.ts';
import { valueInput } from '../clipboard.ts';

/** JSON with its keys in order, to compare values that crossed the engines' boundaries. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** A link as the workbook keeps it after a resolution: its value, `shown` and error. */
function resolved(current: DataLink, r: Resolution): DataLink {
  const cached = (r.value ?? current.cached) as DataLink['cached'] | undefined;
  return {
    link: { ...current.link, ...(r.shown && { shown: r.shown }) },
    checked: Date.now(),
    ...(cached && { cached }),
    ...(r.error && { error: r.error }),
  };
}

/** Whether a resolution changes what the workbook keeps for a link (not only `checked`). */
export function changes(current: DataLink, r: Resolution) {
  return (
    current.error !== r.error ||
    (!!r.shown && r.shown !== current.link.shown) ||
    (!r.error && canonical(current.cached) !== canonical(r.value))
  );
}

const placeOf = (ref: LinkReference): LinkPlace | undefined =>
  ref.part && 'anchor' in ref.at ? { part: ref.part, anchor: ref.at.anchor } : undefined;

/** The sheet tabs of the workbook, as the resolver lists them. */
const sheetTabs = (docs: FileRecord[]) =>
  docs.flatMap((d) => (d.sheet ? [{ id: d.id, name: d.name, sheet: d.sheet }] : []));

/**
 * Makes the page's sheets the resolver's live source, and while a sheet is shown (`shown`, its
 * tab's ID) keeps the links its formulas name up to date: each new value from a source goes
 * into the workbook's cache, not as an undo step, and in Viewing too (LINK-SHEET-003).
 */
export function useSheetDataLinks(
  editor: Editor,
  session: SheetBook,
  book: string,
  docs: FileRecord[],
  shown: string | undefined,
) {
  const latest = useLatest({ editor, docs });
  useLayoutEffect(
    () =>
      setLiveSheets({
        book,
        workbook: session.model,
        tabs: () => sheetTabs(latest().docs),
        apply: (ops) => latest().editor.apply(ops),
        subscribe: session.subscribe,
      }),
    [book, session, latest],
  );
  const { workbook, sheet, version } = editor;
  // The links named on the open sheet, read again after each change of the workbook.
  const references = useMemo(
    () => (shown ? watched(workbook, sheet, version) : ''),
    [workbook, sheet, version, shown],
  );
  useEffect(() => {
    if (!references) return;
    const refs = JSON.parse(references) as LinkReference[];
    const pending = new Map<string, DataLink>();
    let queued = false;
    const stops = refs.map((ref) =>
      resolver.watch(
        ref,
        (r) => {
          const place = placeOf(ref);
          const current = place && latest().editor.workbook.dataLink(place.part, place.anchor);
          if (!place || !current || !changes(current, r)) return;
          pending.set(place.part + '\n' + place.anchor, resolved(current, r));
          if (queued) return;
          queued = true;
          // Every value that came in together, as one change of the workbook.
          queueMicrotask(() => {
            queued = false;
            const links = [...pending.values()];
            pending.clear();
            latest().editor.refreshLinks(links);
          });
        },
        shown,
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [references, latest, shown]);
}

/**
 * The references of the links a sheet's formulas name, as one key that changes only when they
 * do: the workbook as of `version`.
 */
function watched(workbook: Editor['workbook'], sheet: string, version: number) {
  try {
    const refs = workbook.sheetLinkReferences(sheet).map((r) => ({ ...r, shown: '' }));
    return refs.length && version >= 0 ? JSON.stringify(refs) : '';
  } catch {
    return '';
  }
}

/** The links the cells of a range name, each once. */
export function linksIn(editor: Editor, sheet: string, ranges: Range[]): LinkPlace[] {
  const places: LinkPlace[] = [];
  for (const use of editor.workbook.dataLinks()) {
    const place = placeOf(use.link);
    if (
      place &&
      use.cells.some(
        (c) =>
          c.sheet === sheet &&
          ranges.some(
            (r) =>
              c.row >= r.startRow && c.row <= r.endRow && c.col >= r.startCol && c.col <= r.endCol,
          ),
      )
    )
      places.push(place);
  }
  return places;
}

/** Update Link and Edit Links' Update Now: the links resolved now, as one undoable step. */
export async function updateSheetLinks(editor: Editor, places: LinkPlace[], consumer?: string) {
  const current = places.flatMap((p) => editor.workbook.dataLink(p.part, p.anchor) ?? []);
  const results = await Promise.all(current.map((l) => resolver.get(l.link, consumer)));
  const ops: Op[] = current.map((link, i) => ({
    type: 'setDataLink',
    link: resolved(link, results[i] ?? {}),
  }));
  return ops.length > 0 && editor.apply(ops);
}

/**
 * Edit Links' Break Link: every formula naming the links becomes its value, a spill its values,
 * as Excel's Break Link does, a value's format kept; the links go (LINK-SHEET-003). One undoable
 * step.
 */
export function breakSheetLinks(editor: Editor, places: LinkPlace[]) {
  const { workbook } = editor;
  const keys = new Set(places.map((p) => p.part + '\n' + p.anchor));
  const ops: Op[] = [];
  const done = new Set<string>();
  for (const use of workbook.dataLinks()) {
    const place = placeOf(use.link);
    if (!place || !keys.has(place.part + '\n' + place.anchor)) continue;
    const format = numberFormatOf(use.cached);
    for (const cell of use.cells) {
      const key = cell.sheet + '!' + cell.row + ':' + cell.col;
      if (done.has(key)) continue;
      done.add(key);
      const spill = workbook.spillRange(cell.sheet, cell);
      const range =
        spill && !spill.blocked
          ? spill.range
          : { startRow: cell.row, endRow: cell.row, startCol: cell.col, endCol: cell.col };
      const read = workbook.readRange(cell.sheet, rangeAddress(range));
      read.rows.forEach((cells, r) =>
        cells.forEach((c, k) => {
          const at = { row: read.range.startRow + r, col: read.range.startCol + k };
          if (c.value.type === 'empty' && (at.row !== cell.row || at.col !== cell.col)) return;
          ops.push({ type: 'setCell', sheet: cell.sheet, ...at, input: valueInput(c.value) });
        }),
      );
      if (format && !spill)
        ops.push({
          type: 'setFormat',
          sheet: cell.sheet,
          range,
          format: { numberFormat: format },
        });
    }
  }
  for (const place of places) ops.push({ type: 'removeDataLink', ...place });
  return editor.apply(ops);
}

/** The number format a link's value gives the formula that is only it (LINK-SHEET-002). */
function numberFormatOf(value: DataLink['cached']) {
  if (value?.type !== 'value' || !value.format) return undefined;
  return value.format === 'date'
    ? { kind: 'date' as const }
    : { kind: 'custom' as const, pattern: value.format };
}

/** The kept form of a link in a formula: the document's and the anchor's IDs, quoted. */
function storedLink(place: LinkPlace) {
  return quoted(place.part) + '#' + quoted(place.anchor);
}
const quoted = (text: string) => "'" + text.replaceAll("'", "''") + "'";

/** The link kept for a resolved reference, as `setDataLink` takes it. */
function dataLink(link: LinkReference, r: Resolution): DataLink {
  return {
    link: { ...link, shown: r.shown ?? link.shown } as DataLink['link'],
    checked: Date.now(),
    ...(r.value && { cached: r.value as NonNullable<DataLink['cached']> }),
    ...(r.error && { error: r.error }),
  };
}

/**
 * The links a typed formula names by names the workbook has none for yet, resolved: a
 * document's tab and one of its anchors, by name (LINK-SHEET-002). A sheet's name, or one
 * that matches nothing, is refused with the reason.
 */
export async function typedLinks(
  editor: Editor,
  input: string,
  docs: Pick<FileRecord, 'id' | 'name' | 'sheet' | 'hidden'>[],
  consumer: string | undefined,
): Promise<Op[]> {
  const unknown = editor.workbook.unknownLinks(input);
  const ops: Op[] = [];
  for (const { part: name, anchor: place } of unknown) {
    const lower = name.toLowerCase();
    const tab = docs.find((d) => d.name.toLowerCase() === lower);
    if (!tab || tab.sheet)
      throw new Error(
        tab
          ? `${name} is a sheet: link to its cells with a reference, such as =${partName(name)}!A1.`
          : `${name} is not in this workbook.`,
      );
    const places = await resolver.list(tab.id);
    const found = places.find((p) => p.name.toLowerCase() === place.toLowerCase());
    if (!found) throw new Error(`${place} is no longer in ${tab.name}.`);
    const link = await resolver.anchor(tab.id, found.id);
    const r = await resolver.get(link, consumer);
    ops.push({ type: 'setDataLink', link: dataLink(link, r) });
  }
  return ops;
}

/**
 * A document's link (its Copy Link) pasted in the active cell as a link formula, with the value
 * it was copied with until it is resolved (LINK-SHEET-004).
 */
export function documentLinkOps(editor: Editor, state: LinkState): Op[] {
  const place = placeOf(state.link);
  if (!place) return [];
  const { row, col } = editor.selection.active;
  const known = editor.workbook.dataLink(place.part, place.anchor);
  return [
    ...(known
      ? []
      : [
          {
            type: 'setDataLink' as const,
            link: dataLink(state.link, {
              ...(state.cached && { value: state.cached }),
              ...(state.error && { error: state.error }),
            }),
          },
        ]),
    { type: 'setCell', sheet: editor.sheet, row, col, input: '=' + storedLink(place) },
  ];
}

/**
 * Copy Link on cells (LINK-SHEET-001): the anchor made now (the Sheet Table or name the cells
 * are, or a hidden `_Link` name), and on the clipboard the reference, the app's address of the
 * place and the cells as ordinary Copy puts them.
 */
export async function copySheetLink(
  editor: Editor,
  tab: string,
  copy: () => { text: string; html: string },
) {
  const { startRow, startCol, endRow, endCol } = editor.selection.last;
  const range = rangeAddress({ startRow, startCol, endRow, endCol });
  const link = await resolver.anchor(tab, { range });
  const copied = copy();
  const blobs = resolver.get(link).then((r) => {
    const state: LinkState = {
      link: { ...link, shown: r.shown ?? link.shown },
      checked: Date.now(),
      ...(r.value && { cached: r.value as LinkValue }),
    };
    const html = document.createElement('div');
    html.dataset['usualOfficeLink'] = JSON.stringify(state);
    html.innerHTML = copied.html;
    return {
      link: state.link,
      html: html.outerHTML,
      url: new URL(sourceUrl(link), location.href).href,
    };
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
}

/** The reference ordinary Copy puts on copied cells' HTML: their range, anchored when linked. */
export function cellsReference(
  book: string | undefined,
  tab: Pick<FileRecord, 'id' | 'name'> | undefined,
  range: Range,
) {
  if (!book || !tab) return '';
  const address = rangeAddress(range);
  const reference: LinkReference = {
    file: book,
    part: tab.id,
    at: { range: address },
    shown: partName(tab.name) + '!' + address,
  };
  return ` ${referenceAttribute}="${JSON.stringify(reference).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`;
}
