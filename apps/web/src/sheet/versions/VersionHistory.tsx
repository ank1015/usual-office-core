// Excel's Version History: a task pane listing the workbook's versions by day, the current one
// on top; choosing an earlier one shows it in the grid, read-only, under a yellow bar with
// Restore, Download and Back. Restoring makes it the workbook, as one change that undo undoes.
// A file only in this browser lists the versions kept on this device; a file on a server, the
// server's (`ServerVersions.tsx`), which may only be looked at by those who may only view it.

import { Workbook } from '@usual-office/core';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { listVersions, readVersion, type VersionInfo } from '../../storage.ts';
import { BottomBar } from '../bottom/BottomBar.tsx';
import { type Editor, EditorContext, useEditorState } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { openTab, TabBodies } from '../kinds.tsx';
import { saveWorkbook } from '../ribbon/download.ts';
import { openPane } from '../ribbon/hosts.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { showToast } from '../toast.tsx';
import { openFile, useOpenFile, useViewOnly } from '../history/openFile.ts';
import { ServerVersionList } from './ServerVersions.tsx';
import {
  keepVersion,
  stopViewing,
  useVersions,
  type ViewedVersion,
  viewVersion,
} from './versions.ts';
import './versions.css';

export const VERSION_PANE = 'version-history';

/** What the pane needs of the open workbook, which it may be shown beside an earlier version of. */
export type VersionSource = {
  fileId: string;
  /** The workbook's file now. */
  current: () => string;
  report: (cause: unknown) => void;
};

/** The file's server ID, when it is the open file and on a server. */
function serverIdOf(fileId: string, open = openFile()): string | undefined {
  return open?.fileId === fileId ? open.serverId : undefined;
}

/** Opens the pane. */
export function openVersionHistory(source: VersionSource) {
  // The server keeps its versions itself: there is none to save.
  const onServer = serverIdOf(source.fileId) !== undefined;
  openPane({
    id: VERSION_PANE,
    title: 'Version History',
    render: () => <VersionHistoryPane source={source} />,
    menu: onServer
      ? undefined
      : () => [
          {
            label: 'Save a version',
            icon: 'layout:version-history',
            run: () =>
              void keepVersion(source.fileId, source.current()).then(
                (kept) => showToast(kept ? 'Version saved' : 'No changes since the last version'),
                source.report,
              ),
          },
        ],
  });
}

const DAY_MS = 86_400_000;

function startOfDay(ms: number) {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** Excel's day headings: Today, Yesterday, then the date. */
export function dayLabel(ms: number, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

type Row = { id: string | undefined; at: number };

function VersionHistoryPane({ source }: { source: VersionSource }) {
  const { kept } = useVersions();
  const open = useOpenFile();
  const serverId = serverIdOf(source.fileId, open);
  if (serverId !== undefined) {
    return <ServerVersionList file={serverId} sync={open?.sync} report={source.report} />;
  }
  // Read again each time a version is kept.
  return <VersionList key={kept} source={source} />;
}

function VersionList({ source }: { source: VersionSource }) {
  const file = useFileInfo();
  const { viewing } = useVersions();
  const [versions, setVersions] = useState<VersionInfo[]>();

  useEffect(() => {
    let live = true;
    void listVersions(source.fileId).then(
      (found) => {
        if (live) setVersions(found);
      },
      (cause: unknown) => {
        if (live) source.report(cause);
      },
    );
    return () => {
      live = false;
    };
  }, [source]);

  function choose(row: Row) {
    if (row.id === undefined) return stopViewing();
    const id = row.id;
    void readVersion(id).then(({ at, content }) => viewVersion({ id, at, content }), source.report);
  }

  const rows: Row[] = [
    { id: undefined, at: file?.updatedAt ?? 0 },
    ...(versions ?? []).map(({ id, at }) => ({ id, at })),
  ];
  const days: { day: string; rows: Row[] }[] = [];
  for (const row of rows) {
    const day = dayLabel(row.at);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }

  return (
    <div className="x-versions">
      {days.map(({ day, rows: inDay }) => (
        <section key={day} aria-label={day}>
          <h3 className="x-versions-day">{day}</h3>
          <ul className="x-versions-list">
            {inDay.map((row) => {
              const current = row.id === undefined;
              const selected = current ? viewing === undefined : viewing?.id === row.id;
              const time = timeLabel(row.at);
              return (
                <li key={row.id ?? 'current'}>
                  <button
                    type="button"
                    className="x-version"
                    aria-label={current ? 'Current version' : `Version of ${day}, ${time}`}
                    aria-current={selected || undefined}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => choose(row)}
                  >
                    {current ? <span className="x-version-current">Current version</span> : null}
                    <span className="x-version-time">{time}</span>
                    <span className="x-version-who">You</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {versions !== undefined && versions.length === 0 ? (
        <p className="x-pane-caption">Earlier versions are kept here as you edit.</p>
      ) : null}
    </div>
  );
}

/** The yellow bar over an earlier version: what it is, and Restore, Download, Back. */
export function VersionBar({
  version,
  name,
  restore,
}: {
  version: ViewedVersion;
  name: string;
  /** Undefined when the workbook may only be looked at. */
  restore: (() => void) | undefined;
}) {
  return (
    <div className="x-version-bar" role="region" aria-label="Previous version">
      <Icon icon="layout:version-history" />
      <span className="x-version-bar-text">
        <strong>You're viewing a previous version.</strong> {dayLabel(version.at)},{' '}
        {timeLabel(version.at)}
      </span>
      {restore === undefined ? null : (
        <button type="button" className="primary" onClick={restore}>
          Restore
        </button>
      )}
      <button type="button" onClick={() => saveWorkbook(version.content, name)}>
        Download
      </button>
      <button type="button" onClick={stopViewing}>
        Back
      </button>
    </div>
  );
}

/**
 * An earlier version in the grid, read-only: an editor of its own, whose changes are all
 * refused, with the grid and the sheet bar. The pane stays beside it (the grid shows it).
 */
export function VersionView({ version }: { version: ViewedVersion }) {
  const [opened, setOpened] = useState<{ workbook: Workbook; n: number }>();
  useEffect(() => {
    // Made after the effect, as a file page opens its workbook: what an effect run makes, its
    // cleanup frees, and the grid is only ever given a workbook that is not freed.
    let live = true;
    let workbook: Workbook | undefined;
    queueMicrotask(() => {
      if (!live) return;
      const made = Workbook.fromJson(version.content);
      workbook = made;
      setOpened((last) => ({ workbook: made, n: (last?.n ?? 0) + 1 }));
    });
    return () => {
      live = false;
      workbook?.free();
    };
  }, [version.content]);
  if (opened === undefined) return null;
  return <ReadOnly key={opened.n} workbook={opened.workbook} />;
}

const refuse = () => false;
const nothing = () => {};
const unsaved = { onChange: nothing };

function ReadOnly({ workbook }: { workbook: Workbook }) {
  const state = useEditorState(workbook, unsaved);
  const editor: Editor = {
    ...state,
    apply: refuse,
    undo: nothing,
    redo: nothing,
    restore: nothing,
    canUndo: false,
    canRedo: false,
  };
  // Nothing can be typed in its cells: the formula bar's input, which takes the typing, is
  // read-only (it is made again with each sheet opened).
  const shown = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const input = shown.current?.querySelector<HTMLTextAreaElement>('[aria-label="Cell input"]');
    if (input) input.readOnly = true;
  });
  const tab = openTab(editor);
  return (
    <EditorContext value={editor}>
      <div ref={shown} className="x-version-view">
        <TabBodies />
        <BottomBar status={tab.Status} />
      </div>
    </EditorContext>
  );
}

/** The workbook, or an earlier version of it, with the bar when it is one. */
export function WorkbookOrVersion({
  children,
  restore,
}: {
  children: ReactNode;
  restore: (version: ViewedVersion) => void;
}) {
  const { viewing } = useVersions();
  const file = useFileInfo();
  const viewOnly = useViewOnly();
  if (viewing === undefined) return children;
  return (
    <>
      <VersionBar
        key={`bar:${viewing.id}`}
        version={viewing}
        name={file?.name ?? 'Untitled workbook'}
        restore={viewOnly ? undefined : () => restore(viewing)}
      />
      <VersionView key={`view:${viewing.id}`} version={viewing} />
    </>
  );
}
