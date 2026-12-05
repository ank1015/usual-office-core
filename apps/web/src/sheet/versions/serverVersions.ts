// A server file's versions as Version History lists them (Excel's, `79`): the copies the room
// keeps of the workbook (GET /api/files/:id/versions), newest first, the workbook as it is now on
// top as the current version, and each with who made the changes since the version before it,
// from the file's history.

import type { Author } from '@usual-office/core';
import type { HistoryEntry } from '@usual-office/core/history';

import type { ServerVersion } from '../history/api.ts';
import { uniqueAuthors } from '../history/people.ts';

export type VersionRow = {
  /** The last change the version holds. */
  seq: number;
  at: number;
  /** The workbook as it is now: shown as itself, not fetched. */
  current: boolean;
  /** Who made its changes since the version before it, the latest first. */
  editors: Author[];
};

/**
 * The versions to list. `head` is the file's newest change, when known; `now` the time of the
 * current version when no change of it is known (the file's last change here).
 */
export function versionRows(
  versions: readonly ServerVersion[],
  entries: readonly HistoryEntry[],
  head: number | undefined,
  now: number,
): VersionRow[] {
  const kept = versions.toSorted((a, b) => b.seq - a.seq);
  const top = kept[0];
  const rows: Omit<VersionRow, 'editors'>[] = [];
  // The newest kept copy is the workbook as it is now only when no change came after it; not
  // knowing the head, the current version is listed apart.
  if (top !== undefined && head !== undefined && top.seq >= head) {
    rows.push({ seq: top.seq, at: top.at, current: true });
  } else {
    const newest = Math.max(head ?? 0, top?.seq ?? 0, entries[0]?.seq ?? 0);
    const at = entries.find((e) => e.seq === newest)?.at ?? now;
    rows.push({ seq: head === undefined ? Infinity : newest, at, current: true });
  }
  for (const version of kept) {
    if (version.seq < (rows[0]?.seq ?? 0)) rows.push({ ...version, current: false });
  }
  return rows.map((row, i) => {
    const after = rows[i + 1]?.seq ?? -1;
    const editors = uniqueAuthors(
      entries.filter((e) => e.seq > after && e.seq <= row.seq).map((e) => e.author),
    );
    return { ...row, editors };
  });
}
