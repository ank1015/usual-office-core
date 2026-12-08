// Libraries in the Assets tab (CANVAS-COMP-029, -030, -034): what each library tab offers that
// this tab does not use yet, what waits (updates to pull, consumer tabs behind this tab's
// publication), Update all, and Update everywhere, which pulls into each behind tab as one
// batch on that tab, committed to the workbook's log.

import {
  Canvas,
  type Author,
  type LibraryAsset,
  type Op,
  type Publication,
} from '@usual-office/core/canvas';

import { readFile } from '../../storage.ts';
import { loggedOps, withWorkbook } from '../../store/workbook.ts';
import { useCanvasLibraryState, useCanvasMirror } from '../mirror.ts';
import { type CanvasSession } from '../session.ts';
import {
  type ConsumerTab,
  type LibraryTab,
  consumersOf,
  openTab,
  suppliedLibraries,
  useLibraries,
} from './workbook.ts';

/** A component as a publication holds it. */
export type PublishedSnapshot = Publication['components'][number];

/** A library tab's section: its snapshots this tab does not have, by name. */
export function libraryCards(
  canvas: Canvas,
  library: { publication: Publication },
): PublishedSnapshot[] {
  const here = new Set([
    ...canvas.components({ status: 'active' }).map((c) => c.id),
    ...canvas.components({ status: 'deleted' }).map((c) => c.id),
  ]);
  return library.publication.components
    .filter((s) => !here.has(s.id))
    .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The links whose library has a newer snapshot. */
export function pendingUpdates(canvas: Canvas) {
  try {
    return canvas.libraryUpdates().filter((u) => 'component' in u);
  } catch {
    return [];
  }
}

/** Update all: one `pullLibrary` per library that has updates, in one batch. */
export function pullAllOps(canvas: Canvas) {
  const libraries = [...new Set(pendingUpdates(canvas).map((u) => u.library))];
  return libraries.map((library) => ({ type: 'pullLibrary' as const, library }));
}

/** The consumer tabs that link a component at an older version than this tab publishes. */
export function behindTabs(
  publication: Publication | null,
  consumers: readonly ConsumerTab[],
): ConsumerTab[] {
  if (!publication) return [];
  const versions = new Map(publication.components.map((s) => [s.id, s.version]));
  return consumers.filter((c) =>
    c.links.some((l) => (versions.get(l.component) ?? l.version) > l.version),
  );
}

/** What waits in the Assets tab: unpublished changes, updates to pull, tabs behind. */
export function waitingCount(
  canvas: Canvas,
  consumers: readonly ConsumerTab[],
  unpublished: number,
): number {
  let publication: Publication | null = null;
  try {
    publication = canvas.publication();
  } catch {
    /* No publication. */
  }
  return unpublished + pendingUpdates(canvas).length + behindTabs(publication, consumers).length;
}

/** This tab's published assets, with their bytes, for another tab's `setLibraries`. */
function ownAssets(canvas: Canvas, tab: string, publication: Publication): LibraryAsset[] {
  const known = new Map(canvas.assets().map((a) => [a.id, a]));
  return publication.assets.flatMap((id) => {
    const asset = known.get(id);
    if (!asset) return [];
    return [
      {
        tab,
        id,
        name: asset.name,
        mime: asset.mime,
        ...(asset.font && { font: asset.font }),
        bytes: canvas.assetBytes(id),
      },
    ];
  });
}

/** How many frames a pull changed. */
const changedFrames = (changes: readonly { kind: string; frame?: string | null | undefined }[]) =>
  new Set(changes.filter((c) => c.kind === 'frame.html' && c.frame).map((c) => c.frame)).size;

/** What Update everywhere did on one tab. */
export type TabUpdate =
  { name: string; components: number; frames: number } | { name: string; error: string };

/**
 * Update everywhere (CANVAS-COMP-030): `pullLibrary` from this tab into every consumer tab that
 * is behind, each as one batch: through the tab's session when it is open in this page (one undo
 * step there, committed as its edits are), else on the tab opened from the workbook's log for
 * it, committed there.
 * spec: "one undo step on each tab" — a tab that is not open has no undo history (it lives in an
 * open tab's session), so its pull is committed with no step to undo.
 */
export async function updateEverywhere(
  session: CanvasSession,
  library: { tab: string; name: string },
  consumers: readonly ConsumerTab[],
): Promise<TabUpdate[]> {
  const publication = session.canvas.publication();
  if (!publication) return [];
  const assets = ownAssets(session.canvas, library.tab, publication);
  const reports: TabUpdate[] = [];
  const supplied = { tab: library.tab, name: library.name, publication };
  for (const consumer of behindTabs(publication, consumers)) {
    try {
      const open = openTab(consumer.tab);
      if (open && open !== session) {
        // This library's publication now, beside the others the tab is given.
        const given = suppliedLibraries(open);
        open.setLibraries(
          [...given.libraries.filter((l) => l.tab !== library.tab), supplied],
          [...given.assets.filter((a) => a.tab !== library.tab), ...assets],
        );
        const updates = pendingUpdates(open.canvas).filter((u) => u.library === library.tab);
        const applied = open.applyOrThrow({ type: 'pullLibrary', library: library.tab });
        reports.push({
          name: consumer.name,
          components: updates.length,
          frames: changedFrames(applied.changes),
        });
        continue;
      }
      const record = await readFile(consumer.tab);
      if (!record) throw new Error(`${consumer.name} is no longer in this workbook.`);
      // Opened from the workbook's log for the change, which is committed to it (CHANGE-LOG-002).
      const done = await withWorkbook(record.book, async (wb) => {
        const borrowed = await wb.borrow([consumer.tab]);
        try {
          const canvas = borrowed.canvas(consumer.tab);
          if (!canvas) throw new Error(`${consumer.name} is no longer in this workbook.`);
          canvas.setLibraries([supplied], assets);
          const updates = pendingUpdates(canvas).filter((u) => u.library === library.tab);
          const ops: Op[] = [{ type: 'pullLibrary', library: library.tab }];
          const envelope = wb.envelope();
          const applied = canvas.apply(ops, {
            author: envelope.author as Author,
            at: envelope.time.unixMs,
            change: envelope.id,
          });
          const part = (o: Op[]) => ({ kind: 'canvas' as const, tab: consumer.tab, ops: o });
          wb.record(
            { ...envelope, parts: [part(ops)] },
            { ...envelope, id: `${envelope.id}:undo`, parts: [part(loggedOps(applied.reverse))] },
            wb.grids?.lastChange(),
          );
          return { updates, applied };
        } finally {
          await borrowed.release();
        }
      });
      reports.push({
        name: consumer.name,
        components: done.updates.length,
        frames: changedFrames(done.applied.changes),
      });
    } catch (e) {
      reports.push({ name: consumer.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return reports;
}

/** Update everywhere's report, per tab. */
export function updateReport(reports: readonly TabUpdate[]): string {
  if (!reports.length) return 'Every tab is up to date.';
  return reports
    .map((r) =>
      'error' in r
        ? `${r.name}: ${r.error}`
        : `${r.name}: ${r.components === 1 ? '1 component' : `${r.components} components`} updated, ${
            r.frames === 1 ? '1 frame' : `${r.frames} frames`
          } changed`,
    )
    .join('\n');
}

export type { LibraryTab };

/** Whether something waits in the Assets tab: its label wears a dot. */
export function useAssetsWaiting(session: CanvasSession): boolean {
  const { publication, libraryUpdates } = useCanvasLibraryState(session);
  const compVersion = useCanvasMirror(session, selectCompVersion);
  useLibraries(session);
  // New and changed components wait to be published, on a tab never published too (all new).
  // The preview is read once per components version.
  let unpublished = 0;
  if (compVersion >= 0)
    try {
      unpublished = session.mirror
        .publishPreview()
        .filter((e) => e.change === 'new' || e.change === 'changed').length;
    } catch {
      /* Nothing to publish. */
    }
  const pending = libraryUpdates.filter((u) => 'component' in u).length;
  return unpublished + pending + behindTabs(publication, consumersOf(session)).length > 0;
}

const selectCompVersion = (m: CanvasSession['mirror']) => m.componentsVersion;
