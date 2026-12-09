import { Workbook } from '@usual-office/core/sheets';
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { SheetVersion } from '../../storage.ts';
import { fileName, saveBlob } from '../../editor/ribbon/download.ts';
import { useFileInfo } from '../../editor/fileInfo.ts';
import { type Editor, EditorContext, useEditorState } from '../editor.tsx';
import { Grid } from '../Grid.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { openPane } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import { SheetBook } from '../SheetBook.ts';
import './versions.css';

export const VersionContext = createContext<{
  viewing: SheetVersion | undefined;
  view: (v: SheetVersion | undefined) => void;
}>({ viewing: undefined, view: () => {} });
export function openVersionHistory(book: SheetBook) {
  openPane({
    id: 'version-history',
    title: 'Version History',
    render: () => <VersionList book={book} />,
    menu: () => [
      {
        label: 'Save a version',
        icon: 'layout:version-history',
        run: () =>
          void book.keepVersion().then(
            (kept) => showToast(kept ? 'Version saved' : 'No changes since the last version'),
            (e: unknown) => showToast(String(e)),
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

function VersionList({ book }: { book: SheetBook }) {
  useSyncExternalStore(book.subscribe, book.version);
  const versions = book.versions;
  const { viewing, view } = useContext(VersionContext);
  const file = useFileInfo();
  function choose(row: Row) {
    view(versions.find((v) => v.id === row.id));
  }
  const rows: Row[] = [
    { id: undefined, at: file?.updatedAt ?? 0 },
    ...versions.map(({ id, at }) => ({ id, at })),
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
      {versions.length === 0 ? (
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
  back,
}: {
  version: SheetVersion;
  back: () => void;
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
      <button
        type="button"
        onClick={() => saveBlob(new Blob([version.content]), fileName(name, 'usheet'))}
      >
        Download
      </button>
      <button type="button" onClick={back}>
        Back
      </button>
    </div>
  );
}

export function VersionGrid({ version, sheet }: { version: SheetVersion; sheet: string }) {
  const [book, setBook] = useState<Workbook>();
  useEffect(() => {
    let live = true;
    let model: Workbook | undefined;
    queueMicrotask(() => {
      if (!live) return;
      model = Workbook.fromJson(version.content);
      setBook(model);
    });
    return () => {
      live = false;
      model?.free();
    };
  }, [version]);
  return book ? <ReadOnly workbook={book} sheet={sheet} /> : null;
}
function ReadOnly({ workbook, sheet }: { workbook: Workbook; sheet: string }) {
  const state = useEditorState(
    workbook,
    { onChange: () => {}, tabCommand: () => true, navigate: () => {} },
    sheet,
    0,
  );
  const editor: Editor = {
    ...state,
    apply: () => false,
    undo: () => {},
    redo: () => {},
    canUndo: false,
    canRedo: false,
  };
  return (
    <EditorContext value={editor}>
      <div className="x-version-view">
        <Grid readOnly />
      </div>
    </EditorContext>
  );
}
