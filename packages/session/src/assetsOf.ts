// A canvas's or a deck's assets as content names them (CHANGE-ASSET-003): each asset's bytes put
// in the backend's asset store once, and named by their asset ID.

import type { AssetStore } from '@usual-office/core';
import type { BackendAssets, CanvasAsset } from '@usual-office/core/backend';
import type { Op as CanvasOp } from '@usual-office/core/canvas';
import type { Op as SlidesOp } from '@usual-office/core/slides';

/** An engine whose assets are kept apart from its content: a canvas, an HTML tab, a deck. */
export type AssetsEngine = {
  assets(): { id: string }[];
  assetBytes(id: string): Uint8Array | undefined;
};

/**
 * Each of an engine's assets and the asset ID of its bytes, the bytes given to `store` when
 * `known` does not have them: the content's `assets` as a backend keeps them.
 */
export async function contentAssets(
  store: BackendAssets,
  engine: AssetsEngine,
  known: Map<string, string>,
): Promise<CanvasAsset[]> {
  const assets: CanvasAsset[] = [];
  for (const { id } of engine.assets()) {
    let asset = known.get(id);
    if (!asset) {
      const bytes = engine.assetBytes(id);
      if (!bytes) continue;
      asset = await store.put(bytes);
      known.set(id, asset);
    }
    assets.push({ id, asset });
  }
  return assets;
}

/**
 * Canvas operations as a change carries them: an asset's bytes are named by their asset ID, the
 * workbook's store given them first (CHANGE-ASSET-003). `known` learns which asset each added
 * asset's bytes are.
 */
export function loggedOps(
  ops: readonly CanvasOp[],
  assets: AssetStore,
  known?: Map<string, string>,
): CanvasOp[] {
  return ops.map((op) => {
    if ((op.type !== 'addAsset' && op.type !== 'refreshLink') || !(op.bytes instanceof Uint8Array))
      return op;
    const asset = assets.put(op.bytes);
    const fields = op as { id?: unknown; cached?: { asset?: unknown } };
    const id = op.type === 'addAsset' ? fields.id : fields.cached?.asset;
    if (typeof id === 'string') known?.set(id, asset);
    // The engine reads `{ asset }` as the bytes of that asset, from its store.
    return { ...op, bytes: { asset } as unknown as Uint8Array };
  });
}

/** The canvas or slides assets operations add, by their bytes' asset (CHANGE-ASSET-003). */
export function addedAssets(ops: readonly (CanvasOp | SlidesOp)[]): CanvasAsset[] {
  const added: CanvasAsset[] = [];
  for (const op of ops) {
    const named = (op as { bytes?: { asset?: unknown } }).bytes?.asset;
    if (typeof named !== 'string') continue;
    const id =
      op.type === 'addAsset'
        ? op.id
        : op.type === 'refreshLink'
          ? (op.cached as { asset?: unknown } | undefined)?.asset
          : undefined;
    if (typeof id === 'string') added.push({ id, asset: named });
  }
  return added;
}
