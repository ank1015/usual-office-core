// Version History of a file on a server: the room's versions, as Excel lists them (`79`): each
// its date and time, "Current Version" under the newest, and its editors, each by a small
// coloured square. Choosing one shows it in the grid, read-only, as a version kept here is; its
// Restore makes it the workbook through the room, as a change of the person's own.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { Sync } from '../../sync/session.ts';
import { fetchVersion, fetchVersions, type Problem, type ServerVersion } from '../history/api.ts';
import { ChangesFeed } from '../history/feed.ts';
import { versionTime } from '../history/format.ts';
import { colorOf } from '../history/people.ts';
import { useFileInfo } from '../fileInfo.ts';
import { versionRows, type VersionRow } from './serverVersions.ts';
import { stopViewing, useVersions, viewVersion } from './versions.ts';

const PROBLEMS: Record<Problem, string> = {
  signed_out: "Sign in to see this file's versions.",
  no_access: "You don't have access to this file's versions.",
  offline: "You're offline. Versions show when you're back online.",
  unavailable: "Versions can't be shown right now.",
};

/** The history fetched for the editors, a page at a time. */
const PAGE = 200;

export function ServerVersionList({
  file,
  sync,
  report,
}: {
  file: string;
  sync: Sync | undefined;
  report: (cause: unknown) => void;
}) {
  const info = useFileInfo();
  const { viewing } = useVersions();
  const [versions, setVersions] = useState<ServerVersion[]>();
  const [problem, setProblem] = useState<Problem>();
  const feed = useMemo(() => new ChangesFeed(file, { limit: PAGE }), [file]);
  const history = useSyncExternalStore(feed.subscribe, () => feed.state);

  // The versions, and the history for who edited each: every page, one after another. As the
  // room places changes, the newer ones, and the versions again (a change may have made one):
  // once at a time, however many come meanwhile.
  useEffect(() => {
    let live = true;
    let fetching = false;
    let again = false;
    const refresh = () => {
      if (fetching) {
        again = true;
        return;
      }
      fetching = true;
      void fetchVersions(file).then((answer) => {
        fetching = false;
        if (!live) return;
        if (answer.ok) {
          setVersions(answer.value);
          setProblem(undefined);
        } else setProblem(answer.problem);
        if (again) {
          again = false;
          refresh();
        }
      });
    };
    refresh();
    void feed.start();
    const stopPlaced = sync?.onPlaced?.(() => {
      void feed.newer();
      refresh();
    });
    const online = () => {
      void feed.start();
      refresh();
    };
    window.addEventListener('online', online);
    return () => {
      live = false;
      feed.stop();
      stopPlaced?.();
      window.removeEventListener('online', online);
    };
  }, [file, feed, sync]);
  useEffect(() => {
    if (history.more && history.problem === undefined) void feed.older();
  }, [feed, history]);

  if (problem !== undefined && versions === undefined) {
    return <p className="x-pane-caption">{PROBLEMS[problem]}</p>;
  }
  if (versions === undefined) return null;
  const rows = versionRows(versions, history.entries, history.head, info?.updatedAt ?? 0);

  function choose(row: VersionRow) {
    if (row.current) return stopViewing();
    const id = `server:${row.seq}`;
    void fetchVersion(file, row.seq).then((answer) => {
      if (answer.ok) viewVersion({ id, at: answer.value.at, content: answer.value.file });
      else report(new Error(PROBLEMS[answer.problem]));
    }, report);
  }

  return (
    <ul className="x-versions-list x-server-versions">
      {rows.map((row) => {
        const time = versionTime(row.at);
        const selected = row.current ? viewing === undefined : viewing?.id === `server:${row.seq}`;
        return (
          <li key={row.current ? 'current' : row.seq}>
            <button
              type="button"
              className="x-version x-server-version"
              aria-label={row.current ? 'Current version' : `Version of ${time}`}
              aria-current={selected || undefined}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(row)}
            >
              <span className="x-server-version-time">{time}</span>
              {row.current ? (
                <span className="x-server-version-current">Current Version</span>
              ) : null}
              {row.editors.length === 0 ? null : (
                <span className="x-version-editors" aria-label="Edited by">
                  {row.editors.map((author) => (
                    <span key={author.id} className="x-version-editor">
                      <span
                        className="x-version-square"
                        aria-hidden="true"
                        style={{ background: colorOf(author) }}
                      />
                      {author.name}
                    </span>
                  ))}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
