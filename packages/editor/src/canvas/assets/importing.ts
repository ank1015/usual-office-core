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
  using copy = Canvas.fromCheckpointPacked(source.checkpointPacked(), {
    assets: source.assetStore,
  });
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
  const chosenComponents = publication.components.filter((s) => !known.has(s.id));
  if (!chosenComponents.length) return [];
  const haveAssets = new Map(here.assets().map((a) => [a.id, a]));
  const sourceAssets = new Map(copy.assets().map((a) => [a.id, a]));
  const ops: Op[] = [];
  // An id this tab uses for other bytes is copied under a new one (CANVAS-COMP-029).
  const renamed = new Map<string, string>();
  const assets: string[] = [];
  for (const id of publication.assets) {
    const asset = sourceAssets.get(id);
    if (!asset) continue;
    const bytes = copy.assetBytes(id);
    const mine = haveAssets.get(id);
    if (mine && mine.mime === asset.mime && sameBytes(here.assetBytes(id), bytes)) {
      assets.push(id);
      continue;
    }
    const to = mine ? newId('a') : id;
    if (to !== id) renamed.set(id, to);
    assets.push(to);
    ops.push({
      type: 'addAsset',
      id: to,
      name: asset.name,
      mime: asset.mime,
      bytes,
      ...(asset.font && { font: asset.font }),
    });
  }
  const rewrite = <T>(value: T): T =>
    renamed.size === 0
      ? value
      : (JSON.parse(
          JSON.stringify(value).replaceAll(/asset:([A-Za-z0-9_-]{1,64})/g, (whole, id: string) => {
            const to = renamed.get(id);
            return to ? `asset:${to}` : whole;
          }),
        ) as T);
  const components = rewrite(chosenComponents);
  const tokens = rewrite(publication.tokens);
  const page = here.pages().find((p) => p.name === 'Components')?.id ?? newId('pg');
  ops.push({
    type: 'importComponents',
    source: { workbook: from.workbook, tab: from.tab },
    components,
    tokens,
    assets,
    mains: Object.fromEntries(components.map((s) => [s.id, { frame: newId('f'), page }])),
  } as Op);
  return ops;
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
