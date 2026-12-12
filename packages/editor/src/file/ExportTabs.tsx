// File › Export › Choose Tabs… (DOCS-BOOK-009): the workbook's tabs to tick, and the formats that
// hold every ticked tab in one file.

import { load } from '@usual-office/core';
import { Document as LocalDocument } from '@usual-office/core/docs';
import { Sheets } from '@usual-office/core/sheets';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  TOO_MANY_CANVAS_FRAMES,
  canvasFrameCount,
  canvasPdfPages,
} from '../canvas/io/workbookPdf.tsx';
import { MAX_PDF_FRAMES } from '../canvas/io/exportNames.ts';
import { readDoc } from '../doc/controller.ts';
import { RibbonDialog, RibbonField } from '../editor/ribbon/controls.tsx';
import { fileName, saveBlob } from '../editor/ribbon/download.ts';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { Select } from '../editor/ribbon/Select.tsx';
import type { FileInfo } from '../editor/fileInfo.ts';
import { showToast } from '../editor/toast.tsx';
import { sheetCsv } from '../sheet/csv.ts';
import type { RibbonDialog as SheetDialog } from '../sheet/ribbon/RibbonDialog.tsx';
import type { Session } from '@usual-office/session';
import { canvasKind, type TabFile as FileRecord } from '../workbook/files.ts';
import { withEngine } from '../workbook/others.ts';
import { DOCX_TYPE } from './docx.ts';
import { startPdf } from './pdfState.ts';
import { type EditorInstance, sessionOf, useEditorInstance } from '../host.tsx';
import { chosenSheetsXlsx, sheetViewOps, valuesSaved } from './exportSheets.ts';
import { documentMarkdown, documentText } from './exportText.ts';
import { downloadWorkbook } from './workbookFile.ts';
import { writeWordFile } from './writeWordFile.ts';
import './export.css';

export type ExportFormat = 'xlsx' | 'docx' | 'pdf' | 'csv' | 'md' | 'txt' | 'uoffice';

const LABELS: Record<ExportFormat, string> = {
  xlsx: 'Excel Workbook (.xlsx)',
  docx: 'Word Document (.docx)',
  pdf: 'PDF (.pdf)',
  csv: 'CSV UTF-8 (.csv)',
  md: 'Markdown (.md)',
  txt: 'Plain Text (.txt)',
  uoffice: 'Usual Office Workbook (.uoffice)',
};

/** The formats that hold every one of these tabs in one file, the first chosen at first. */
export function formatsFor(tabs: readonly FileRecord[]): ExportFormat[] {
  const sheets = tabs.filter((t) => t.sheet).length;
  const docs = tabs.length - sheets;
  if (tabs.length === 0) return [];
  // A slides tab goes into a workbook file; its PDF comes with SLIDES-RENDER-006.
  if (tabs.some((t) => t.kind === 'slides')) return ['uoffice'];
  // A canvas goes only into a PDF or a workbook (CANVAS-IO-010).
  if (tabs.some((t) => canvasKind(t.kind))) return ['pdf', 'uoffice'];
  if (sheets && docs) return ['pdf', 'uoffice'];
  if (sheets) return sheets === 1 ? ['xlsx', 'pdf', 'csv', 'uoffice'] : ['xlsx', 'pdf', 'uoffice'];
  return docs === 1 ? ['docx', 'pdf', 'md', 'txt', 'uoffice'] : ['pdf', 'md', 'txt', 'uoffice'];
}

const report = (cause: unknown) =>
  showToast(cause instanceof Error ? cause.message : String(cause));

/** A tab's content as JSON, read from its engine (opened for this when it was not). */
async function contentOf(session: Session, target: string, name: string): Promise<string> {
  const json = await withEngine(session, target, (engine) =>
    (engine as { toJson(): string }).toJson(),
  );
  if (json === undefined) throw new Error(`${name} is unavailable.`);
  return json;
}

async function grids(file: FileInfo, session: Session) {
  await file.flush();
  return contentOf(session, 'sheets', 'Sheet data');
}

/** The ticked documents' text, each under its name when there are several. */
async function documentsText(session: Session, tabs: readonly FileRecord[], markdown: boolean) {
  await load({ engines: ['docs'] });
  const parts: string[] = [];
  for (const tab of tabs) {
    using model = LocalDocument.fromJson(await contentOf(session, tab.id, tab.name));
    const doc = readDoc({ model, documentId: tab.id });
    if (!doc) continue;
    const text = (markdown ? documentMarkdown(doc) : documentText(doc)).replace(/\n+$/, '');
    if (tabs.length === 1) return text + '\n';
    parts.push(markdown ? `# ${tab.name}\n\n${text}` : `${tab.name}\n\n${text}`);
  }
  return parts.join('\n\n') + '\n';
}

/** Writes the ticked tabs in this format and downloads the file, or opens the PDF's preview. */
export async function exportTabs(
  file: FileInfo,
  tabs: readonly FileRecord[],
  format: ExportFormat,
  /** The editor exporting them. */
  editor: EditorInstance,
) {
  const [first] = tabs;
  if (!first) return;
  const session = sessionOf(editor);
  const name = tabs.length === 1 ? first.name : file.bookName;
  switch (format) {
    case 'uoffice':
      await downloadWorkbook(session, file.flush, { ids: new Set(tabs.map((t) => t.id)), name });
      return;
    case 'pdf': {
      await file.flush();
      const canvases = new Map<string, Awaited<ReturnType<typeof canvasPdfPages>>>();
      // At most MAX_PDF_FRAMES canvas frames, whether or not the dialog had counted them yet.
      const room = { left: MAX_PDF_FRAMES };
      for (const tab of tabs)
        if (canvasKind(tab.kind)) canvases.set(tab.id, await canvasPdfPages(session, tab, room));
      startPdf(file.book, name, file.id, tabs, canvases, editor);
      return;
    }
    case 'xlsx': {
      const [json] = await Promise.all([
        grids(file, session),
        load({ engines: ['io'] }),
        load({ engines: ['sheets'] }),
      ]);
      using shown = Sheets.fromJson(json);
      const keep = new Set(tabs.flatMap((t) => (t.sheet ? [t.sheet] : [])));
      // The grids were opened to read them: their pictures' bytes are in the session's store.
      const { bytes, leftOut } = chosenSheetsXlsx(
        json,
        keep,
        sheetViewOps(shown, file.book),
        session.assets,
      );
      saveBlob(
        new Blob([bytes], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        fileName(name, 'xlsx'),
      );
      if (leftOut.length) showToast('Left out: ' + leftOut.join(', ') + '.');
      return;
    }
    case 'csv': {
      const [json] = await Promise.all([grids(file, session), load({ engines: ['sheets'] })]);
      using workbook = Sheets.fromJson(json);
      const text = sheetCsv({ workbook, sheet: first.sheet ?? '' });
      saveBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName(name, 'csv'));
      return;
    }
    case 'docx': {
      await file.flush();
      const content = await contentOf(session, first.id, first.name);
      const assets = session.assets.entries(content);
      const bytes = await writeWordFile({ checkpoint: content, assets }, name);
      saveBlob(new Blob([bytes], { type: DOCX_TYPE }), fileName(name, 'docx'));
      return;
    }
    case 'md':
    case 'txt': {
      await file.flush();
      const markdown = format === 'md';
      const text = await documentsText(session, tabs, markdown);
      const type = markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
      saveBlob(new Blob([text], { type }), fileName(name, format));
    }
  }
}

type Row =
  | { kind: 'tab'; tab: FileRecord; inGroup: boolean }
  | { kind: 'group'; id: string; name: string; tabs: FileRecord[] };

/** The tabs in tab order, a group's under a row of its own. */
function rowsOf(tabs: readonly FileRecord[]): Row[] {
  const rows: Row[] = [];
  for (const tab of tabs) {
    const group = tab.group;
    if (!group) rows.push({ kind: 'tab', tab, inGroup: false });
    else if (!rows.some((r) => r.kind === 'group' && r.id === group.id)) {
      const members = tabs.filter((t) => t.group?.id === group.id);
      rows.push({ kind: 'group', id: group.id, name: group.name, tabs: members });
      for (const member of members) rows.push({ kind: 'tab', tab: member, inGroup: true });
    }
  }
  return rows;
}

function GroupBox({
  checked,
  mixed,
  onChange,
}: {
  checked: boolean;
  mixed: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

export function ExportTabsDialog({
  file,
  close,
  Dialog = RibbonDialog,
}: {
  file: FileInfo;
  close: () => void;
  /** The sheet's own dialog while a sheet shows, so that it looks as the sheet's do. */
  Dialog?: typeof RibbonDialog | typeof SheetDialog;
}) {
  const editor = useEditorInstance();
  const tabs = file.docs.toSorted((a, b) => a.tab - b.tab);
  const [chosen, setChosen] = useState(() => new Set([file.id]));
  const ticked = tabs.filter((t) => chosen.has(t.id));
  const formats = formatsFor(ticked);
  const [picked, setPicked] = useState<ExportFormat>();
  const format = picked && formats.includes(picked) ? picked : formats[0];
  const [json, setJson] = useState<string>();
  const keepsSheets = ticked.some((t) => t.sheet);
  useEffect(() => {
    if ((format !== 'xlsx' && format !== 'uoffice') || !keepsSheets || json !== undefined) return;
    let live = true;
    void grids(file, sessionOf(editor)).then((content) => {
      if (live) setJson(content);
    }, report);
    return () => {
      live = false;
    };
  }, [format, json, file, keepsSheets, editor]);
  // Canvas frames a PDF would hold, by tab (CANVAS-IO-010).
  const [frames, setFrames] = useState<ReadonlyMap<string, number>>(new Map());
  const counting = ticked
    .filter((t) => canvasKind(t.kind) && !frames.has(t.id))
    .map((t) => t.id)
    .join('\n');
  useEffect(() => {
    if (format !== 'pdf' || !counting) return;
    let live = true;
    const ids = counting.split('\n');
    void Promise.all(
      ids.map(async (id) => [id, await canvasFrameCount(sessionOf(editor), id)] as const),
    ).then((counted) => {
      if (live) setFrames((before) => new Map([...before, ...counted]));
    }, report);
    return () => {
      live = false;
    };
  }, [format, counting, editor]);
  const canvasFrames = ticked.reduce((n, t) => n + (frames.get(t.id) ?? 0), 0);
  const tooMany = format === 'pdf' && canvasFrames > MAX_PDF_FRAMES;
  const keep = ticked.flatMap((t) => (t.sheet ? [t.sheet] : [])).join('\n');
  const saved =
    (format === 'xlsx' || format === 'uoffice') && keepsSheets && json
      ? valuesSaved(json, new Set(keep.split('\n')))
      : 0;
  const tick = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setChosen(next);
  };
  return (
    <Dialog
      title="Export"
      action="Export"
      className="export-dialog"
      close={close}
      disabled={format === undefined || tooMany}
      submit={() => {
        if (format === undefined || tooMany) return;
        close();
        void exportTabs(file, ticked, format, editor).catch(report);
      }}
    >
      <div className="ribbon-field">
        <span id="export-tabs-label">Tabs</span>
        <div className="export-tabs" role="group" aria-labelledby="export-tabs-label">
          {rowsOf(tabs).map((row) =>
            row.kind === 'group' ? (
              <label key={'group:' + row.id}>
                <GroupBox
                  checked={row.tabs.every((t) => chosen.has(t.id))}
                  mixed={
                    row.tabs.some((t) => chosen.has(t.id)) &&
                    !row.tabs.every((t) => chosen.has(t.id))
                  }
                  onChange={(on) =>
                    tick(
                      row.tabs.map((t) => t.id),
                      on,
                    )
                  }
                />
                <Icon icon="tabs:group" size={16} />
                <span className="export-tab-name">{row.name}</span>
              </label>
            ) : (
              <label
                key={row.tab.id}
                data-in-group={row.inGroup || undefined}
                data-hidden={row.tab.hidden || undefined}
              >
                <input
                  type="checkbox"
                  checked={chosen.has(row.tab.id)}
                  onChange={(e) => tick([row.tab.id], e.target.checked)}
                />
                <Icon
                  icon={
                    row.tab.sheet
                      ? 'page:sheet'
                      : row.tab.kind === 'canvas'
                        ? 'canvas:canvas'
                        : row.tab.kind === 'html'
                          ? 'canvas:html'
                          : row.tab.kind === 'slides'
                            ? 'slides:slides'
                            : 'layout:docx'
                  }
                  size={16}
                />
                <span className="export-tab-name">{row.tab.name}</span>
              </label>
            ),
          )}
        </div>
      </div>
      <RibbonField label="Save as">
        <Select
          label="Save as"
          value={format}
          options={formats.map((f) => ({ value: f, label: LABELS[f] }))}
          onChange={setPicked}
        />
      </RibbonField>
      {tooMany && <p className="export-note">{TOO_MANY_CANVAS_FRAMES}</p>}
      {saved > 0 && (
        <p className="export-note">
          {saved === 1
            ? '1 cell uses sheets left out and is saved as its value.'
            : `${saved} cells use sheets left out and are saved as values.`}
        </p>
      )}
    </Dialog>
  );
}
