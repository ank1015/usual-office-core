// Folding a canvas, HTML or slides tab's engine into the workbook's content (CHANGE-LOG-006,
// decision 0046), for the canvas and slides books and for a tab opened for a change made without
// its editor (Update everywhere). A tab's assets are kept apart from its content: each is named
// by the asset ID of its bytes, which the backend holds before the fold names them
// (CHANGE-ASSET-003).

import type { CanvasAsset } from '@usual-office/core/backend';
import type { WorkbookEngine } from '@usual-office/core/book';
import type { CheckpointDelta } from '@usual-office/core';
import type { OpenedEngine, Session } from '@usual-office/session';

/** An engine whose assets are kept apart from its content: a canvas or a deck. */
export type AssetsEngine = {
  assets(): { id: string }[];
  assetBytes(id: string): Uint8Array | undefined;
};

/** An engine a tab's fold reads: its checkpoint and its assets. */
export type FoldedEngine = AssetsEngine & {
  checkpointFull(): CheckpointDelta;
  checkpointDirty(): CheckpointDelta;
};

/**
 * Each of an engine's assets and the asset ID of its bytes. Bytes `known` does not name yet are
 * given to the backend first (`Session.putAsset`); `known` learns them.
 */
export async function foldedAssets(
  session: Session,
  engine: AssetsEngine,
  known: Map<string, string>,
): Promise<CanvasAsset[]> {
  const assets: CanvasAsset[] = [];
  for (const { id } of engine.assets()) {
    let asset = known.get(id);
    if (!asset) {
      const bytes = engine.assetBytes(id);
      if (!bytes) continue;
      asset = await session.putAsset(bytes);
      known.set(id, asset);
    }
    assets.push({ id, asset });
  }
  return assets;
}

/**
 * Folds a tab's engine that was opened for a change made without its editor, once every own
 * change is accepted, then lets it go: closed, and freed when nothing else here has it open.
 * `known` names the asset IDs of its assets' bytes.
 */
export async function foldAndClose(
  session: Session,
  opened: OpenedEngine<WorkbookEngine & FoldedEngine>,
  known: Map<string, string>,
): Promise<void> {
  const tab = opened.target;
  try {
    await session.flush();
    if (!session.saved) return;
    // The content is read with no wait after the revision: it is the content at it.
    const revision = session.revision;
    const { engine } = opened;
    const checkpoint = opened.fromCheckpoint ? engine.checkpointDirty() : engine.checkpointFull();
    const assets = await foldedAssets(session, engine, known);
    await session.fold([{ of: tab, checkpoint, assets }], revision);
  } finally {
    opened.close();
    if (!session.has(tab)) opened.engine.free?.();
  }
}
