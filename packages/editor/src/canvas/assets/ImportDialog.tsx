// Import from another workbook… (CANVAS-COMP-031, -034): a canvas tab of another workbook of the
// editor's backend, or of a picked `.uoffice` file, then its components with previews, Select all, and "Already
// here" greyed. Importing is one batch: the assets they name, then `importComponents` with a
// main for each copy on this tab's Components page.

import { load } from '@usual-office/core';
import type { TabSummary, WorkbookSummary } from '@usual-office/core/backend';
import { Canvas, type Op } from '@usual-office/core/canvas';
import type { Session } from '@usual-office/session';
import { useEffect, useRef, useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { isWorkbookFile } from '../../file/workbookFile.ts';
import { withEngine, withWorkbook } from '../../workbook/others.ts';
import type { CanvasSession } from '../session.ts';
import { newId } from '../stage/frames.ts';
import { Check, DIALOG, Select } from '../ui/index.ts';
import { importOps, importable, type Source } from './importing.ts';
import { ComponentPreview } from './Preview.tsx';
import { workbookOf } from './workbook.ts';

const WELL = { width: 88, height: 56 };
export const NOT_A_WORKBOOK = "This file isn't a workbook.";

export function openImport(session: CanvasSession) {
  openDialog((close) => <ImportDialog session={session} close={close} />, session.editor);
}

/** A workbook's tabs: as the backend lists them, else as the workbook's book has them. */
async function tabsOf(session: Session, book: WorkbookSummary): Promise<readonly TabSummary[]> {
  if (book.tabs) return book.tabs;
  return withWorkbook(session, book.id, (other) => other.workbook.book.value.tabs).catch(() => []);
}

/** A copy of another workbook's canvas tab, read through that workbook's session. */
async function openOther(session: Session, book: string, tab: TabSummary): Promise<Canvas> {
  await load({ engines: ['canvas'] });
  const copy = await withWorkbook(session, book, (other) =>
    withEngine(other, tab.id, (engine) => Canvas.fromJson((engine as Canvas).toJsonWithAssets())),
  );
  if (!copy) throw new Error(`${tab.name} is no longer in its workbook.`);
  return copy;
}

/** The canvas tabs of the backend's other workbooks. */
async function localSources(session: Session | undefined): Promise<Source[]> {
  if (!session) return [];
  const books = (await session.backend.list()).filter((b) => b.id !== session.id);
  const listed = await Promise.all(
    books.map(async (book) => ({ book, tabs: await tabsOf(session, book) })),
  );
  return listed
    .toSorted((a, b) => a.book.name.localeCompare(b.book.name))
    .flatMap(({ book, tabs }) =>
      tabs
        .filter((t) => t.kind === 'canvas')
        .map((t) => ({
          key: `local:${book.id}:${t.id}`,
          workbook: book.name,
          tab: t.name,
          open: () => openOther(session, book.id, t),
        })),
    );
}

/** The canvas tabs of a `.uoffice` file. */
async function fileSources(file: File): Promise<Source[]> {
  if (!isWorkbookFile(file.name)) throw new Error(NOT_A_WORKBOOK);
  let parsed: { name?: unknown; tabs?: unknown };
  try {
    parsed = JSON.parse(await file.text()) as typeof parsed;
  } catch {
    throw new Error(NOT_A_WORKBOOK);
  }
  const tabs = Array.isArray(parsed.tabs) ? (parsed.tabs as Record<string, unknown>[]) : [];
  const workbook = typeof parsed.name === 'string' ? parsed.name : file.name;
  const sources = tabs.flatMap((t, i) =>
    t['kind'] === 'canvas' && typeof t['canvas'] === 'string'
      ? [
          {
            key: `file:${i}`,
            workbook,
            tab: typeof t['name'] === 'string' ? t['name'] : `Canvas ${i + 1}`,
            open: () => Promise.resolve(Canvas.fromJson(t['canvas'] as string)),
          },
        ]
      : [],
  );
  if (!sources.length) throw new Error(NOT_A_WORKBOOK);
  return sources;
}

function ImportDialog({ session, close }: { session: CanvasSession; close: () => void }) {
  const [sources, setSources] = useState<Source[]>([]);
  const [key, setKey] = useState('');
  const [opened, setOpened] = useState<{ key: string; canvas: Canvas }>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const workbook = workbookOf(session)?.session;

  useEffect(() => {
    let alive = true;
    void localSources(workbook)
      .catch((): Source[] => [])
      .then((list) => {
        if (!alive) return;
        setSources((before) => [...list, ...before.filter((s) => s.key.startsWith('file:'))]);
        setKey((k) => k || list[0]?.key || '');
      });
    return () => {
      alive = false;
    };
  }, [workbook]);

  const source = sources.find((s) => s.key === key);
  useEffect(() => {
    if (!source) return;
    let alive = true;
    let canvas: Canvas | undefined;
    void source.open().then(
      (c) => {
        canvas = c;
        if (!alive) return;
        setOpened({ key: source.key, canvas: c });
        setChosen(new Set());
        setError(undefined);
      },
      (e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      alive = false;
      canvas?.free();
    };
  }, [source]);

  const canvas = opened?.key === key ? opened.canvas : undefined;
  const items = canvas ? importable(canvas, session.canvas) : [];
  const open = items.filter((i) => !i.here);
  const allChosen = open.length > 0 && open.every((i) => chosen.has(i.id));

  return (
    <RibbonDialog
      title="Import Components"
      className={`${DIALOG} as-dialog as-import`}
      close={close}
      action="Import"
      disabled={session.viewing || !canvas || chosen.size === 0}
      submit={() => {
        if (!canvas || !source) return;
        let ops: Op[];
        try {
          ops = importOps(canvas, session.canvas, source, [...chosen], newId);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          return;
        }
        if (session.apply(ops)) close();
      }}
    >
      <Select
        title="Source"
        className="as-import-source"
        value={key}
        options={sources.map((s) => ({ value: s.key, label: `${s.workbook} › ${s.tab}` }))}
        onChoose={setKey}
      />
      <button type="button" className="as-link-button" onClick={() => picker.current?.click()}>
        Choose a .uoffice file…
      </button>
      <input
        ref={picker}
        hidden
        type="file"
        accept=".uoffice"
        aria-label="Workbook file"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!file) return;
          void fileSources(file).then(
            (list) => {
              setSources((before) => [
                ...before.filter((s) => !s.key.startsWith('file:')),
                ...list,
              ]);
              setKey(list[0]?.key ?? '');
            },
            (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
          );
        }}
      />
      {error ? (
        <p className="as-dialog-text" role="alert">
          {error}
        </p>
      ) : null}
      {canvas ? (
        <>
          <Check
            label="Select all"
            checked={allChosen}
            disabled={!open.length}
            onChange={(on) => setChosen(new Set(on ? open.map((i) => i.id) : []))}
          />
          <ul className="as-import-list" aria-label="Components to import">
            {items.map((item) => (
              <li key={item.id} data-here={item.here || undefined}>
                <ComponentPreview canvas={canvas} component={item.id} keyed={key} well={WELL} />
                <Check
                  label={item.name}
                  checked={!item.here && chosen.has(item.id)}
                  disabled={item.here}
                  onChange={(on) =>
                    setChosen((before) => {
                      const next = new Set(before);
                      if (on) next.add(item.id);
                      else next.delete(item.id);
                      return next;
                    })
                  }
                />
                {item.here ? <span className="as-publish-change">Already here</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </RibbonDialog>
  );
}
