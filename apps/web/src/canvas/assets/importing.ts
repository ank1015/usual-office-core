// Import from another workbook (CANVAS-COMP-031) without the drawing: what a source tab offers,
// and the one batch that copies the chosen components, with what they are built from, their
// tokens and their assets.

import { Canvas, type Op } from '@usual-office/core/canvas';

/** A canvas tab of another workbook, opened on demand (the caller frees it). */
export type Source = { key: string; workbook: string; tab: string; open: () => Promise<Canvas> };

/** A source tab's own active components, each marked when this tab already has its id. */
export function importable(source: Canvas, here: Canvas) {
  const ids = new Set([
    ...here.components({ status: 'active' }).map((c) => c.id),
    ...here.components({ status: 'deleted' }).map((c) => c.id),
  ]);
  return source
    .components({ status: 'active' })
    .filter((c) => c.source?.kind !== 'library')
    .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((c) => ({ id: c.id, name: c.name, here: ids.has(c.id) }));
}

/**
 * The batch importing `chosen` from `source` into `here`: the snapshots, tokens and assets a
 * publication of them would hold (read from a copy of the source), the assets this tab lacks
 * added first, and a main for each copy on the Components page. What this tab already has is
 * left out: nested components resolve to it by id.
 */
export function importOps(
  source: Canvas,
  here: Canvas,
  from: { workbook: string; tab: string },
  chosen: readonly string[],
  newId: (prefix: string) => string,
): Op[] {
  using copy = Canvas.fromJson(source.toJson());
  copy.apply(
    { type: 'publishLibrary', components: [...chosen] },
    { author: { id: 'import', kind: 'person', name: 'Import' }, at: Date.now() },
  );
  const publication = copy.publication();
  if (!publication) return [];
  const known = new Set([
    ...here.components({ status: 'active' }).map((c) => c.id),
    ...here.components({ status: 'deleted' }).map((c) => c.id),
  ]);
  const components = publication.components.filter((s) => !known.has(s.id));
  if (!components.length) return [];
  const haveAssets = new Set(here.assets().map((a) => a.id));
  const sourceAssets = new Map(copy.assets().map((a) => [a.id, a]));
  const ops: Op[] = [];
  for (const id of publication.assets) {
    const asset = sourceAssets.get(id);
    if (!asset || haveAssets.has(id)) continue;
    ops.push({
      type: 'addAsset',
      id,
      name: asset.name,
      mime: asset.mime,
      bytes: copy.assetBytes(id),
      ...(asset.font && { font: asset.font }),
    });
  }
  const page = here.pages().find((p) => p.name === 'Components')?.id ?? newId('pg');
  ops.push({
    type: 'importComponents',
    source: { workbook: from.workbook, tab: from.tab },
    components,
    tokens: publication.tokens,
    assets: publication.assets,
    mains: Object.fromEntries(components.map((s) => [s.id, { frame: newId('f'), page }])),
  } as Op);
  return ops;
}
