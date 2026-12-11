// A canvas's or a deck's assets as content names them (CHANGE-ASSET-003): each asset's bytes put
// in the backend's asset store once, and named by their asset ID.

import type { BackendAssets, CanvasAsset } from '@usual-office/core/backend';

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
