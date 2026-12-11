// How a canvas's or a deck's operations name their assets' bytes in a change (CHANGE-ASSET-003):
// the bytes kept in the workbook's asset store, and named there by their asset ID.

import type { AssetStore } from './assets.ts';
import type { CanvasAsset } from './backend.ts';
import type { Op as CanvasOp } from './canvas.ts';
import type { Op as SlidesOp } from './slides.ts';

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
